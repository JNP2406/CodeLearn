const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");
const constants = require("../config/constants");

const BASE_URL = "http://localhost:3001/api";

const studentToken = process.env.QUIZ_NORMAL_TOKEN;
const demoToken = process.env.QUIZ_DEMO_TOKEN;
const mentorToken = process.env.QUIZ_MENTOR_TOKEN;

const studentId = 5;
const sessionId = 7;
const nextSessionId = 8;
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

async function api(token, endpoint, method, expected, body) {
  const response = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    signal: AbortSignal.timeout(15000),
    ...(body === undefined ? {} : {
      body: JSON.stringify(body)
    })
  });

  const data = await response.json();

  assert.equal(
    response.status,
    expected,
    `HTTP ${response.status}: ${data.message}`
  );

  return data;
}

async function progress(id = sessionId) {
  return rows(`
    SELECT *,
      deadline_at >= NOW() AS valid_deadline
    FROM session_progress
    WHERE student_id = ? AND session_id = ?
  `, [studentId, id]);
}

async function snapshot() {
  const result = {};

  for (const table of [
    "session_progress",
    "quiz_answers",
    "student_course_progress"
  ]) {
    result[table] = await rows(`
      SELECT * FROM ${table}
      WHERE student_id = ?
      ORDER BY id
    `, [studentId]);
  }

  return result;
}

async function mentoringSnapshot() {
  return {
    mentorings: await rows(`
      SELECT * FROM mentorings ORDER BY id
    `),

    notifications: await rows(`
      SELECT * FROM notifications
      WHERE type = 'mentoring_ended'
      ORDER BY id
    `)
  };
}

