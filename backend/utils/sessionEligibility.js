async function checkSessionEligibility(
  connection,
  studentId,
  session,
  progress,
  isDemo = false,
) {
  const current = progress[0];

  if (current?.status === "passed") {
    return {
      status: 409,
      message: "Session already passed",
    };
  }

  // Preserve existing demo behavior.
  if (isDemo) {
    return null;
  }

  const [enrollment] = await connection.query(
    `
      SELECT id
      FROM student_course_progress
      WHERE student_id = ?
        AND course_id = ?
      LIMIT 1
    `,
    [studentId, session.course_id],
  );

  if (enrollment.length === 0) {
    return {
      status: 403,
      message: "Course has not been taken",
    };
  }

  if (!current) {
    return {
      status: 403,
      message: "Session is still locked",
    };
  }

  if (current.status !== "active") {
    return {
      status: 403,
      message: "Session is not active",
    };
  }

  const [incompleteSessions] = await connection.query(
    `
      SELECT s.id
      FROM sessions s
      LEFT JOIN session_progress sp
        ON sp.session_id = s.id
        AND sp.student_id = ?
      WHERE s.course_id = ?
        AND s.session_number < ?
        AND (
          sp.id IS NULL
          OR sp.status IS NULL
          OR sp.status <> 'passed'
        )
      LIMIT 1
    `,
    [
      studentId,
      session.course_id,
      session.session_number,
    ],
  );

  if (incompleteSessions.length > 0) {
    return {
      status: 403,
      message: "Previous sessions must be passed first",
    };
  }

  // Validate session deadline using database time.
  const [validDeadline] = await connection.query(
    `
      SELECT id
      FROM session_progress
      WHERE student_id = ?
        AND session_id = ?
        AND status = 'active'
        AND deadline_at >= NOW()
      LIMIT 1
    `,
    [studentId, session.id],
  );

  if (validDeadline.length === 0) {
    return {
      status: 403,
      message:
        "Session deadline has expired. Refresh course progress to reset the session.",
    };
  }

  return null;
}

module.exports = {
  checkSessionEligibility,
};