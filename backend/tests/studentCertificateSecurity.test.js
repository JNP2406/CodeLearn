const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const BASE = "http://localhost:3001/api/certificates";

const owner = process.env.CERT_OWNER_TOKEN;
const other = process.env.CERT_OTHER_TOKEN;
const unclaimed = process.env.CERT_UNCLAIMED_TOKEN;
const mentor = process.env.CERT_MENTOR_TOKEN;

let passed = 0;

const fixture = {
  requestId: null,
  mentoringId: null,
  reviewId: null
};

const tables = [
  "student_certificates",
  "case_study_reviews",
  "mentorings",
  "mentoring_requests",
  "notifications"
];

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function query(sql, params = []) {
  const [result] = await db.query(sql, params);
  return result;
}

async function snapshot() {
  const result = {};

  for (const table of tables) {
    result[table] = await query(
      "SELECT * FROM ?? ORDER BY id",
      [table]
    );
  }

  return result;
}

async function api(
  token,
  endpoint,
  method = "GET",
  expected = 200
) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(
    `${BASE}${endpoint}`,
    {
      method,
      headers,
      signal: AbortSignal.timeout(30000)
    }
  );

  const data = await response.json();

  assert.ok(
    [].concat(expected).includes(response.status),
    `${method} ${endpoint}: HTTP ${response.status} ${JSON.stringify(data)}`
  );

  return {
    status: response.status,
    data
  };
}

async function createFixture() {
  const request = await query(`
    INSERT INTO mentoring_requests (
      student_id,
      mentor_id,
      course_id,
      from_session,
      to_session,
      include_final_project,
      status
    )
    VALUES (5, 2, 1, 1, 5, 1, 'accepted')
  `);

  fixture.requestId = request.insertId;

  const mentoring = await query(`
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
      ended_at,
      status
    )
    VALUES (
      ?, 5, 2, 1, 1, 5, 1,
      DATE_SUB(NOW(), INTERVAL 2 DAY),
      DATE_ADD(NOW(), INTERVAL 1 DAY),
      NOW(),
      'completed'
    )
  `, [fixture.requestId]);

  fixture.mentoringId = mentoring.insertId;

  const review = await query(`
    INSERT INTO case_study_reviews (
      mentoring_id,
      case_study_id,
      status,
      reviewed_at
    )
    VALUES (?, 1, 'approved', NOW())
  `, [fixture.mentoringId]);

  fixture.reviewId = review.insertId;

  console.log("[SETUP] Temporary approved review created");
}

async function cleanup() {
  if (fixture.reviewId !== null) {
    await query(`
      DELETE FROM student_certificates
      WHERE review_id = ?
    `, [fixture.reviewId]);

    await query(`
      DELETE FROM case_study_reviews
      WHERE id = ?
        AND mentoring_id = ?
    `, [
      fixture.reviewId,
      fixture.mentoringId
    ]);
  }

  if (fixture.mentoringId !== null) {
    await query(`
      DELETE FROM mentorings
      WHERE id = ?
        AND request_id = ?
    `, [
      fixture.mentoringId,
      fixture.requestId
    ]);
  }

  if (fixture.requestId !== null) {
    await query(`
      DELETE FROM mentoring_requests
      WHERE id = ?
        AND student_id = 5
        AND mentor_id = 2
        AND course_id = 1
    `, [fixture.requestId]);
  }

  console.log("[CLEANUP] Test fixtures removed");
}

