const express = require("express");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");
const { createNotificationOnce } = require("../utils/notificationService");
const { transitionMentoring } = require("../utils/mentoringLifecycle");
const {
  getOrCreateCaseStudyReview,
} = require("../utils/caseStudyReview");

const {
  hasCompletedMentoringSessions,
  SESSION_COMPLETION_CONDITION,
} = require("../utils/sessionCompletion");

const router = express.Router();

function parsePositiveId(value) {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    return null;
  }

  const id = Number(value);

  return Number.isSafeInteger(id) &&
    id > 0 &&
    id <= 2147483647
    ? id
    : null;
}

router.get("/course/:courseId", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "student") {
      return res.status(403).json({
        message: "Student access only",
      });
    }

    const studentId = req.user.id;
    const courseId = parsePositiveId(req.params.courseId);

    if (courseId === null) {
      return res.status(400).json({
        message: "Invalid course ID",
      });
    }

    const [caseStudies] = await db.query(
      `
        SELECT id, course_id, title, scenario, task_description
        FROM case_studies
        WHERE course_id = ?
        LIMIT 1
      `,
      [courseId],
    );

    if (caseStudies.length === 0) {
      return res.status(404).json({
        message: "Case study not found",
      });
    }

    const [mentorings] = await db.query(
      `
        SELECT
          m.id,
          m.mentor_id,
          u.name AS mentor_name,
          m.course_id,
          m.from_session,
          COALESCE(m.to_session, m.from_session) AS to_session,
          m.include_final_project,
          m.start_at,
          m.deadline_at,
          m.ended_at,
          m.status
        FROM mentorings m
        JOIN users u ON u.id = m.mentor_id
        WHERE m.student_id = ?
        AND m.course_id = ?
        AND m.include_final_project = 1
        ORDER BY m.start_at DESC
        LIMIT 1
      `,
      [studentId, courseId],
    );

    let mentoring = null;
    let review = null;

    if (mentorings.length > 0) {
      mentoring = mentorings[0];

      review = await getOrCreateCaseStudyReview(
        db,
        mentoring.id,
        caseStudies[0].id,
      );
    }

    return res.status(200).json({
      case_study: caseStudies[0],
      mentoring,
      review,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to load case study",
    });
  }
});

router.get(
  "/mentor/mentoring/:mentoringId",
  authMiddleware,
  async (req, res) => {
    try {
      if (req.user.role !== "mentor") {
        return res.status(403).json({
          message: "Mentor access only",
        });
      }

      const mentorId = req.user.id;
      const mentoringId = parsePositiveId(req.params.mentoringId);

      if (mentoringId === null) {
        return res.status(400).json({
          message: "Invalid mentoring ID",
        });
      }

      const [mentorings] = await db.query(
        `
          SELECT
            m.id AS mentoring_id,
            m.student_id,
            u.name AS student_name,
            u.campus AS student_campus,
            u.profile_image AS student_profile_image,
            m.mentor_id,
            m.course_id,
            c.name AS course_name,
            m.from_session,
            COALESCE(m.to_session, m.from_session) AS to_session,
            m.include_final_project,
            m.start_at,
            m.deadline_at,
            m.ended_at,
            m.status
          FROM mentorings m
          JOIN users u ON u.id = m.student_id
          JOIN courses c ON c.id = m.course_id
          WHERE m.id = ?
          AND m.mentor_id = ?
          LIMIT 1
        `,
        [mentoringId, mentorId],
      );

      if (mentorings.length === 0) {
        return res.status(404).json({
          message: "Mentoring not found",
        });
      }

      const mentoring = mentorings[0];

      if (mentoring.include_final_project !== 1) {
        return res.status(400).json({
          message: "This mentoring does not include a final project",
        });
      }

      const [caseStudies] = await db.query(
        `
          SELECT id, course_id, title, scenario, task_description
          FROM case_studies
          WHERE course_id = ?
          LIMIT 1
        `,
        [mentoring.course_id],
      );

      if (caseStudies.length === 0) {
        return res.status(404).json({
          message: "Case study not found",
        });
      }

      const caseStudy = caseStudies[0];

      const review = await getOrCreateCaseStudyReview(
        db,
        mentoringId,
        caseStudy.id,
      );

      if (!review) {
        return res.status(409).json({
          message: "Final project review is not available yet",
        });
      }

      const [eligible] = await db.query(
        `
          SELECT m.id
          FROM mentorings m
          JOIN case_study_reviews csr
            ON csr.mentoring_id = m.id
          JOIN case_studies cs
            ON cs.id = csr.case_study_id
            AND cs.course_id = m.course_id
          WHERE m.id = ?
            AND m.mentor_id = ?
            AND csr.id = ?
            AND csr.status = 'under_review'
            AND m.status = 'active'
            AND m.include_final_project = 1
            AND m.deadline_at >= NOW()
            AND (${SESSION_COMPLETION_CONDITION})
        `,
        [mentoringId, mentorId, review.id],
      );

      return res.status(200).json({
        mentoring,
        case_study: caseStudy,
        review,
        can_review: eligible.length === 1,
      });
    } catch (error) {
      console.error(error);

      return res.status(500).json({
        message: "Failed to load case study review",
      });
    }
  },
);

