const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");
const constants = require("../config/constants");

const {
  getMentoringSessionEligibility
} = require("../utils/mentoringSessionEligibility");

const BASE = "http://localhost:3001";

const student = process.env.SESSION_STUDENT_TOKEN;
const mentor = process.env.SESSION_MENTOR_TOKEN;
const approved = process.env.SESSION_APPROVED_TOKEN;

const STUDENT_ID = 1;
const MENTOR_ID = 2;
const APPROVED_ID = 3;
const FINAL_COURSE = 2;
const UNFINISHED_COURSE = 1;
const APPROVED_COURSE = 2;

const fixtures = new Set();

let passed = 0;

function pass(message) {
  passed++;
  console.log("[PASS] " + message);
}

async function query(sql, params = []) {
  const [rows] = await db.query(sql, params);
  return rows;
}

async function api(
  endpoint,
  token,
  expected,
  method = "GET",
  body
) {
  const response = await fetch(BASE + endpoint, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json"
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });

  const data = await response.json();

  assert.equal(
    response.status,
    expected,
    endpoint + ": " + JSON.stringify(data)
  );

  return data;
}

async function request(
  token,
  courseId,
  from,
  to,
  finalProject,
  expected
) {
  const result = await api(
    "/api/mentorings/student/requests",
    token,
    expected,
    "POST",
    {
      mentor_id: MENTOR_ID,
      course_id: courseId,
      from_session: from,
      to_session: to,
      include_final_project: finalProject
    }
  );

  if (expected === 201) {
    assert.ok(
      Number.isSafeInteger(result.request_id) &&
      result.request_id > 0
    );

    fixtures.add(result.request_id);
  }

  return result;
}

async function respond(id, action, expected) {
  return api(
    `/api/mentorings/requests/${id}/respond`,
    mentor,
    expected,
    "PATCH",
    { action }
  );
}

async function getMentoring(requestId) {
  const rows = await query(`
    SELECT *,
      TIMESTAMPDIFF(
        SECOND,
        start_at,
        deadline_at
      ) AS duration_seconds
    FROM mentorings
    WHERE request_id = ?
  `, [requestId]);

  assert.equal(rows.length, 1);

  return rows[0];
}

async function cleanup(requestId) {
  if (!fixtures.has(requestId)) return;

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [requests] = await connection.query(`
      SELECT *
      FROM mentoring_requests
      WHERE id = ?
      FOR UPDATE
    `, [requestId]);

    assert.equal(requests.length, 1);
    assert.equal(requests[0].student_id, STUDENT_ID);
    assert.equal(requests[0].mentor_id, MENTOR_ID);

    const [mentorings] = await connection.query(`
      SELECT id
      FROM mentorings
      WHERE request_id = ?
      FOR UPDATE
    `, [requestId]);

    for (const row of mentorings) {
      const [dependencies] = await connection.query(`
        SELECT
          (
            SELECT COUNT(*)
            FROM messages
            WHERE mentoring_id = ?
          ) AS messages_count,
          (
            SELECT COUNT(*)
            FROM case_study_reviews
            WHERE mentoring_id = ?
          ) AS reviews_count
      `, [row.id, row.id]);

      assert.equal(
        Number(dependencies[0].messages_count),
        0,
        "Unexpected messages in test mentoring"
      );

      assert.equal(
        Number(dependencies[0].reviews_count),
        0,
        "Unexpected reviews in test mentoring"
      );
    }

    await connection.query(`
      DELETE FROM notifications
      WHERE
        (user_id = ? AND event_key = ?)
        OR
        (user_id = ? AND event_key IN (?, ?))
    `, [
      MENTOR_ID,
      `mentoring_request:${requestId}`,
      STUDENT_ID,
      `request_accepted:${requestId}`,
      `request_declined:${requestId}`
    ]);

    await connection.query(`
      DELETE FROM mentorings
      WHERE request_id = ?
    `, [requestId]);

    await connection.query(`
      DELETE FROM mentoring_requests
      WHERE id = ?
    `, [requestId]);

    await connection.commit();

    fixtures.delete(requestId);

    console.log(
      "[CLEANUP] Test request " + requestId
    );

  } catch (error) {
    await connection.rollback();
    throw error;

  } finally {
    connection.release();
  }
}

async function snapshot() {
  const tables = [
    "mentoring_requests",
    "mentorings",
    "messages",
    "notifications",
    "session_progress",
    "case_study_reviews",
    "student_certificates"
  ];

  const result = {};

  for (const table of tables) {
    result[table] = await query(
      `SELECT * FROM ${table} ORDER BY id`
    );
  }

  return result;
}

