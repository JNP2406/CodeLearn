const SESSION_COMPLETION_CONDITION = `
  m.from_session >= 1
  AND COALESCE(m.to_session, m.from_session) >= m.from_session
  AND (
    SELECT COUNT(DISTINCT s.session_number)
    FROM sessions s
    JOIN session_progress sp
      ON sp.session_id = s.id
      AND sp.student_id = m.student_id
    WHERE s.course_id = m.course_id
      AND s.session_number BETWEEN
        m.from_session
        AND COALESCE(m.to_session, m.from_session)
      AND sp.status = 'passed'
  ) = (
    COALESCE(m.to_session, m.from_session)
    - m.from_session + 1
  )
`;

async function hasCompletedMentoringSessions(
  connection,
  mentoringId,
) {
  const [rows] = await connection.query(
    `
      SELECT m.id
      FROM mentorings m
      WHERE m.id = ?
        AND (${SESSION_COMPLETION_CONDITION})
    `,
    [mentoringId],
  );

  return rows.length === 1;
}

module.exports = {
  SESSION_COMPLETION_CONDITION,
  hasCompletedMentoringSessions,
};