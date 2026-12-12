async function getMentoringSessionEligibility(
  connection,
  studentId,
  courseId,
) {
  const [courses] = await connection.query(
    `
      SELECT
        c.total_sessions,

        EXISTS (
          SELECT 1
          FROM case_studies cs
          WHERE cs.course_id = c.id
        ) AS has_case_study,

        EXISTS (
          SELECT 1
          FROM mentorings m
          JOIN case_study_reviews r
            ON r.mentoring_id = m.id
          JOIN case_studies cs
            ON cs.id = r.case_study_id
            AND cs.course_id = m.course_id
          WHERE m.student_id = ?
            AND m.course_id = c.id
            AND m.include_final_project = 1
            AND m.status = 'completed'
            AND r.status = 'approved'
        ) AS final_project_approved

      FROM courses c
      WHERE c.id = ?
      LIMIT 1
    `,
    [studentId, courseId],
  );

  if (courses.length !== 1) {
    return null;
  }

  const course = courses[0];

  const totalSessions = Number(
    course.total_sessions
  );

  if (
    !Number.isSafeInteger(totalSessions) ||
    totalSessions <= 0
  ) {
    throw new Error(
      "Invalid course session configuration"
    );
  }

  const [sessions] = await connection.query(
    `
      SELECT
        s.session_number,
        MAX(
          CASE
            WHEN sp.status = 'passed'
            THEN 1
            ELSE 0
          END
        ) AS passed

      FROM sessions s

      LEFT JOIN session_progress sp
        ON sp.session_id = s.id
        AND sp.student_id = ?

      WHERE s.course_id = ?
        AND s.session_number BETWEEN 1 AND ?

      GROUP BY s.session_number
      ORDER BY s.session_number ASC
    `,
    [
      studentId,
      courseId,
      totalSessions
    ],
  );

  const existingSessions = sessions.map(
    row => Number(row.session_number)
  );

  const passedSessions = sessions
    .filter(row => Number(row.passed) === 1)
    .map(row => Number(row.session_number));

  const passedSet = new Set(passedSessions);

  const availableSessions = existingSessions.filter(
    number => !passedSet.has(number)
  );

  const allPassed =
    existingSessions.length === totalSessions &&
    passedSessions.length === totalSessions;

  const finalProjectApproved =
    Number(course.final_project_approved) === 1;

  return {
    total_sessions: totalSessions,

    existing_sessions: existingSessions,

    passed_sessions: passedSessions,

    available_sessions: availableSessions,

    all_sessions_passed: allPassed,

    final_project_approved: finalProjectApproved,

    can_request_final_project_only:
      allPassed &&
      Number(course.has_case_study) === 1 &&
      !finalProjectApproved,
  };
}

function validateMentoringSessionRange(
  eligibility,
  fromSession,
  toSession,
  includeFinalProject,
) {
  const reject = error => ({
    error,
    finalProjectOnly: false,
  });

  if (!eligibility) {
    return reject("Course not found");
  }

  if (
    !Number.isSafeInteger(fromSession) ||
    !Number.isSafeInteger(toSession) ||
    fromSession < 1 ||
    toSession < fromSession ||
    toSession > eligibility.total_sessions
  ) {
    return reject("Invalid session range");
  }

  const existing = new Set(
    eligibility.existing_sessions
  );

  const passed = new Set(
    eligibility.passed_sessions
  );

  for (
    let number = fromSession;
    number <= toSession;
    number++
  ) {
    if (!existing.has(number)) {
      return reject(
        "Selected session does not exist"
      );
    }
  }

  if (
    includeFinalProject === 1 &&
    eligibility.all_sessions_passed
  ) {
    if (
      !eligibility.can_request_final_project_only
    ) {
      return reject(
        "Final project mentoring is unavailable"
      );
    }

    if (
      fromSession !== eligibility.total_sessions ||
      toSession !== eligibility.total_sessions
    ) {
      return reject(
        "Select the final project only option"
      );
    }

    return {
      error: null,
      finalProjectOnly: true,
    };
  }

  for (
    let number = fromSession;
    number <= toSession;
    number++
  ) {
    if (passed.has(number)) {
      return reject(
        "Completed sessions cannot be requested again"
      );
    }
  }

  return {
    error: null,
    finalProjectOnly: false,
  };
}

module.exports = {
  getMentoringSessionEligibility,
  validateMentoringSessionRange,
};