async function run() {
  let before;

  try {
    assert.ok(owner && other && mentor && unclaimed);

    before = await snapshot();

    const existing = before.student_certificates.find(
      row =>
        row.id === 1 &&
        row.student_id === 3 &&
        row.course_id === 2
    );

    assert.ok(existing, "Original certificate not found");

    assert.ok(
      !before.student_certificates.some(
        row =>
          row.student_id === 5 &&
          row.course_id === 1
      ),
      "Fresh claim fixture is no longer available"
    );

    const cases = await query(`
      SELECT id
      FROM case_studies
      WHERE id = 1 AND course_id = 1
    `);

    assert.equal(cases.length, 1);

    console.log("[SETUP] Existing database fixtures verified");

    const endpoints = [
      ["/my-certificates", "GET"],
      ["/course/2/claim", "POST"]
    ];

    // TEST 1: Authentication.
    for (const [endpoint, method] of endpoints) {
      await api(
        null, endpoint, method, [401, 403]
      );
    }

    pass("Certificate endpoints require authentication");

    // TEST 2: Invalid tokens.
    for (const [endpoint, method] of endpoints) {
      await api(
        "invalid-test-token",
        endpoint,
        method,
        [401, 403]
      );
    }

    pass("Invalid authentication tokens rejected");

    // TEST 3: Role-based access control.
    for (const [endpoint, method] of endpoints) {
      await api(
        mentor, endpoint, method, 403
      );
    }

    pass("Mentor cannot access student certificate endpoints");

    // TEST 4: Strict course ID.
    for (const id of [
      "abc",
      "0",
      "-1",
      "2abc",
      "2.0",
      "2e0",
      "0x2",
      "2147483648",
      " 2 "
    ]) {
      await api(
        owner,
        `/course/${encodeURIComponent(id)}/claim`,
        "POST",
        400
      );
    }

    pass("Malformed course IDs rejected");

    // TEST 5: Certificate list ownership.
    const ownerList = await api(
      owner, "/my-certificates"
    );

    const otherList = await api(
      other, "/my-certificates"
    );

    const unclaimedList = await api(
      unclaimed, "/my-certificates"
    );

    assert.equal(
      unclaimedList.data.certificates.length,
      0
    );

    for (const [response, studentId] of [
      [ownerList, 3],
      [otherList, 5],
      [unclaimedList, 1]
    ]) {
      for (const certificate of response.data.certificates) {
        const original = before.student_certificates.find(
          row => row.id === certificate.id
        );

        assert.ok(original);
        assert.equal(certificate.student_id, studentId);
        assert.equal(certificate.review_id, original.review_id);

        const courses = await query(
          "SELECT name FROM courses WHERE id = ?",
          [original.course_id]
        );

        assert.equal(courses.length, 1);
        assert.equal(certificate.course_name, courses[0].name);
      }
      assert.deepEqual(
        response.data.certificates
          .map(row => row.id)
          .sort((a, b) => a - b),
        before.student_certificates
          .filter(row => row.student_id === studentId)
          .map(row => row.id)
          .sort((a, b) => a - b)
      );
    }

    pass("Certificate lists are isolated per student");

    // TEST 6: Query parameter tampering.
    const spoofed = await api(
      other,
      "/my-certificates?student_id=3&user_id=3"
    );

    assert.deepEqual(
      spoofed.data.certificates,
      otherList.data.certificates
    );

    pass("Client-supplied student ID cannot override ownership");

    // TEST 7: Unauthorized claim.
    await api(
      unclaimed,
      "/course/2/claim?student_id=3",
      "POST",
      403
    );

    await api(
      other,
      "/course/1/claim",
      "POST",
      403
    );

    assert.deepEqual(await snapshot(), before);

    pass("Foreign approval and not approved review cannot be claimed");

    // TEST 8: Existing certificate preservation.
    const repeated = await api(
      owner,
      "/course/2/claim",
      "POST"
    );

    assert.equal(
      repeated.data.certificate.id,
      existing.id
    );

    assert.equal(
      repeated.data.certificate.certificate_id,
      existing.certificate_id
    );

    assert.deepEqual(
      repeated.data.certificate,
      {
        ...JSON.parse(JSON.stringify(existing)),
        course_name: "C"
      }
    );

    assert.deepEqual(
      repeated.data.certificate,
      ownerList.data.certificates.find(
        row => row.id === existing.id
      )
    );

    assert.deepEqual(await snapshot(), before);

    pass("Existing certificate identity and timestamp preserved");

    // Fresh approved fixture for real concurrent claims.
    await createFixture();

    // TEST 9: Actual concurrent REST requests.
    const settled = await Promise.allSettled(
      Array.from(
        { length: 12 },
        () => api(
          other,
          "/course/1/claim",
          "POST",
          [200, 201]
        )
      )
    );

    for (const result of settled) {
      assert.equal(
        result.status,
        "fulfilled",
        String(result.reason || "")
      );
    }

    const concurrent = settled.map(
      result => result.value
    );

    assert.equal(
      concurrent.filter(row => row.status === 201).length,
      1
    );

    assert.equal(
      concurrent.filter(row => row.status === 200).length,
      11
    );

    pass("12 concurrent REST claims return one HTTP 201 and eleven HTTP 200");

    // TEST 10: Exactly one certificate.
    const certificate = concurrent[0].data.certificate;

    for (const response of concurrent) {
      assert.deepEqual(
        response.data.certificate,
        certificate
      );
    }

    const rows = await query(`
      SELECT *
      FROM student_certificates
      WHERE review_id = ?
    `, [fixture.reviewId]);

    assert.equal(rows.length, 1);
    assert.equal(rows[0].student_id, 5);
    assert.equal(rows[0].mentor_id, 2);
    assert.equal(rows[0].course_id, 1);

    assert.deepEqual(
      certificate,
      {
        ...JSON.parse(JSON.stringify(rows[0])),
        course_name: "Python"
      }
    );

    pass("Concurrent REST claims create exactly one owned certificate");

    // TEST 11: New certificate remains private.
    const ownerAfter = await api(
      owner, "/my-certificates"
    );

    const otherAfter = await api(
      other, "/my-certificates"
    );

    assert.deepEqual(
      ownerAfter.data.certificates,
      ownerList.data.certificates
    );

    assert.equal(
      otherAfter.data.certificates.length,
      otherList.data.certificates.length + 1
    );

    assert.equal(
      otherAfter.data.certificates.filter(
        row => row.id === certificate.id
      ).length,
      1
    );

    assert.deepEqual(
      otherAfter.data.certificates.find(
        row => row.id === certificate.id
      ),
      certificate
    );

    assert.deepEqual(
      (await api(
        unclaimed,
        "/my-certificates"
      )).data.certificates,
      unclaimedList.data.certificates
    );

    pass("Newly claimed certificate is visible only to its owner");

  } finally {
    try {
      await cleanup();

      // TEST 12: Original database integrity.
      if (before) {
        assert.deepEqual(
          await snapshot(),
          before
        );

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

run().catch(error => {
  console.error("[FAIL]", error.message);
  console.error("[FIXTURE IDS]", fixture);
  process.exitCode = 1;
});
