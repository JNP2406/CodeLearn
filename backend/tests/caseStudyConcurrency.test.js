const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const BASE_URL = "http://localhost:3001/api/case-study";

const mentorToken = process.env.CASE_MENTOR_TOKEN;
const studentToken = process.env.CASE_STUDENT_TOKEN;

const fixtures = [];

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function query(sql, params = []) {
  const [result] = await db.query(sql, params);
  return result;
}

async function api(token, endpoint, method = "GET", body) {
  const response = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    signal: AbortSignal.timeout(30000),
    ...(body === undefined ? {} : {
      body: JSON.stringify(body)
    })
  });

  return {
    status: response.status,
    data: await response.json()
  };
}

async function snapshot() {
  const state = {};

  for (const table of [
    "mentoring_requests",
    "mentorings",
    "case_study_reviews",
    "notifications",
    "session_progress"
  ]) {
    state[table] = await query(
      `SELECT * FROM ${table} ORDER BY id`
    );
  }

  return state;
}

async function createFixture(courseId) {
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [request] = await connection.query(`
      INSERT INTO mentoring_requests (
        student_id,
        mentor_id,
        course_id,
        from_session,
        to_session,
        include_final_project,
        status
      )
      VALUES (5, 2, ?, 1, 5, 1, 'accepted')
    `, [courseId]);

    const [mentoring] = await connection.query(`
      INSERT INTO mentorings (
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
        ?, 5, 2, ?, 1, 5, 1,
        NOW(),
        DATE_ADD(NOW(), INTERVAL 7 DAY),
        'active'
      )
    `, [request.insertId, courseId]);

    const fixture = {
      requestId: request.insertId,
      mentoringId: mentoring.insertId,
      courseId
    };

    await connection.commit();

    fixtures.push(fixture);

    return fixture;

  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getReviews(mentoringId) {
  return query(`
    SELECT *
    FROM case_study_reviews
    WHERE mentoring_id = ?
  `, [mentoringId]);
}

async function cleanup() {
  if (fixtures.length === 0) return;

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    for (const fixture of [...fixtures].reverse()) {
      const [reviews] = await connection.query(`
        SELECT id
        FROM case_study_reviews
        WHERE mentoring_id = ?
      `, [fixture.mentoringId]);

      const eventKeys = [
        `mentoring_ended:${fixture.mentoringId}`
      ];

      for (const review of reviews) {
        eventKeys.push(
          `case_approved:${review.id}`,
          `case_not_approved:${review.id}`
        );
      }

      for (const eventKey of eventKeys) {
        await connection.query(`
          DELETE FROM notifications
          WHERE event_key = ?
            AND user_id IN (2, 5)
        `, [eventKey]);
      }

      await connection.query(`
        DELETE FROM case_study_reviews
        WHERE mentoring_id = ?
      `, [fixture.mentoringId]);

      await connection.query(`
        DELETE FROM mentorings
        WHERE id = ?
          AND request_id = ?
      `, [
        fixture.mentoringId,
        fixture.requestId
      ]);

      await connection.query(`
        DELETE FROM mentoring_requests
        WHERE id = ?
      `, [fixture.requestId]);
    }

    await connection.commit();

    console.log("[CLEANUP] Test fixtures removed");

  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function runTests() {
  let before;

  try {
    assert.ok(mentorToken, "Missing mentor token");
    assert.ok(studentToken, "Missing student token");

    const active = await query(`
      SELECT id FROM mentorings
      WHERE status = 'active'
    `);

    assert.equal(
      active.length, 0,
      "Testing requires no active mentoring"
    );

    const progress = await query(`
      SELECT
        s.course_id,
        COUNT(DISTINCT s.session_number) AS passed
      FROM sessions s
      JOIN session_progress sp
        ON sp.session_id = s.id
      WHERE sp.student_id = 5
        AND sp.status = 'passed'
        AND s.course_id IN (1, 2)
        AND s.session_number BETWEEN 1 AND 5
      GROUP BY s.course_id
    `);

    const counts = new Map(
      progress.map(row => [
        Number(row.course_id),
        Number(row.passed)
      ])
    );

    assert.equal(counts.get(1), 5);
    assert.ok((counts.get(2) || 0) < 5);

    before = await snapshot();

    console.log("[SETUP] Regression fixtures verified");

    // TEST 1: Historical review compatibility.
    const historical = await api(
      mentorToken,
      "/mentor/mentoring/7"
    );

    assert.equal(historical.status, 200);
    assert.equal(historical.data.review.status, "not_approved");
    assert.equal(historical.data.can_review, false);

    pass("Historical review is accessible and read-only");

    // TEST 2: Strict ID validation through REST API.
    const invalidIds = await Promise.all([
      api(studentToken, "/course/1e0"),
      api(mentorToken, "/mentor/mentoring/0"),
      api(
        mentorToken,
        "/reviews/1.0",
        "PATCH",
        { status: "approved" }
      )
    ]);

    assert.ok(
      invalidIds.every(result => result.status === 400)
    );

    pass("Invalid IDs rejected through REST API");

    // Create eligible Python mentoring.
    const eligible = await createFixture(1);
    const mid = eligible.mentoringId;

    const mentorEndpoint = `/mentor/mentoring/${mid}`;

    // TEST 3: Concurrent student and mentor access.
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        index % 2 === 0
          ? api(studentToken, "/course/1")
          : api(mentorToken, mentorEndpoint)
      )
    );

    for (const result of created) {
      assert.equal(
        result.status, 200,
        JSON.stringify(result.data)
      );

      assert.ok(result.data.review);

      assert.equal(
        Number(result.data.review.mentoring_id),
        mid
      );

      assert.equal(
        result.data.review.status,
        "under_review"
      );
    }

    const reviews = await getReviews(mid);

    assert.equal(reviews.length, 1);

    const reviewId = reviews[0].id;

    assert.ok(created.every(result =>
      Number(result.data.review.id) === Number(reviewId)
    ));

    pass("Concurrent access creates exactly one review");

    // TEST 4: Mentor review eligibility.
    const mentorView = await api(
      mentorToken,
      mentorEndpoint
    );

    assert.equal(mentorView.status, 200);
    assert.equal(mentorView.data.can_review, true);

    pass("Eligible mentoring enables mentor review actions");

    // TEST 5: Concurrent finalization.
    const decisions = await Promise.all([
      api(
        mentorToken,
        `/reviews/${reviewId}`,
        "PATCH",
        { status: "approved" }
      ),
      api(
        mentorToken,
        `/reviews/${reviewId}`,
        "PATCH",
        { status: "not_approved" }
      )
    ]);

    assert.deepEqual(
      decisions.map(result => result.status).sort(),
      [200, 400]
    );

    const winner = decisions.find(
      result => result.status === 200
    );

    const finalStatus = winner.data.status;

    assert.ok(
      ["approved", "not_approved"].includes(finalStatus)
    );

    pass("Concurrent finalization accepts exactly one decision");

    // TEST 6: Review and mentoring consistency.
    const finalReviews = await getReviews(mid);

    assert.equal(finalReviews.length, 1);
    assert.equal(finalReviews[0].status, finalStatus);
    assert.ok(finalReviews[0].reviewed_at);

    const mentoring = await query(`
      SELECT status, ended_at
      FROM mentorings
      WHERE id = ?
    `, [mid]);

    assert.equal(mentoring[0].status, "completed");
    assert.ok(mentoring[0].ended_at);

    pass("Review and mentoring completion remain consistent");

    // TEST 7: Notification idempotency.
    const notifications = await query(`
      SELECT user_id, type, event_key
      FROM notifications
      WHERE event_key IN (?, ?, ?)
    `, [
      `mentoring_ended:${mid}`,
      `case_approved:${reviewId}`,
      `case_not_approved:${reviewId}`
    ]);

    assert.equal(notifications.length, 3);

    assert.deepEqual(
      notifications.map(row =>
        `${row.user_id}:${row.type}`
      ).sort(),
      [
        "2:mentoring_ended",
        "5:mentoring_ended",
        `5:case_${finalStatus}`
      ].sort()
    );

    pass("Concurrent review creates no duplicate notifications");

    // TEST 8: Finalized review is read-only.
    const finalized = await api(
      mentorToken,
      mentorEndpoint
    );

    assert.equal(finalized.status, 200);
    assert.equal(finalized.data.can_review, false);
    assert.equal(finalized.data.review.status, finalStatus);

    const studentView = await api(
      studentToken,
      "/course/1"
    );

    assert.equal(studentView.status, 200);
    assert.equal(studentView.data.review.status, finalStatus);
    assert.equal(studentView.data.mentoring.status, "completed");

    pass("Finalized review synchronized for student and mentor");

    // Create incomplete C mentoring.
    const incomplete = await createFixture(2);

    const incompleteEndpoint =
      `/mentor/mentoring/${incomplete.mentoringId}`;

    // TEST 9: Incomplete sessions cannot create review.
    const blocked = await Promise.all([
      api(studentToken, "/course/2"),
      api(mentorToken, incompleteEndpoint)
    ]);

    assert.equal(blocked[0].status, 200);
    assert.equal(blocked[0].data.review, null);
    assert.equal(blocked[1].status, 409);

    assert.equal(
      (await getReviews(incomplete.mentoringId)).length,
      0
    );

    pass("Incomplete sessions prevent REST API review creation");

    // Seed legacy review to test bypass prevention.
    const caseStudies = await query(`
      SELECT id FROM case_studies
      WHERE course_id = 2
    `);

    const legacy = await query(`
      INSERT INTO case_study_reviews (
        mentoring_id,
        case_study_id,
        status
      )
      VALUES (?, ?, 'under_review')
    `, [
      incomplete.mentoringId,
      caseStudies[0].id
    ]);

    // TEST 10: Legacy review is not actionable.
    const legacyView = await api(
      mentorToken,
      incompleteEndpoint
    );

    assert.equal(legacyView.status, 200);
    assert.equal(legacyView.data.can_review, false);

    pass("Incomplete legacy review disables mentor actions");

    // TEST 11: Legacy review cannot bypass completion.
    const beforeBlocked = await snapshot();

    const forbidden = await api(
      mentorToken,
      `/reviews/${legacy.insertId}`,
      "PATCH",
      { status: "approved" }
    );

    assert.equal(forbidden.status, 403);
    assert.deepEqual(await snapshot(), beforeBlocked);

    pass("Legacy review cannot bypass session requirement");

  } finally {
    try {
      await cleanup();

      if (before) {
        assert.deepEqual(await snapshot(), before);

        pass("Original database records preserved");
      }
    } finally {
      await db.end();
    }
  }

  assert.equal(passed, 12);

  console.log("\n==============================");
  console.log(`RESULT: ${passed}/12 TESTS PASSED`);
  console.log("==============================");
}

runTests().catch(error => {
  console.error("[FAIL]", error.message);
  console.error(
    "[TEST FIXTURES]",
    JSON.stringify(fixtures)
  );

  process.exitCode = 1;
});