const assert = require("node:assert/strict");

const BASE_URL = "http://localhost:3001/api";

const MENTOR_TOKEN = process.env.MENTOR_TOKEN;
const TEST_STUDENT_3_TOKEN = process.env.TEST_STUDENT_3_TOKEN;
const TEST_MENTOR_2_TOKEN = process.env.TEST_MENTOR_2_TOKEN;

if (
  !MENTOR_TOKEN ||
  !TEST_STUDENT_3_TOKEN ||
  !TEST_MENTOR_2_TOKEN
) {
  console.error("Authentication tokens are required");
  process.exit(1);
}

let passed = 0;

async function api(method, endpoint, token, body = null) {
  const response = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body !== null && {
      body: JSON.stringify(body),
    }),
    signal: AbortSignal.timeout(30000),
  });

  return {
    status: response.status,
    data: await response.json(),
  };
}

function expect(result, status, message = null) {
  assert.equal(
    result.status,
    status,
    JSON.stringify(result.data),
  );

  if (message !== null) {
    assert.ok(
      String(result.data.message || "").includes(message),
      JSON.stringify(result.data),
    );
  }
}

function pass(name) {
  passed++;

  console.log(
    `PASS | ${String(passed).padStart(2, "0")}. ${name}`,
  );
}

async function mentorDashboard(token) {
  const result = await api(
    "GET",
    "/mentorings/mentor/dashboard",
    token,
  );

  expect(result, 200);

  return result.data;
}

async function studentDashboard() {
  const result = await api(
    "GET",
    "/mentorings/student/dashboard",
    TEST_STUDENT_3_TOKEN,
  );

  expect(result, 200);

  return result.data;
}

async function createRequest(mentorId, courseId) {
  return api(
    "POST",
    "/mentorings/student/requests",
    TEST_STUDENT_3_TOKEN,
    {
      mentor_id: mentorId,
      course_id: courseId,
      from_session: 1,
      to_session: 1,
      include_final_project: false,
    },
  );
}

async function respondRequest(token, requestId, action) {
  return api(
    "PATCH",
    `/mentorings/requests/${requestId}/respond`,
    token,
    { action },
  );
}

function activeIds(dashboard) {
  return dashboard.active_mentorings
    .map((item) => Number(item.mentoring_id))
    .sort((a, b) => a - b);
}

function pendingIds(dashboard) {
  return dashboard.pending_requests
    .map((item) => Number(item.request_id))
    .sort((a, b) => a - b);
}

