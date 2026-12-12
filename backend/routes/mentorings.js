const express = require("express");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");
const constants = require("../config/constants");
const { createNotificationOnce } = require("../utils/notificationService");
const { syncMentoringStatuses } = require("../utils/mentoringLifecycle");

const {
  getStudentEligibility,
  applyMentoringEligibility,
} = require("../utils/mentoringEligibility");

const {
  getMentoringSessionEligibility,
  validateMentoringSessionRange,
} = require("../utils/mentoringSessionEligibility");

const router = express.Router();

function parsePositiveInteger(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }

  if (typeof value === "string" && !/^[1-9]\d*$/.test(value)) {
    return null;
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    number > 2147483647
  ) {
    return null;
  }

  return number;
}

function parseFinalProject(value) {
  if (value === undefined || value === false || value === 0) {
    return 0;
  }

  if (value === true || value === 1) {
    return 1;
  }

  return null;
}

async function lockMentor(connection, mentorId) {
  const [rows] = await connection.query(
    `SELECT id FROM users
     WHERE id = ? AND role = 'mentor'
     FOR UPDATE`,
    [mentorId],
  );

  return rows.length > 0;
}

async function lockStudent(connection, studentId) {
  const [rows] = await connection.query(
    `SELECT id FROM users
     WHERE id = ? AND role = 'student'
     FOR UPDATE`,
    [studentId],
  );

  return rows.length > 0;
}

function mentoringRangeText(
  courseName,
  fromSession,
  toSession,
  includeFinalProject,
) {
  if (includeFinalProject === 1) {
    return `${courseName} · Session ${fromSession} to Final project`;
  }

  return `${courseName} · Sessions ${fromSession}-${toSession}`;
}

router.get("/student/mentors", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "student") {
      return res.status(403).json({
        message: "Student access only",
      });
    }

    await syncMentoringStatuses();

    const studentId = req.user.id;

    const [mentors] = await db.query(
      `
        SELECT
          u.id,
          u.name,
          u.campus,
          u.profile_image,
          u.cover_image,
          COUNT(DISTINCT m.id) AS active_mentees
        FROM users u
        LEFT JOIN mentorings m
          ON m.mentor_id = u.id
          AND m.status = 'active'
        WHERE u.role = 'mentor'
        GROUP BY
          u.id,
          u.name,
          u.campus,
          u.profile_image,
          u.cover_image
        HAVING active_mentees < ?
        ORDER BY u.name ASC
      `,
      [constants.MAX_ACTIVE_MENTEES],
    );

    const mentorIds = mentors.map((mentor) => mentor.id);

    if (mentorIds.length === 0) {
      return res.status(200).json({
        mentors: [],
      });
    }

    const placeholders = mentorIds.map(() => "?").join(",");

    const [specializations] = await db.query(
      `
        SELECT
          ms.mentor_id,
          c.id AS course_id,
          c.name AS course_name
        FROM mentor_specializations ms
        JOIN courses c ON c.id = ms.course_id
        WHERE ms.mentor_id IN (${placeholders})
        ORDER BY c.name ASC
      `,
      mentorIds,
    );

    const result = mentors.map((mentor) => ({
      id: mentor.id,
      name: mentor.name,
      campus: mentor.campus,
      profile_image: mentor.profile_image,
      cover_image: mentor.cover_image,
      active_mentees: Number(mentor.active_mentees),
      specializations: specializations
        .filter((item) => item.mentor_id === mentor.id)
        .map((item) => ({
          course_id: item.course_id,
          course_name: item.course_name,
        })),
    }));

    const eligibility = await getStudentEligibility(
      db,
      studentId,
    );

    const eligibleMentors = applyMentoringEligibility(
      result,
      eligibility,
    );

    const courseIds = [
      ...new Set(
        eligibleMentors.flatMap(mentor =>
          mentor.specializations.map(
            course => course.course_id
          )
        )
      )
    ];

    const sessionEligibility = new Map();

    for (const courseId of courseIds) {
      const metadata =
        await getMentoringSessionEligibility(
          db,
          studentId,
          courseId,
        );

      sessionEligibility.set(
        courseId,
        metadata
      );
    }

    const enrichedMentors = eligibleMentors.map(
      mentor => ({
        ...mentor,

        specializations:
          mentor.specializations.map(course => ({
            ...course,

            session_eligibility:
              sessionEligibility.get(
                course.course_id
              ) || null,
          })),
      })
    );

    return res.status(200).json({
      mentors: enrichedMentors,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to load mentors",
    });
  }
});

