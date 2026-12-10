const db = require("../db");
const { createNotificationOnce } = require("./notificationService");

async function transitionMentoring(connection, mentoringId) {
  const [active] = await connection.query(
    `SELECT id FROM mentorings
     WHERE id = ? AND status = 'active'
     FOR UPDATE`,
    [mentoringId],
  );

  if (active.length === 0) return null;

  const [expired] = await connection.query(
    `UPDATE mentorings
     SET status = 'expired', ended_at = NOW()
     WHERE id = ? AND status = 'active'
       AND deadline_at < NOW()`,
    [mentoringId],
  );

  let status = "expired";

  if (expired.affectedRows === 0) {
    const [completed] = await connection.query(
      `UPDATE mentorings m
       SET m.status = 'completed', m.ended_at = NOW()
       WHERE m.id = ? AND m.status = 'active'
         AND m.deadline_at >= NOW()
         AND (
           (
             COALESCE(m.include_final_project, 0) = 0
             AND m.from_session >= 1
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
           )
           OR
           (m.include_final_project = 1 AND EXISTS (
             SELECT 1 FROM case_study_reviews csr
             WHERE csr.mentoring_id = m.id
               AND csr.status IN ('approved', 'not_approved')
           ))
         )`,
      [mentoringId],
    );

    if (completed.affectedRows === 0) return null;
    status = "completed";
  }

  const [rows] = await connection.query(
    `SELECT m.id, m.student_id, m.mentor_id,
       m.from_session, COALESCE(m.to_session, m.from_session) AS to_session,
       m.include_final_project, c.name AS course_name,
       student.name AS student_name, mentor.name AS mentor_name
     FROM mentorings m
     JOIN courses c ON c.id = m.course_id
     JOIN users student ON student.id = m.student_id
     JOIN users mentor ON mentor.id = m.mentor_id
     WHERE m.id = ?`,
    [mentoringId],
  );

  if (rows.length !== 1) {
    throw new Error("Mentoring notification context not found");
  }

  const m = rows[0];

  const range = m.include_final_project === 1
    ? `${m.course_name} · Session ${m.from_session} to Final project`
    : `${m.course_name} · Sessions ${m.from_session}-${m.to_session}`;

  const message = `${range} · The chat is now read-only.`;
  const eventKey = `mentoring_ended:${m.id}`;

  await createNotificationOnce(
    connection,
    m.student_id,
    "mentoring_ended",
    `Mentoring with ${m.mentor_name} ended`,
    message,
    eventKey,
  );

  await createNotificationOnce(
    connection,
    m.mentor_id,
    "mentoring_ended",
    `Mentoring with ${m.student_name} ended`,
    message,
    eventKey,
  );

  return status;
}

async function syncMentoringStatuses(existingConnection = null) {
  const connection = existingConnection || await db.getConnection();

  let transactionStarted = false;
  let changed = 0;

  try {
    const [rows] = await connection.query(
      `SELECT id FROM mentorings
       WHERE status = 'active'
       ORDER BY id`,
    );

    for (const row of rows) {
      await connection.beginTransaction();
      transactionStarted = true;

      const status = await transitionMentoring(
        connection,
        row.id,
      );

      await connection.commit();
      transactionStarted = false;

      if (status !== null) changed++;
    }

    return changed;
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        connection.destroy();

        console.error(
          "Lifecycle rollback failed:",
          rollbackError,
        );
      }
    }

    throw error;
  } finally {
    if (!existingConnection) connection.release();
  }
}

module.exports = {
  syncMentoringStatuses,
  transitionMentoring,
};