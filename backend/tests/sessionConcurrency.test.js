const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const token = process.env.QUIZ_TEST_TOKEN;
const BASE_URL = "http://localhost:3001/api";

const studentId = 5;
const sessionId = 6;
const nextSessionId = 7;
const courseId = 2;

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function rows(sql, params = []) {
  const [result] = await db.query(sql, params);
  return result;
}

async function api(endpoint, method, body) {
  const response = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    signal: AbortSignal.timeout(25000),
    ...(body === undefined ? {} : {
      body: JSON.stringify(body)
    })
  });

  return {
    status: response.status,
    data: await response.json()
  };
}

async function getProgress() {
  const result = await rows(`
    SELECT *, deadline_at >= NOW() AS valid_deadline
    FROM session_progress
    WHERE student_id = ? AND session_id = ?
  `, [studentId, sessionId]);

  assert.equal(result.length, 1);

  return result[0];
}

async function savedAnswers() {
  return rows(`
    SELECT *
    FROM quiz_answers
    WHERE student_id = ? AND session_id = ?
    ORDER BY question_id
  `, [studentId, sessionId]);
}

async function nextProgress() {
  return rows(`
    SELECT *
    FROM session_progress
    WHERE student_id = ? AND session_id = ?
  `, [studentId, nextSessionId]);
}