router.post("/student/requests", authMiddleware, async (req, res) => {
  let connection;
  let transactionStarted = false;

  try {
    if (req.user.role !== "student") {
      return res.status(403).json({
        message: "Student access only",
      });
    }

    const studentId = req.user.id;

    const {
      mentor_id,
      course_id,
      from_session,
      to_session,
      include_final_project,
    } = req.body ?? {};

    const mentorId = parsePositiveInteger(mentor_id);
    const courseId = parsePositiveInteger(course_id);
    const fromSession = parsePositiveInteger(from_session);
    const toSession = parsePositiveInteger(to_session);

    const includeFinalProject = parseFinalProject(
      include_final_project,
    );

    if (
      mentorId === null ||
      courseId === null ||
      fromSession === null ||
      toSession === null
    ) {
      return res.status(400).json({
        message:
          "Mentor, course and session range must be valid positive integers",
      });
    }

    if (includeFinalProject === null) {
      return res.status(400).json({
        message: "Invalid final project value",
      });
    }

    await syncMentoringStatuses();

    connection = await db.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    const studentExists = await lockStudent(
      connection,
      studentId,
    );

    if (!studentExists) {
      return res.status(404).json({
        message: "Student not found",
      });
    }

    const mentorExists = await lockMentor(
      connection,
      mentorId,
    );

    if (!mentorExists) {
      return res.status(404).json({
        message: "Mentor not found",
      });
    }

    const [courseRows] = await connection.query(
      `
        SELECT id, name, total_sessions
        FROM courses
        WHERE id = ?
      `,
      [courseId],
    );

    if (courseRows.length === 0) {
      return res.status(404).json({
        message: "Course not found",
      });
    }

    const totalSessions = courseRows[0].total_sessions || 5;

    if (
      fromSession < 1 ||
      fromSession > totalSessions ||
      toSession < 1 ||
      toSession > totalSessions ||
      toSession < fromSession
    ) {
      return res.status(400).json({
        message: "Invalid session range",
      });
    }

    const [specializationRows] = await connection.query(
      `
        SELECT id
        FROM mentor_specializations
        WHERE mentor_id = ?
        AND course_id = ?
      `,
      [mentorId, courseId],
    );

    if (specializationRows.length === 0) {
      return res.status(400).json({
        message: "Mentor does not specialize in this course",
      });
    }

    const [activeMentorings] = await connection.query(
      `
        SELECT COUNT(*) AS total
        FROM mentorings
        WHERE mentor_id = ?
        AND status = 'active'
      `,
      [mentorId],
    );

    if (
      Number(activeMentorings[0].total) >=
      constants.MAX_ACTIVE_MENTEES
    ) {
      return res.status(400).json({
        message:
          `Mentor already has ${constants.MAX_ACTIVE_MENTEES} active mentees`,
      });
    }

    const [existingPending] = await connection.query(
      `
        SELECT id
        FROM mentoring_requests
        WHERE student_id = ?
        AND mentor_id = ?
        AND status = 'pending'
        LIMIT 1
        FOR UPDATE
      `,
      [studentId, mentorId],
    );

    if (existingPending.length > 0) {
      return res.status(400).json({
        message:
          "You already have a pending request with this mentor",
      });
    }

    const [existingActive] = await connection.query(
      `
        SELECT id
        FROM mentorings
        WHERE student_id = ?
        AND mentor_id = ?
        AND status = 'active'
        LIMIT 1
        FOR UPDATE
      `,
      [studentId, mentorId],
    );

    if (existingActive.length > 0) {
      return res.status(400).json({
        message:
          "You already have active mentoring with this mentor",
      });
    }

    const [existingCourseMentoring] = await connection.query(
      `
        SELECT id
        FROM mentorings
        WHERE student_id = ?
        AND course_id = ?
        AND status = 'active'
        LIMIT 1
        FOR UPDATE
      `,
      [studentId, courseId],
    );

    if (existingCourseMentoring.length > 0) {
      return res.status(400).json({
        message:
          "You already have active mentoring for this course",
      });
    }

    const sessionEligibility =
      await getMentoringSessionEligibility(
        connection,
        studentId,
        courseId,
      );

    const sessionValidation =
      validateMentoringSessionRange(
        sessionEligibility,
        fromSession,
        toSession,
        includeFinalProject,
      );

    if (sessionValidation.error) {
      return res.status(400).json({
        message: sessionValidation.error,
      });
    }

    const [result] = await connection.query(
      `
        INSERT INTO mentoring_requests
        (
          student_id,
          mentor_id,
          course_id,
          from_session,
          to_session,
          include_final_project,
          status
        )
        VALUES (?, ?, ?, ?, ?, ?, 'pending')
      `,
      [
        studentId,
        mentorId,
        courseId,
        fromSession,
        toSession,
        includeFinalProject,
      ],
    );

    const [studentRows] = await connection.query(
      `
        SELECT name
        FROM users
        WHERE id = ?
        LIMIT 1
      `,
      [studentId],
    );

    const studentName = studentRows[0]?.name || "Student";
    const courseName = courseRows[0]?.name || "Course";

    const range = mentoringRangeText(
      courseName,
      fromSession,
      toSession,
      includeFinalProject,
    );

    await createNotificationOnce(
      connection,
      mentorId,
      "mentoring_request",
      `New request from ${studentName}`,
      range,
      `mentoring_request:${result.insertId}`,
    );

    await connection.commit();
    transactionStarted = false;

    return res.status(201).json({
      message: "Mentoring request sent",
      request_id: result.insertId,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to send mentoring request",
    });
  } finally {
    if (connection) {
      try {
        if (transactionStarted) {
          await connection.rollback();
        }
      } catch (error) {
        console.error("Request rollback error:", error);
        connection.destroy();
      } finally {
        connection.release();
      }
    }
  }
});