router.patch("/reviews/:reviewId", authMiddleware, async (req, res) => {
  let connection;
  let transactionStarted = false;

  try {
    if (req.user.role !== "mentor") {
      return res.status(403).json({
        message: "Mentor access only",
      });
    }

    const mentorId = req.user.id;
    const reviewId = parsePositiveId(req.params.reviewId);
    const { status } = req.body ?? {};

    if (reviewId === null) {
      return res.status(400).json({
        message: "Invalid review ID",
      });
    }

    if (!["approved", "not_approved"].includes(status)) {
      return res.status(400).json({
        message: "Status must be approved or not_approved",
      });
    }

    connection = await db.getConnection();

    const [references] = await connection.query(
      `
        SELECT csr.mentoring_id
        FROM case_study_reviews csr
        JOIN mentorings m ON m.id = csr.mentoring_id
        WHERE csr.id = ?
        AND m.mentor_id = ?
        LIMIT 1
      `,
      [reviewId, mentorId],
    );

    if (references.length === 0) {
      return res.status(404).json({
        message: "Review not found",
      });
    }

    const mentoringId = references[0].mentoring_id;

    await connection.beginTransaction();
    transactionStarted = true;

    const [mentorings] = await connection.query(
      `
        SELECT
          id,
          student_id,
          course_id,
          status,
          include_final_project,
          (deadline_at < NOW()) AS deadline_passed
        FROM mentorings
        WHERE id = ?
        AND mentor_id = ?
        FOR UPDATE
      `,
      [mentoringId, mentorId],
    );

    if (mentorings.length === 0) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    const mentoring = mentorings[0];

    const [reviews] = await connection.query(
      `
        SELECT id, status, mentoring_id
        FROM case_study_reviews
        WHERE id = ?
        AND mentoring_id = ?
        FOR UPDATE
      `,
      [reviewId, mentoringId],
    );

    if (reviews.length === 0) {
      return res.status(404).json({
        message: "Review not found",
      });
    }

    const review = reviews[0];

    if (
      review.status === "approved" ||
      review.status === "not_approved"
    ) {
      return res.status(400).json({
        message: "This review has already been finalized",
      });
    }

    if (review.status !== "under_review") {
      return res.status(409).json({
        message: "Review is not under review",
      });
    }

    if (
      mentoring.status !== "active" ||
      Number(mentoring.deadline_passed) === 1
    ) {
      return res.status(409).json({
        message: "This mentoring is no longer active",
      });
    }

    if (Number(mentoring.include_final_project) !== 1) {
      return res.status(400).json({
        message: "This mentoring does not include a final project",
      });
    }

    const sessionsCompleted =
      await hasCompletedMentoringSessions(
        connection,
        mentoringId,
      );

    if (!sessionsCompleted) {
      return res.status(403).json({
        message: "All required sessions must be passed first",
      });
    }

    const [courses] = await connection.query(
      `
        SELECT name
        FROM courses
        WHERE id = ?
        LIMIT 1
      `,
      [mentoring.course_id],
    );

    if (courses.length === 0) {
      throw new Error("Course not found");
    }

    const courseName = courses[0].name;

    const [updated] = await connection.query(
      `
        UPDATE case_study_reviews csr
        JOIN mentorings m
          ON m.id = csr.mentoring_id
        JOIN case_studies cs
          ON cs.id = csr.case_study_id
          AND cs.course_id = m.course_id
        SET
          csr.status = ?,
          csr.reviewed_at = NOW()
        WHERE csr.id = ?
          AND csr.status = 'under_review'
          AND m.id = ?
          AND m.mentor_id = ?
          AND m.status = 'active'
          AND m.include_final_project = 1
          AND m.deadline_at >= NOW()
      `,
      [
        status,
        reviewId,
        mentoringId,
        mentorId,
      ],
    );

    if (updated.affectedRows !== 1) {
      return res.status(409).json({
        message: "Review is no longer eligible for finalization",
      });
    }

    const transitionStatus = await transitionMentoring(
      connection,
      mentoringId,
    );

    if (transitionStatus !== "completed") {
      return res.status(409).json({
        message: "Mentoring could not be completed or its deadline has passed",
      });
    }

    const notificationTitle =
      status === "approved"
        ? "Final project approved"
        : "Final project not approved";

    const notificationMessage =
      status === "approved"
        ? `${courseName} · Your case study was approved. You can claim your certificate now.`
        : `${courseName} · You can request a new mentor if you want to retry.`;

    const notificationType =
      status === "approved"
        ? "case_approved"
        : "case_not_approved";

    await createNotificationOnce(
      connection,
      mentoring.student_id,
      notificationType,
      notificationTitle,
      notificationMessage,
      `${notificationType}:${reviewId}`,
    );

    await connection.commit();
    transactionStarted = false;

    return res.status(200).json({
      message:
        status === "approved"
          ? "Case study approved"
          : "Case study not approved",
      status,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to update case study review",
    });
  } finally {
    if (connection) {
      let reusable = true;

      if (transactionStarted) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          reusable = false;
          connection.destroy();
          console.error("Review rollback error:", rollbackError);
        }
      }

      if (reusable) {
        connection.release();
      }
    }
  }
});

module.exports = router;