async function run() {
  console.log("\nCODELEARN CROSS-MENTOR ACCEPTANCE TEST");
  console.log("=".repeat(70));

  const beforeA = await mentorDashboard(MENTOR_TOKEN);
  const beforeB = await mentorDashboard(TEST_MENTOR_2_TOKEN);
  const beforeStudent = await studentDashboard();

  assert.equal(beforeA.active_count, 2);
  assert.equal(beforeB.active_count, 0);

  assert.deepEqual(activeIds(beforeA), [2, 3]);
  assert.deepEqual(pendingIds(beforeA), [6]);
  assert.deepEqual(pendingIds(beforeB), []);

  assert.ok(
    beforeA.pending_requests.some(
      (item) =>
        Number(item.request_id) === 6 &&
        Number(item.student_id) === 5 &&
        Number(item.course_id) === 3,
    ),
  );

  assert.ok(
    beforeA.ended_mentorings.some(
      (item) =>
        Number(item.mentoring_id) === 4 &&
        item.status === "completed",
    ),
  );

  assert.equal(beforeStudent.mentorings.length, 0);

  const available = await api(
    "GET",
    "/mentorings/student/mentors",
    TEST_STUDENT_3_TOKEN,
  );

  expect(available, 200);

  for (const mentorId of [2, 6]) {
    const mentor = available.data.mentors.find(
      (item) => Number(item.id) === mentorId,
    );

    assert.ok(mentor, `Mentor ${mentorId} unavailable`);

    assert.ok(
      mentor.specializations.some(
        (item) => Number(item.course_id) === 1,
      ),
    );
  }

  pass("Initial capacity and account verification");

  const declineOld = await respondRequest(
    MENTOR_TOKEN,
    6,
    "reject",
  );

  expect(
    declineOld,
    200,
    "Mentoring request declined",
  );

  const afterDecline = await mentorDashboard(MENTOR_TOKEN);

  assert.deepEqual(pendingIds(afterDecline), []);
  assert.equal(afterDecline.active_count, 2);

  pass("Previous Java request successfully declined");

  const requests = await Promise.all([
    createRequest(2, 1),
    createRequest(6, 1),
  ]);

  expect(requests[0], 201);
  expect(requests[1], 201);

  const requestA = Number(requests[0].data.request_id);
  const requestB = Number(requests[1].data.request_id);

  assert.ok(Number.isSafeInteger(requestA) && requestA > 0);
  assert.ok(Number.isSafeInteger(requestB) && requestB > 0);
  assert.notEqual(requestA, requestB);

  console.log("Mentor Demo request ID:", requestA);
  console.log("Mentor Test 2 request ID:", requestB);

  pass("Same course requests to different mentors allowed");

  const pendingA = await mentorDashboard(MENTOR_TOKEN);
  const pendingB = await mentorDashboard(TEST_MENTOR_2_TOKEN);

  assert.deepEqual(pendingIds(pendingA), [requestA]);
  assert.deepEqual(pendingIds(pendingB), [requestB]);

  for (const dashboard of [pendingA, pendingB]) {
    assert.ok(
      dashboard.pending_requests.every(
        (item) =>
          Number(item.student_id) === 5 &&
          Number(item.course_id) === 1,
      ),
    );
  }

  pass("Both pending requests verified");

  const candidates = [
    {
      mentorId: 2,
      mentorName: "Mentor Demo",
      requestId: requestA,
      token: MENTOR_TOKEN,
    },
    {
      mentorId: 6,
      mentorName: "Mentor Test 2",
      requestId: requestB,
      token: TEST_MENTOR_2_TOKEN,
    },
  ];

  const results = await Promise.all(
    candidates.map(async (candidate) => ({
      ...candidate,
      result: await respondRequest(
        candidate.token,
        candidate.requestId,
        "accept",
      ),
    })),
  );

  const statuses = results
    .map((item) => item.result.status)
    .sort((a, b) => a - b);

  console.log("Parallel acceptance HTTP statuses:", statuses);

  assert.deepEqual(statuses, [200, 400]);

  const winner = results.find(
    (item) => item.result.status === 200,
  );

  const loser = results.find(
    (item) => item.result.status === 400,
  );

  const newMentoringId = Number(
    winner.result.data.mentoring_id,
  );

  assert.ok(
    Number.isSafeInteger(newMentoringId) &&
      newMentoringId > 0,
  );

  pass("Only one concurrent acceptance succeeds");

  expect(
    loser.result,
    400,
    "You already have active mentoring for this course",
  );

  pass("Second acceptance blocked by course relationship");

  const student = await studentDashboard();

  const activeMentorings = student.mentorings.filter(
    (item) => item.status === "active",
  );

  assert.equal(activeMentorings.length, 1);

  assert.equal(
    Number(activeMentorings[0].course_id),
    1,
  );

  assert.equal(
    Number(activeMentorings[0].mentor_id),
    winner.mentorId,
  );

  assert.equal(
    Number(activeMentorings[0].mentoring_id),
    newMentoringId,
  );

  pass("Student has exactly one active Python mentoring");

  const finalA = await mentorDashboard(MENTOR_TOKEN);
  const finalB = await mentorDashboard(TEST_MENTOR_2_TOKEN);

  assert.equal(
    finalA.active_count,
    winner.mentorId === 2 ? 3 : 2,
  );

  assert.equal(
    finalB.active_count,
    winner.mentorId === 6 ? 1 : 0,
  );

  assert.deepEqual(
    activeIds(finalA),
    winner.mentorId === 2
      ? [2, 3, newMentoringId].sort((a, b) => a - b)
      : [2, 3],
  );

  assert.deepEqual(
    activeIds(finalB),
    winner.mentorId === 6 ? [newMentoringId] : [],
  );

  pass("Both mentor capacities remain correct");

  const loserDashboard =
    loser.mentorId === 2 ? finalA : finalB;

  assert.deepEqual(
    pendingIds(loserDashboard),
    [loser.requestId],
  );

  const retry = await respondRequest(
    loser.token,
    loser.requestId,
    "accept",
  );

  expect(
    retry,
    400,
    "You already have active mentoring for this course",
  );

  pass("Repeated conflicting acceptance remains blocked");

  const lastA = await mentorDashboard(MENTOR_TOKEN);
  const lastB = await mentorDashboard(TEST_MENTOR_2_TOKEN);
  const lastStudent = await studentDashboard();

  assert.deepEqual(activeIds(lastA), activeIds(finalA));
  assert.deepEqual(activeIds(lastB), activeIds(finalB));

  assert.deepEqual(pendingIds(lastA), pendingIds(finalA));
  assert.deepEqual(pendingIds(lastB), pendingIds(finalB));

  assert.equal(
    lastStudent.mentorings.filter(
      (item) => item.status === "active",
    ).length,
    1,
  );

  pass("Final relationship and capacity integrity");

  console.log("=".repeat(70));
  console.log("ACCEPTED MENTOR    :", winner.mentorName);
  console.log("BLOCKED MENTOR     :", loser.mentorName);
  console.log("ACCEPTED REQUEST ID:", winner.requestId);
  console.log("PENDING REQUEST ID :", loser.requestId);
  console.log("NEW MENTORING ID   :", newMentoringId);
  console.log("MENTOR DEMO        :", `${lastA.active_count}/3`);
  console.log("MENTOR TEST 2      :", `${lastB.active_count}/3`);
  console.log("=".repeat(70));
  console.log("TOTAL  : 10");
  console.log(`PASSED : ${passed}`);
  console.log("FAILED : 0");
  console.log("=".repeat(70));
}

run().catch((error) => {
  console.error("\nFAIL |", error.message);
  console.error(`Completed checks: ${passed}/10`);
  console.error("Testing stopped.");
  console.error("Inspect database before rerunning.");
  process.exitCode = 1;
});