router.get("/student/dashboard", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "student") {
      return res.status(403).json({
        message: "Student access only",
      });
    }

    await syncMentoringStatuses();

    const studentId = req.user.id;

    const [mentorings] = await db.query(
      `
        SELECT
          m.id AS mentoring_id,
          m.mentor_id,
          u.name AS mentor_name,
          u.campus AS mentor_campus,
          u.profile_image AS mentor_profile_image,
          m.course_id,
          c.name AS course_name,
          m.from_session AS start_session,
          COALESCE(m.to_session, m.from_session) AS end_session,
          m.include_final_project,
          m.start_at,
          m.deadline_at,
          m.ended_at,
          m.status,
          lm.message_text AS last_message,
          lm.message_type AS last_message_type,
          lm.sender_id AS last_message_sender_id,
          lm.sent_at AS last_message_at
        FROM mentorings m
        JOIN users u ON u.id = m.mentor_id
        JOIN courses c ON c.id = m.course_id
        LEFT JOIN messages lm ON lm.id = (
          SELECT msg.id
          FROM messages msg
          JOIN mentorings history
            ON history.id = msg.mentoring_id
          WHERE history.student_id = m.student_id
            AND history.mentor_id = m.mentor_id
          ORDER BY msg.sent_at DESC, msg.id DESC
          LIMIT 1
        )
        WHERE m.student_id = ?
        ORDER BY
          CASE
            WHEN m.status = 'active' THEN 0
            WHEN m.status = 'completed' THEN 1
            ELSE 2
          END,
          m.start_at DESC
      `,
      [studentId],
    );

    return res.status(200).json({
      mentorings,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to load student mentorings",
    });
  }
});