function normalizeAnswers(answers) {
  return answers.map(row => ({
    question_id: Number(row.question_id),
    option_id: Number(row.option_id)
  }));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTests() {
  try {
    assert.ok(token, "Test token is missing");

    const users = await rows(`
      SELECT id, is_demo
      FROM users WHERE id = ?
    `, [studentId]);

    assert.equal(users.length, 1);
    assert.equal(Number(users[0].is_demo), 0);

    const initial = await getProgress();

    assert.equal(initial.status, "active");
    assert.equal(initial.quiz_score, null);
    assert.equal(Number(initial.valid_deadline), 1);
    assert.equal((await savedAnswers()).length, 0);
    assert.equal((await nextProgress()).length, 0);

    pass("Concurrency test fixture verified");

    const questions = await rows(`
      SELECT
        q.id AS question_id,
        MIN(CASE WHEN o.is_correct = 1
          THEN o.id END) AS correct_option,
        MIN(CASE WHEN o.is_correct = 0
          THEN o.id END) AS wrong_option,
        MAX(CASE WHEN o.is_correct = 0
          THEN o.id END) AS another_wrong_option
      FROM quiz_questions q
      JOIN quiz_options o ON o.question_id = q.id
      WHERE q.session_id = ?
      GROUP BY q.id
      ORDER BY q.id
    `, [sessionId]);

    assert.ok(questions.length >= 2);

    assert.ok(questions.every(q =>
      q.correct_option &&
      q.wrong_option &&
      q.another_wrong_option
    ));

    const buildAnswers = key => questions.map(q => ({
      question_id: Number(q.question_id),
      option_id: Number(q[key])
    }));

    const correct = buildAnswers("correct_option");
    const wrongA = buildAnswers("wrong_option");
    const wrongB = buildAnswers("another_wrong_option");

    const submit = answers => api(
      `/quiz/session/${sessionId}/submit`,
      "POST",
      { answers }
    );

    const refresh = () => api(
      `/progress/course/${courseId}`,
      "GET"
    );

    // TEST 2: Concurrent failed attempts.
    const failures = await Promise.all([
      submit(wrongA),
      submit(wrongB)
    ]);

    for (const result of failures) {
      assert.equal(result.status, 200);
      assert.equal(result.data.score, 0);
      assert.equal(result.data.passed, false);
    }

    pass("Concurrent failed attempts processed correctly");

    // TEST 3: No mixed or duplicate answers.
    const saved = normalizeAnswers(await savedAnswers());

    assert.equal(saved.length, questions.length);

    assert.ok(
      JSON.stringify(saved) === JSON.stringify(wrongA) ||
      JSON.stringify(saved) === JSON.stringify(wrongB)
    );

    assert.equal((await getProgress()).status, "active");
    assert.equal((await nextProgress()).length, 0);

    pass("Concurrent failed attempts preserve answer integrity");

    // TEST 4: Concurrent session reset.
    await rows(`
      UPDATE session_progress
      SET deadline_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE)
      WHERE student_id = ? AND session_id = ?
    `, [studentId, sessionId]);

    const resets = await Promise.all([
      refresh(),
      refresh()
    ]);

    assert.ok(resets.every(r => r.status === 200));

    const reset = await getProgress();

    assert.equal(reset.status, "active");
    assert.equal(reset.quiz_score, null);
    assert.equal(Number(reset.valid_deadline), 1);
    assert.equal((await savedAnswers()).length, 0);

    pass("Concurrent session resets preserve database integrity");

    // TEST 5: Rollback when deadline expires during submission.
    const seeded = await submit(wrongA);

    assert.equal(seeded.status, 200);
    assert.equal(seeded.data.score, 0);

    const beforeRollback = await savedAnswers();

    const updated = await rows(`
      UPDATE session_progress
      SET deadline_at = DATE_ADD(NOW(), INTERVAL 8 SECOND)
      WHERE student_id = ? AND session_id = ?
    `, [studentId, sessionId]);

    assert.equal(updated.affectedRows, 1);

    const blocker = await db.getConnection();

    let pending;

    try {
      await blocker.beginTransaction();

      await blocker.query(`
        SELECT id
        FROM quiz_answers
        WHERE id = ?
        FOR UPDATE
      `, [beforeRollback[1].id]);

      pending = submit(correct).then(
        result => ({ result }),
        error => ({ error })
      );

      let observed = false;

      for (let i = 0; i < 30; i++) {
        const processes = await rows("SHOW FULL PROCESSLIST");

        observed = processes.some(p =>
          /INSERT\s+INTO\s+quiz_answers/i.test(p.Info || "")
        );

        if (observed) break;

        await sleep(100);
      }

      assert.ok(
        observed,
        "Could not observe blocked quiz write"
      );

      console.log("[SETUP] Blocked quiz write observed");

      let expired = false;

      for (let i = 0; i < 100; i++) {
        const state = await getProgress();

        if (Number(state.valid_deadline) === 0) {
          expired = true;
          break;
        }

        await sleep(100);
      }

      assert.ok(expired, "Deadline did not expire");

    } finally {
      try {
        await blocker.rollback();
      } finally {
        blocker.release();
      }
    }

    const outcome = await pending;

    if (outcome.error) throw outcome.error;

    assert.equal(outcome.result.status, 403);

    assert.match(
      outcome.result.data.message,
      /deadline has expired/i
    );

    assert.deepEqual(
      await savedAnswers(),
      beforeRollback
    );

    const rolledBack = await getProgress();

    assert.equal(rolledBack.status, "active");
    assert.equal(Number(rolledBack.quiz_score), 0);
    assert.equal(rolledBack.completed_at, null);
    assert.equal((await nextProgress()).length, 0);

    pass("Mid-submission deadline expiration rolls back answers");

    // TEST 6: Reset recovery after rollback.
    const recovery = await refresh();

    assert.equal(recovery.status, 200);
    assert.equal((await savedAnswers()).length, 0);
    assert.equal((await getProgress()).quiz_score, null);
    assert.equal(Number((await getProgress()).valid_deadline), 1);

    pass("Session recovers normally after rollback");

    // TEST 7: Concurrent successful submissions.
    const submissions = await Promise.all([
      submit(correct),
      submit(correct)
    ]);

    const statuses = submissions
      .map(result => result.status)
      .sort((a, b) => a - b);

    assert.deepEqual(statuses, [200, 409]);

    const success = submissions.find(r => r.status === 200);

    assert.equal(success.data.passed, true);
    assert.equal(success.data.score, 100);
    assert.equal(success.data.next_session_unlocked, true);

    pass("Concurrent passing submissions allow only one success");

    // TEST 8: Completion and next session integrity.
    const completed = await getProgress();

    assert.equal(completed.status, "passed");
    assert.equal(Number(completed.quiz_score), 100);
    assert.ok(completed.completed_at);

    assert.deepEqual(
      normalizeAnswers(await savedAnswers()),
      correct
    );

    const next = await nextProgress();

    assert.equal(next.length, 1);
    assert.equal(next[0].status, "active");

    const enrollment = await rows(`
      SELECT current_session
      FROM student_course_progress
      WHERE student_id = ? AND course_id = ?
    `, [studentId, courseId]);

    assert.equal(enrollment.length, 1);
    assert.equal(Number(enrollment[0].current_session), 2);

    pass("Passed progress and next session remain consistent");

    // TEST 9: Concurrent duplicate enrollment.
    const enrollments = await Promise.all([
      api(`/progress/take-course/${courseId}`, "POST"),
      api(`/progress/take-course/${courseId}`, "POST")
    ]);

    assert.ok(enrollments.every(r => r.status === 409));

    const duplicateCheck = await rows(`
      SELECT COUNT(*) AS total
      FROM student_course_progress
      WHERE student_id = ? AND course_id = ?
    `, [studentId, courseId]);

    assert.equal(Number(duplicateCheck[0].total), 1);

    pass("Concurrent duplicate enrollment rejected");

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/9 TESTS PASSED`);
    console.log("==============================");

  } finally {
    await db.end();
  }
}

runTests().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});