async function run() {
  try {
    assert.ok(student && mentor && approved);

    // Synchronize normal lifecycle before snapshot.

    const availableMentors = await api(
      "/api/mentorings/student/mentors",
      student,
      200
    );

    await api(
      "/api/mentorings/mentor/dashboard",
      mentor,
      200
    );

    // Preflight: do not interfere with existing requests.

    const conflicts = await query(`
      SELECT id
      FROM mentoring_requests
      WHERE student_id IN (?, ?)
        AND mentor_id = ?
        AND status = 'pending'
    `, [STUDENT_ID, APPROVED_ID, MENTOR_ID]);

    assert.equal(
      conflicts.length,
      0,
      "Existing pending request detected. Stop test."
    );

    const active = await query(`
      SELECT id
      FROM mentorings
      WHERE status = 'active'
        AND (
          (
            student_id IN (?, ?)
            AND mentor_id = ?
          )
          OR
          (
            student_id = ?
            AND course_id IN (?, ?)
          )
          OR
          (
            student_id = ?
            AND course_id = ?
          )
        )
    `, [
      STUDENT_ID,
      APPROVED_ID,
      MENTOR_ID,
      STUDENT_ID,
      FINAL_COURSE,
      UNFINISHED_COURSE,
      APPROVED_ID,
      APPROVED_COURSE
    ]);

    assert.equal(
      active.length,
      0,
      "Existing active mentoring detected. Stop test."
    );

    const unfinishedEligibility =
      await getMentoringSessionEligibility(
        db, STUDENT_ID, UNFINISHED_COURSE
      );

    const finalEligibility =
      await getMentoringSessionEligibility(
        db, STUDENT_ID, FINAL_COURSE
      );

    const approvedEligibility =
      await getMentoringSessionEligibility(
        db, APPROVED_ID, APPROVED_COURSE
      );

    assert.ok(unfinishedEligibility);
    assert.ok(finalEligibility);
    assert.ok(approvedEligibility);

    const passedSession =
      unfinishedEligibility.passed_sessions[0];

    const unfinishedSession =
      unfinishedEligibility.available_sessions[0];

    const mixedEnd =
      unfinishedEligibility.available_sessions.find(
        number =>
          unfinishedEligibility.passed_sessions.includes(
            number - 1
          )
      );

    assert.ok(passedSession);
    assert.ok(unfinishedSession);
    assert.ok(mixedEnd);

    assert.equal(
      finalEligibility.can_request_final_project_only,
      true
    );

    assert.equal(
      approvedEligibility.all_sessions_passed,
      true
    );

    assert.equal(
      approvedEligibility.final_project_approved,
      true
    );

    console.table([
      {
        course: "Python",
        passed: unfinishedEligibility.passed_sessions.join(", "),
        available: unfinishedEligibility.available_sessions.join(", ")
      },
      {
        course: "C",
        passed: finalEligibility.passed_sessions.join(", "),
        available: finalEligibility.available_sessions.join(", ")
      }
    ]);

    const before = await snapshot();

    // TEST 1: metadata returned by actual API.

    const selectedMentor =
      availableMentors.mentors.find(
        row => row.id === MENTOR_ID
      );

    assert.ok(selectedMentor);

    for (const [courseId, expected] of [
      [UNFINISHED_COURSE, unfinishedEligibility],
      [FINAL_COURSE, finalEligibility]
    ]) {
      const specialization =
        selectedMentor.specializations.find(
          row => row.course_id === courseId
        );

      assert.ok(specialization);

      assert.deepEqual(
        specialization.session_eligibility,
        expected
      );
    }

    pass("Session eligibility metadata synchronized");

    // TEST 2: passed session rejected.

    const denied = await request(
      student, UNFINISHED_COURSE,
      passedSession, passedSession,
      false, 400
    );

    assert.match(
      denied.message,
      /Completed sessions/
    );

    pass("REST rejects already passed sessions");

    // TEST 3: mixed range rejected.

    for (const finalProject of [false, true]) {
      const mixed = await request(
        student, UNFINISHED_COURSE,
        mixedEnd - 1, mixedEnd,
        finalProject, 400
      );

      assert.match(
        mixed.message,
        /Completed sessions/
      );
    }

    pass("REST rejects mixed passed and unfinished ranges");

    // TEST 4: fully passed course.

    const lastFinal =
      finalEligibility.total_sessions;

    const ordinaryDenied = await request(
      student, FINAL_COURSE,
      lastFinal, lastFinal,
      false, 400
    );

    assert.match(
      ordinaryDenied.message,
      /Completed sessions/
    );

    pass("Completed course cannot request ordinary mentoring");

    // TEST 5: previously approved final project.

    const lastApproved =
      approvedEligibility.total_sessions;

    const approvedDenied = await request(
      approved, APPROVED_COURSE,
      lastApproved, lastApproved,
      true, 400
    );

    assert.match(
      approvedDenied.message,
      /Final project mentoring is unavailable/
    );

    pass("Previously approved final project cannot be repeated");

    // TEST 6: valid ordinary request.

    const normal = await request(
      student, UNFINISHED_COURSE,
      unfinishedSession,
      unfinishedSession,
      false, 201
    );

    const normalRows = await query(`
      SELECT *
      FROM mentoring_requests
      WHERE id = ?
    `, [normal.request_id]);

    assert.equal(normalRows.length, 1);
    assert.equal(normalRows[0].status, "pending");

    pass("Unfinished session request created successfully");

    // TEST 7: accept valid ordinary request.

    const normalAccepted = await respond(
      normal.request_id,
      "accept",
      200
    );

    const normalMentoring = await getMentoring(
      normal.request_id
    );

    assert.equal(
      normalMentoring.id,
      normalAccepted.mentoring_id
    );

    assert.equal(normalMentoring.status, "active");
    assert.equal(
      normalMentoring.from_session,
      unfinishedSession
    );
    assert.equal(
      normalMentoring.to_session,
      unfinishedSession
    );

    pass("Valid ordinary request accepted successfully");

    await cleanup(normal.request_id);

    // TEST 8: final project only request.

    const finalOnly = await request(
      student, FINAL_COURSE,
      lastFinal, lastFinal,
      true, 201
    );

    const finalRows = await query(`
      SELECT *
      FROM mentoring_requests
      WHERE id = ?
    `, [finalOnly.request_id]);

    assert.equal(finalRows.length, 1);
    assert.equal(finalRows[0].status, "pending");
    assert.equal(
      Number(finalRows[0].include_final_project),
      1
    );

    pass("Eligible final-project-only request created");

    // TEST 9: accept final project only.

    await respond(
      finalOnly.request_id,
      "accept",
      200
    );

    const finalMentoring = await getMentoring(
      finalOnly.request_id
    );

    assert.equal(finalMentoring.status, "active");

    assert.equal(
      Number(finalMentoring.include_final_project),
      1
    );

    const expectedDuration =
      constants.DAYS_PER_SESSION * 86400;

    assert.ok(
      Math.abs(
        Number(finalMentoring.duration_seconds) -
        expectedDuration
      ) <= 10,
      "Final-project-only deadline is incorrect"
    );

    pass("Final-project-only request accepted with correct duration");

    await cleanup(finalOnly.request_id);

    // TEST 10: simulate a legacy pending request
    // whose selected session has already passed.
    // Only a temporary pending record is inserted.

    const stale = await query(`
      INSERT INTO mentoring_requests (
        student_id,
        mentor_id,
        course_id,
        from_session,
        to_session,
        include_final_project,
        status
      )
      VALUES (?, ?, ?, ?, ?, 0, 'pending')
    `, [
      STUDENT_ID,
      MENTOR_ID,
      UNFINISHED_COURSE,
      passedSession,
      passedSession
    ]);

    const staleId = stale.insertId;

    fixtures.add(staleId);

    const staleDenied = await respond(
      staleId,
      "accept",
      409
    );

    assert.match(
      staleDenied.message,
      /Completed sessions/
    );

    const staleRows = await query(`
      SELECT status
      FROM mentoring_requests
      WHERE id = ?
    `, [staleId]);

    assert.equal(staleRows[0].status, "pending");

    const staleMentorings = await query(`
      SELECT id
      FROM mentorings
      WHERE request_id = ?
    `, [staleId]);

    assert.equal(staleMentorings.length, 0);

    pass("Stale pending request cannot be accepted");

    // TEST 11: mentor can still decline.

    await respond(staleId, "reject", 200);

    const declined = await query(`
      SELECT status
      FROM mentoring_requests
      WHERE id = ?
    `, [staleId]);

    assert.equal(declined[0].status, "declined");

    pass("Stale request can still be declined");

    await cleanup(staleId);

    // TEST 12: verify original records.

    assert.deepEqual(
      await snapshot(),
      before,
      "Database snapshot changed"
    );

    pass("Original database records preserved");

    assert.equal(passed, 12);

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/12 TESTS PASSED`);
    console.log("==============================");

  } finally {
    try {
      for (const id of [...fixtures]) {
        await cleanup(id);
      }
    } finally {
      await db.end();
    }
  }
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});