router.get("/mentor/dashboard", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "mentor") {
      return res.status(403).json({
        message: "Mentor access only",
      });
    }

    await syncMentoringStatuses();

    const mentorId = req.user.id;

    const [mentorings] = await db.query(
      `
        SELECT
          m.id AS mentoring_id,
          m.student_id,
          u.name AS student_name,
          u.campus AS student_campus,
          u.profile_image AS student_profile_image,
          m.course_id,
          c.name AS course_name,
          m.from_session AS start_session,
          COALESCE(m.to_session, m.from_session) AS end_session,
          m.include_final_project,
          m.start_at AS start_date,
          m.deadline_at,
          m.ended_at,
          m.status,
          lm.message_text AS last_message,
          lm.message_type AS last_message_type,
          lm.sender_id AS last_message_sender_id,
          lm.sent_at AS last_message_at
        FROM mentorings m
        JOIN users u ON u.id = m.student_id
        JOIN courses c ON c.id = m.course_id
        LEFT JOIN messages lm ON lm.id = (
          SELECT msg.id
          FROM messages msg
          JOIN mentorings history
            ON history.id = msg.mentoring_id
          WHERE history.student_id = m.student_id
            AND history.mentor_id = m.mentor_id
          ORDER BY msg.sent_at DESC, msg.id DESC
          LIMIT 1
        )
        WHERE m.mentor_id = ?
        AND m.status IN ('active', 'completed', 'expired')
        ORDER BY m.deadline_at ASC
      `,
      [mentorId],
    );

    const activeMentorings = mentorings.filter(
      (mentoring) => mentoring.status === "active",
    );

    const endedMentorings = mentorings
      .filter(
        (mentoring) =>
          mentoring.status === "completed" ||
          mentoring.status === "expired",
      )
      .sort(
        (a, b) =>
          new Date(b.ended_at || b.deadline_at) -
          new Date(a.ended_at || a.deadline_at),
      );

    const [pendingRequests] = await db.query(
      `
        SELECT
          mr.id AS request_id,
          mr.student_id,
          u.name AS student_name,
          u.campus AS student_campus,
          u.profile_image AS student_profile_image,
          mr.course_id,
          c.name AS course_name,
          mr.from_session AS start_session,
          COALESCE(mr.to_session, mr.from_session) AS end_session,
          mr.include_final_project,
          mr.status,
          mr.created_at AS requested_at
        FROM mentoring_requests mr
        JOIN users u ON u.id = mr.student_id
        JOIN courses c ON c.id = mr.course_id
        WHERE mr.mentor_id = ?
        AND mr.status = 'pending'
        ORDER BY mr.created_at DESC
      `,
      [mentorId],
    );

    return res.status(200).json({
      active_count: activeMentorings.length,
      max_active: constants.MAX_ACTIVE_MENTEES,
      active_mentorings: activeMentorings,
      pending_requests: pendingRequests,
      ended_mentorings: endedMentorings,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to load mentor dashboard",
    });
  }
});

