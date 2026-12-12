const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const BASE = "http://localhost:3001";

const student = process.env.CHAT_STUDENT_TOKEN;
const mentor = process.env.CHAT_MENTOR_TOKEN;
const other = process.env.CHAT_OTHER_TOKEN;

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function query(sql, params = []) {
  const [rows] = await db.query(sql, params);
  return rows;
}

async function api(
  endpoint,
  token,
  expected = 200,
  method = "GET",
  body
) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (body) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(
    BASE + endpoint,
    {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000)
    }
  );

  const data = await response.json();

  assert.ok(
    [].concat(expected).includes(response.status),
    `${endpoint}: HTTP ${response.status}`
  );

  return data;
}

async function run() {
  try {
    assert.ok(student && mentor && other);

    const before = await query(
      "SELECT * FROM messages ORDER BY id"
    );

    const periods = await query(`
      SELECT *
      FROM mentorings
      WHERE student_id = 5 AND mentor_id = 2
      ORDER BY start_at ASC, id ASC
    `);

    assert.ok(
      periods.length >= 2,
      "Multiple mentoring periods required"
    );

    console.table(
      periods.map(row => ({
        id: row.id,
        course: row.course_id,
        status: row.status
      }))
    );

    const periodIds = periods.map(row => row.id);

    const expectedMessages = await query(`
      SELECT msg.id
      FROM messages msg
      JOIN mentorings mt
        ON mt.id = msg.mentoring_id
      WHERE mt.student_id = 5
        AND mt.mentor_id = 2
      ORDER BY msg.sent_at ASC, msg.id ASC
    `);

    const expectedIds = expectedMessages.map(
      row => row.id
    );

    const endpoint = id =>
      `/api/messages/${id}`;

    // TEST 1
    await api(
      endpoint(periodIds[0]),
      null,
      [401, 403]
    );

    pass("Chat history requires authentication");

    // TEST 2
    for (const id of periodIds) {
      const history = await api(
        endpoint(id),
        student
      );

      assert.deepEqual(
        history.messages.map(row => row.id),
        expectedIds
      );
    }

    pass("Student receives continuous history from every mentoring period");

    // TEST 3
    for (const id of periodIds) {
      const history = await api(
        endpoint(id),
        mentor
      );

      assert.deepEqual(
        history.messages.map(row => row.id),
        expectedIds
      );
    }

    pass("Mentor receives the same continuous conversation");

    // TEST 4
    const history = await api(
      endpoint(periodIds[0]),
      student
    );

    assert.equal(
      new Set(
        history.messages.map(row => row.id)
      ).size,
      history.messages.length
    );

    assert.ok(
      history.messages.every(
        row => periodIds.includes(row.mentoring_id)
      )
    );

    pass("History contains no duplicate or foreign messages");

    // TEST 5
    assert.deepEqual(
      history.periods.map(row => row.id),
      periodIds
    );

    for (const period of history.periods) {
      assert.ok(period.course_name);
      assert.ok(period.start_at);
      assert.ok(period.status);
    }

    pass("Mentoring period metadata is available for system messages");

    // TEST 6
    for (const id of periodIds) {
      await api(
        endpoint(id),
        other,
        404
      );
    }

    pass("Another student cannot access this conversation");

    // TEST 7
    const endedPeriods = periods.filter(
      row => row.status !== "active"
    );

    assert.ok(endedPeriods.length > 0);

    for (const period of endedPeriods) {
      const endedHistory = await api(
        endpoint(period.id),
        student
      );

      assert.equal(
        endedHistory.can_chat,
        false
      );

      await api(
        endpoint(period.id),
        student,
        403,
        "POST",
        {
          message_type: "text",
          message_text: "Read-only security test"
        }
      );
    }

    pass("Ended mentoring remains read-only");

    // TEST 8
    const mentorDashboard = await api(
      "/api/mentorings/mentor/dashboard",
      mentor
    );

    const mentorRows = [
      ...mentorDashboard.active_mentorings,
      ...(mentorDashboard.ended_mentorings || [])
    ];

    const studentDashboard = await api(
      "/api/mentorings/student/dashboard",
      student
    );

    const studentRows = studentDashboard.mentorings;

    const latest = history.messages.at(-1);

    const matchingMentorRows = mentorRows.filter(
      row => row.student_id === 5
    );

    const matchingStudentRows = studentRows.filter(
      row => row.mentor_id === 2
    );

    assert.ok(matchingMentorRows.length > 0);
    assert.ok(matchingStudentRows.length > 0);

    for (const row of [
      ...matchingMentorRows,
      ...matchingStudentRows
    ]) {
      assert.equal(
        row.last_message,
        latest?.message_text ?? null
      );

      assert.equal(
        row.last_message_type,
        latest?.message_type ?? null
      );

      assert.equal(
        row.last_message_sender_id,
        latest?.sender_id ?? null
      );
    }

    pass("Both dashboard previews use the latest conversation message");

    // TEST 9
    assert.deepEqual(
      await query(
        "SELECT * FROM messages ORDER BY id"
      ),
      before
    );

    pass("Original messages and attachments preserved");

    assert.equal(passed, 9);

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/9 TESTS PASSED`);
    console.log("==============================");

  } finally {
    await db.end();
  }
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});
