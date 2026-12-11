const {
  SESSION_COMPLETION_CONDITION,
} = require("./sessionCompletion");

async function getOrCreateCaseStudyReview(
  db,
  mentoringId,
  caseStudyId,
) {
  let connection;
  let transactionStarted = false;

  try {
    connection = await db.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    // Serialize review creation for the same mentoring.
    const [mentorings] = await connection.query(
      `
        SELECT id
        FROM mentorings
        WHERE id = ?
        FOR UPDATE
      `,
      [mentoringId],
    );

    if (mentorings.length === 0) {
      return null;
    }

    async function findReview() {
      const [reviews] = await connection.query(
        `
          SELECT
            id,
            mentoring_id,
            case_study_id,
            status,
            reviewed_at
          FROM case_study_reviews
          WHERE mentoring_id = ?
          LIMIT 1
        `,
        [mentoringId],
      );

      return reviews[0] || null;
    }

    // Preserve existing review history.
    let review = await findReview();

    if (!review) {
      await connection.query(
        `
          INSERT INTO case_study_reviews (
            mentoring_id,
            case_study_id,
            status
          )
          SELECT
            m.id,
            cs.id,
            'under_review'
          FROM mentorings m
          JOIN case_studies cs
            ON cs.course_id = m.course_id
          WHERE m.id = ?
            AND cs.id = ?
            AND m.status = 'active'
            AND m.include_final_project = 1
            AND m.deadline_at >= NOW()
            AND (${SESSION_COMPLETION_CONDITION})
        `,
        [mentoringId, caseStudyId],
      );

      review = await findReview();
    }

    await connection.commit();
    transactionStarted = false;

    return review;

  } finally {
    if (connection) {
      let reusable = true;

      if (transactionStarted) {
        try {
          await connection.rollback();
        } catch (error) {
          reusable = false;
          connection.destroy();

          console.error(
            "Case study review rollback error:",
            error,
          );
        }
      }

      if (reusable) {
        connection.release();
      }
    }
  }
}

module.exports = {
  getOrCreateCaseStudyReview,
};