router.patch(
  "/requests/:requestId/respond",
  authMiddleware,
  async (req, res) => {
    const connection = await db.getConnection();

    try {
      if (req.user.role !== "mentor") {
        return res.status(403).json({
          message: "Mentor access only",
        });
      }

      await syncMentoringStatuses(connection);

      const mentorId = req.user.id;

      const requestId = parsePositiveInteger(
        req.params.requestId,
      );

      const { action } = req.body ?? {};

      if (requestId === null) {
        return res.status(400).json({
          message: "Invalid mentoring request ID",
        });
      }

      if (!["accept", "reject"].includes(action)) {
        return res.status(400).json({
          message: "Action must be accept or reject",
        });
      }

      const [requestOwners] = await connection.query(
        `
          SELECT student_id
          FROM mentoring_requests
          WHERE id = ?
          AND mentor_id = ?
          LIMIT 1
        `,
        [requestId, mentorId],
      );

      if (requestOwners.length === 0) {
        return res.status(404).json({
          message: "Mentoring request not found",
        });
      }

      await connection.beginTransaction();

      const studentExists = await lockStudent(
        connection,
        requestOwners[0].student_id,
      );

      if (!studentExists) {
        await connection.rollback();

        return res.status(404).json({
          message: "Student not found",
        });
      }

      const mentorExists = await lockMentor(
        connection,
        mentorId,
      );

      if (!mentorExists) {
        await connection.rollback();

        return res.status(404).json({
          message: "Mentor not found",
        });
      }

      const [requests] = await connection.query(
        `
          SELECT *
          FROM mentoring_requests
          WHERE id = ?
          AND mentor_id = ?
          FOR UPDATE
        `,
        [requestId, mentorId],
      );

      if (requests.length === 0) {
        await connection.rollback();

        return res.status(404).json({
          message: "Mentoring request not found",
        });
      }

      const request = requests[0];

      if (request.status !== "pending") {
        await connection.rollback();

        return res.status(400).json({
          message: "This request has already been responded to",
        });
      }

      const [mentorRows] = await connection.query(
        `
          SELECT name
          FROM users
          WHERE id = ?
          LIMIT 1
        `,
        [mentorId],
      );

      const [courseRows] = await connection.query(
        `
          SELECT name
          FROM courses
          WHERE id = ?
          LIMIT 1
        `,
        [request.course_id],
      );

      const mentorName = mentorRows[0]?.name || "Mentor";
      const courseName = courseRows[0]?.name || "Course";

      const requestToSession =
        request.to_session ?? request.from_session;

      const requestRange = mentoringRangeText(
        courseName,
        request.from_session,
        requestToSession,
        request.include_final_project ?? 0,
      );

      if (action === "reject") {
        await connection.query(
          `
            UPDATE mentoring_requests
            SET status = 'declined'
            WHERE id = ?
          `,
          [requestId],
        );

        await createNotificationOnce(
          connection,
          request.student_id,
          "request_declined",
          `${mentorName} declined your request`,
          `${requestRange} · You can request another mentor.`,
          `request_declined:${requestId}`,
        );

        await connection.commit();

        return res.status(200).json({
          message: "Mentoring request declined",
        });
      }

      const [activeRows] = await connection.query(
        `
          SELECT COUNT(*) AS total
          FROM mentorings
          WHERE mentor_id = ?
          AND status = 'active'
        `,
        [mentorId],
      );

      if (
        Number(activeRows[0].total) >=
        constants.MAX_ACTIVE_MENTEES
      ) {
        await connection.rollback();

        return res.status(400).json({
          message:
            `You already have ${constants.MAX_ACTIVE_MENTEES} active mentees`,
        });
      }

      const [existingActive] = await connection.query(
        `
          SELECT id
          FROM mentorings
          WHERE student_id = ?
          AND mentor_id = ?
          AND status = 'active'
          LIMIT 1
          FOR UPDATE
        `,
        [request.student_id, mentorId],
      );

      if (existingActive.length > 0) {
        await connection.rollback();

        return res.status(400).json({
          message:
            "You already have active mentoring with this mentor",
        });
      }

      const [existingCourseMentoring] = await connection.query(
        `
          SELECT id
          FROM mentorings
          WHERE student_id = ?
          AND course_id = ?
          AND status = 'active'
          LIMIT 1
          FOR UPDATE
        `,
        [request.student_id, request.course_id],
      );

      if (existingCourseMentoring.length > 0) {
        await connection.rollback();

        return res.status(400).json({
          message:
            "You already have active mentoring for this course",
        });
      }

      const fromSession = request.from_session;
      const toSession =
        request.to_session ?? request.from_session;

      const sessionEligibility =
        await getMentoringSessionEligibility(
          connection,
          request.student_id,
          request.course_id,
        );

      const sessionValidation =
        validateMentoringSessionRange(
          sessionEligibility,
          Number(fromSession),
          Number(toSession),
          Number(request.include_final_project ?? 0),
        );

      if (sessionValidation.error) {
        await connection.rollback();

        return res.status(409).json({
          message:
            sessionValidation.error +
            ". Please decline this request and ask the student to submit a new one.",
        });
      }

      const sessionCount =
        sessionValidation.finalProjectOnly
          ? 0
          : toSession - fromSession + 1;

      let mentoringDays =
        sessionCount * constants.DAYS_PER_SESSION;

      if (request.include_final_project === 1) {
        mentoringDays += constants.DAYS_PER_SESSION;
      }

      const deadline = new Date();

      deadline.setDate(
        deadline.getDate() + mentoringDays,
      );

      await connection.query(
        `
          UPDATE mentoring_requests
          SET status = 'accepted'
          WHERE id = ?
        `,
        [requestId],
      );

      const [result] = await connection.query(
        `
          INSERT INTO mentorings
          (
            request_id,
            student_id,
            mentor_id,
            course_id,
            from_session,
            to_session,
            include_final_project,
            start_at,
            deadline_at,
            status
          )
          VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            NOW(),
            ?,
            'active'
          )
        `,
        [
          request.id,
          request.student_id,
          mentorId,
          request.course_id,
          fromSession,
          toSession,
          request.include_final_project ?? 0,
          deadline,
        ],
      );

      await createNotificationOnce(
        connection,
        request.student_id,
        "request_accepted",
        `${mentorName} accepted your request`,
        `${requestRange} · You can chat now.`,
        `request_accepted:${requestId}`,
      );

      await connection.commit();

      return res.status(200).json({
        message: "Mentoring request accepted",
        mentoring_id: result.insertId,
        deadline_at: deadline,
      });
    } catch (error) {
      await connection.rollback();

      console.error(error);

      return res.status(500).json({
        message: "Failed to respond to mentoring request",
      });
    } finally {
      connection.release();
    }
  },
);