async function runTests() {
  try {
    assert.ok(studentToken && demoToken && mentorToken);

    assert.equal(
      constants.QUIZ_PASSING_PERCENTAGE,
      80,
      "Expected passing threshold is 80%"
    );

    const users = await rows(`
      SELECT id, role, is_demo
      FROM users
      WHERE id IN (1, 2, 5)
      ORDER BY id
    `);

    assert.equal(users.length, 3);
    assert.equal(users[0].role, "student");
    assert.equal(Number(users[0].is_demo), 1);
    assert.equal(users[1].role, "mentor");
    assert.equal(users[2].role, "student");
    assert.equal(Number(users[2].is_demo), 0);

    const initial = await progress();

    assert.equal(initial.length, 1);
    assert.equal(initial[0].status, "active");
    assert.equal(Number(initial[0].valid_deadline), 1);
    assert.equal(initial[0].completed_at, null);
    assert.equal((await progress(6))[0].status, "passed");
    assert.equal((await progress(nextSessionId)).length, 0);

    const activeMentorings = await rows(`
      SELECT id FROM mentorings
      WHERE status = 'active'
    `);

    assert.equal(activeMentorings.length, 0);

    const before = await snapshot();
    const mentoringBefore = await mentoringSnapshot();

    pass("Regression fixtures verified");

    const endpoint = `/quiz/session/${sessionId}`;

    const quiz = await api(
      studentToken, endpoint, "GET", 200
    );

    assert.equal(quiz.questions.length, 10);

    for (const question of quiz.questions) {
      assert.equal("correct_option_id" in question, false);

      for (const option of question.options) {
        assert.equal("is_correct" in option, false);
      }
    }

    pass("Quiz questions do not expose answer keys");

    await api(
      studentToken,
      `/quiz/session/${nextSessionId}`,
      "GET", 403
    );

    await api(
      studentToken,
      `/quiz/session/${nextSessionId}/submit`,
      "POST", 403,
      { answers: [] }
    );

    pass("Locked session access and submission rejected");

    await api(
      studentToken,
      `${endpoint}/submit`,
      "POST", 400,
      { answers: [null] }
    );

    assert.deepEqual(await snapshot(), before);

    pass("Invalid submission preserves database state");

    await api(
      mentorToken, endpoint, "GET", 403
    );

    await api(
      mentorToken,
      `${endpoint}/submit`,
      "POST", 403,
      { answers: [] }
    );

    await api(
      mentorToken,
      `${endpoint}/result`,
      "GET", 403
    );

    assert.deepEqual(await snapshot(), before);

    pass("Mentor cannot access student quiz endpoints");

    const questions = await rows(`
      SELECT
        q.id AS question_id,
        MIN(CASE WHEN o.is_correct = 1
          THEN o.id END) AS correct_option,
        MIN(CASE WHEN o.is_correct = 0
          THEN o.id END) AS wrong_option
      FROM quiz_questions q
      JOIN quiz_options o ON o.question_id = q.id
      WHERE q.session_id = ?
      GROUP BY q.id
      ORDER BY q.id
    `, [sessionId]);

    assert.equal(questions.length, 10);

    assert.ok(questions.every(q =>
      q.correct_option && q.wrong_option
    ));

    function buildAnswers(correctCount) {
      return questions.map((q, index) => ({
        question_id: Number(q.question_id),
        option_id: Number(
          index < correctCount
            ? q.correct_option
            : q.wrong_option
        )
      }));
    }

    const failed = await api(
      studentToken,
      `${endpoint}/submit`,
      "POST", 200,
      { answers: buildAnswers(7) }
    );

    assert.equal(failed.score, 70);
    assert.equal(failed.correct_answers, 7);
    assert.equal(failed.passed, false);
    assert.equal(failed.next_session_unlocked, false);

    const failedProgress = (await progress())[0];

    assert.equal(failedProgress.status, "active");
    assert.equal(Number(failedProgress.quiz_score), 70);
    assert.equal(failedProgress.completed_at, null);

    pass("Score 70 correctly fails passing threshold");

    await api(
      studentToken,
      `${endpoint}/result`,
      "GET", 403
    );

    assert.equal((await progress(nextSessionId)).length, 0);

    pass("Failed quiz cannot unlock review or next session");

    const answers = buildAnswers(8);

    const success = await api(
      studentToken,
      `${endpoint}/submit`,
      "POST", 200,
      { answers }
    );

    assert.equal(success.score, 80);
    assert.equal(success.correct_answers, 8);
    assert.equal(success.passed, true);
    assert.equal(success.next_session_unlocked, true);

    pass("Score 80 correctly passes at threshold boundary");

    const result = await api(
      studentToken,
      `${endpoint}/result`,
      "GET", 200
    );

    assert.equal(Number(result.score), 80);
    assert.equal(result.correct_answers, 8);
    assert.equal(result.total_questions, 10);
    assert.equal(result.passed, true);

    const saved = await rows(`
      SELECT question_id, option_id
      FROM quiz_answers
      WHERE student_id = ? AND session_id = ?
      ORDER BY question_id
    `, [studentId, sessionId]);

    assert.deepEqual(
      saved.map(row => ({
        question_id: Number(row.question_id),
        option_id: Number(row.option_id)
      })),
      answers
    );

    pass("Submission, saved answers and review are consistent");

    const completed = (await progress())[0];
    const next = await progress(nextSessionId);

    assert.equal(completed.status, "passed");
    assert.equal(Number(completed.quiz_score), 80);
    assert.ok(completed.completed_at);

    assert.equal(next.length, 1);
    assert.equal(next[0].status, "active");

    const course = await rows(`
      SELECT current_session
      FROM student_course_progress
      WHERE student_id = ? AND course_id = ?
    `, [studentId, courseId]);

    assert.equal(course.length, 1);
    assert.equal(Number(course[0].current_session), 3);

    await api(
      studentToken,
      `/quiz/session/${nextSessionId}`,
      "GET", 200
    );

    pass("Next session and course progress synchronized");

    const completedSnapshot = await snapshot();

    await api(
      studentToken,
      `${endpoint}/submit`,
      "POST", 409,
      { answers: buildAnswers(10) }
    );

    assert.deepEqual(
      await snapshot(),
      completedSnapshot
    );

    pass("Repeated submission cannot overwrite passed results");

    const demoResult = await api(
      demoToken,
      "/quiz/session/10/result",
      "GET", 200
    );

    assert.equal(Number(demoResult.score), 100);
    assert.equal(demoResult.correct_answers, 3);

    await api(
      studentToken,
      "/quiz/session/10/result",
      "GET", 404
    );

    assert.deepEqual(
      await snapshot(),
      completedSnapshot
    );

    pass("Demo results remain compatible and isolated");

    assert.deepEqual(
      await mentoringSnapshot(),
      mentoringBefore
    );

    pass("Existing mentoring lifecycle data remains unchanged");

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/13 TESTS PASSED`);
    console.log("==============================");

  } finally {
    await db.end();
  }
}

runTests().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});