router.get("/:mentoringId/status", authMiddleware, async (req, res) => {
  try {
    await syncMentoringStatuses();

    const mentoringId = parsePositiveInteger(
      req.params.mentoringId,
    );

    if (mentoringId === null) {
      return res.status(400).json({
        message: "Invalid mentoring ID",
      });
    }

    const [rows] = await db.query(
      `
        SELECT
          id,
          student_id,
          mentor_id,
          course_id,
          from_session,
          COALESCE(to_session, from_session) AS to_session,
          include_final_project,
          start_at,
          deadline_at,
          ended_at,
          status
        FROM mentorings
        WHERE id = ?
        AND (
          student_id = ?
          OR mentor_id = ?
        )
        LIMIT 1
      `,
      [
        mentoringId,
        req.user.id,
        req.user.id,
      ],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    const mentoring = rows[0];

    return res.status(200).json({
      mentoring,
      can_chat: mentoring.status === "active",
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to load mentoring status",
    });
  }
});

router.get("/mentor/calendar", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "mentor") {
      return res.status(403).json({
        message: "Only mentors can access mentor calendar",
      });
    }

    await syncMentoringStatuses();

    const [mentorings] = await db.query(
      `
        SELECT
          m.id AS mentoring_id,
          m.student_id,
          u.name AS student_name,
          u.campus AS student_campus,
          u.profile_image AS student_profile_image,
          m.course_id,
          c.name AS course_name,
          m.from_session AS start_session,
          COALESCE(m.to_session, m.from_session) AS end_session,
          m.include_final_project,
          m.start_at,
          m.deadline_at,
          m.ended_at,
          m.status
        FROM mentorings m
        JOIN users u ON u.id = m.student_id
        JOIN courses c ON c.id = m.course_id
        WHERE m.mentor_id = ?
        ORDER BY
          CASE
            WHEN m.status = 'active' THEN 0
            WHEN m.status = 'completed' THEN 1
            ELSE 2
          END,
          m.deadline_at ASC
      `,
      [req.user.id],
    );

    return res.status(200).json({
      mentorings,
    });
  } catch (error) {
    console.error("Mentor calendar error:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
});

module.exports = router;
module.exports.syncMentoringStatuses = syncMentoringStatuses;