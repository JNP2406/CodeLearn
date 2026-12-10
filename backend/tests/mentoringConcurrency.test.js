const assert = require("node:assert/strict");

const BASE_URL = "http://localhost:3001/api";

const STUDENT_TOKEN = process.env.STUDENT_TOKEN;
const MENTOR_TOKEN = process.env.MENTOR_TOKEN;
const DEMO_TOKEN = process.env.DEMO_TOKEN;
const TEST_STUDENT_2_TOKEN = process.env.TEST_STUDENT_2_TOKEN;
const TEST_STUDENT_3_TOKEN = process.env.TEST_STUDENT_3_TOKEN;
const TEST_MENTOR_2_TOKEN = process.env.TEST_MENTOR_2_TOKEN;

const tokens = {
  STUDENT_TOKEN,
  MENTOR_TOKEN,
  DEMO_TOKEN,
  TEST_STUDENT_2_TOKEN,
  TEST_STUDENT_3_TOKEN,
  TEST_MENTOR_2_TOKEN,
};

for (const [name, token] of Object.entries(tokens)) {
  if (!token) {
    console.error(`${name} is required`);
    process.exit(1);
  }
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

  const data = await response.json();

  return {
    status: response.status,
    data,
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

function requestBody(mentorId, courseId) {
  return {
    mentor_id: mentorId,
    course_id: courseId,
    from_session: 1,
    to_session: 1,
    include_final_project: false,
  };
}

async function createRequest(token, mentorId, courseId) {
  return api(
    "POST",
    "/mentorings/student/requests",
    token,
    requestBody(mentorId, courseId),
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

async function mentorDashboard(token) {
  const result = await api(
    "GET",
    "/mentorings/mentor/dashboard",
    token,
  );

  expect(result, 200);

  return result.data;
}

async function studentDashboard(token) {
  const result = await api(
    "GET",
    "/mentorings/student/dashboard",
    token,
  );

  expect(result, 200);

  return result.data;
}

async function findMentors(token) {
  const result = await api(
    "GET",
    "/mentorings/student/mentors",
    token,
  );

  expect(result, 200);

  return result.data.mentors;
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

function assertUniqueRelationships(mentorings) {
  const mentorKeys = mentorings.map(
    (item) => `${item.student_id}-${item.mentor_id}`,
  );

  const courseKeys = mentorings.map(
    (item) => `${item.student_id}-${item.course_id}`,
  );

  assert.equal(
    new Set(mentorKeys).size,
    mentorKeys.length,
    "Duplicate active student-mentor relationship",
  );

  assert.equal(
    new Set(courseKeys).size,
    courseKeys.length,
    "Duplicate active student-course relationship",
  );
}

async function run() {
  console.log("\nCODELEARN MENTORING CONCURRENCY TEST");
  console.log("=".repeat(70));

  const before = await mentorDashboard(MENTOR_TOKEN);
  const secondMentorBefore = await mentorDashboard(
    TEST_MENTOR_2_TOKEN,
  );

  assert.equal(before.active_count, 2);
  assert.equal(before.max_active, 3);
  assert.deepEqual(activeIds(before), [2, 3]);
  assert.equal(before.pending_requests.length, 0);

  assert.equal(secondMentorBefore.active_count, 0);
  assert.equal(secondMentorBefore.pending_requests.length, 0);

  const jnpBefore = await studentDashboard(STUDENT_TOKEN);
  const demoBefore = await studentDashboard(DEMO_TOKEN);
  const testStudent2Before = await studentDashboard(
    TEST_STUDENT_2_TOKEN,
  );
  const testStudent3Before = await studentDashboard(
    TEST_STUDENT_3_TOKEN,
  );

  assert.ok(
    jnpBefore.mentorings.some(
      (item) =>
        Number(item.mentoring_id) === 2 &&
        item.status === "active",
    ),
  );

  assert.ok(
    demoBefore.mentorings.some(
      (item) =>
        Number(item.mentoring_id) === 3 &&
        item.status === "active",
    ),
  );

  assert.equal(testStudent2Before.mentorings.length, 0);
  assert.equal(testStudent3Before.mentorings.length, 0);

  const availableMentors = await findMentors(STUDENT_TOKEN);

  const mentorTest2 = availableMentors.find(
    (item) => Number(item.id) === 6,
  );

  assert.ok(
    mentorTest2,
    "Mentor Test 2 is not available",
  );

  const specializations = mentorTest2.specializations.map(
    (item) => Number(item.course_id),
  );

  assert.ok(specializations.includes(1));
  assert.ok(specializations.includes(2));

  pass("Initial capacity and account verification");

  const duplicates = await Promise.all([
    createRequest(TEST_STUDENT_2_TOKEN, 2, 1),
    createRequest(TEST_STUDENT_2_TOKEN, 2, 1),
  ]);

  const duplicateStatuses = duplicates
    .map((item) => item.status)
    .sort((a, b) => a - b);

  console.log(
    "Parallel request HTTP statuses:",
    duplicateStatuses,
  );

  assert.deepEqual(duplicateStatuses, [201, 400]);

  const created = duplicates.find(
    (item) => item.status === 201,
  );

  const blocked = duplicates.find(
    (item) => item.status === 400,
  );

  expect(
    blocked,
    400,
    "You already have a pending request with this mentor",
  );

  const requestA = Number(created.data.request_id);

  assert.ok(Number.isSafeInteger(requestA) && requestA > 0);

  console.log("Student Test 2 request ID:", requestA);

  pass("Concurrent duplicate request protection");

  const crossCoursePending = await createRequest(
    TEST_STUDENT_2_TOKEN,
    2,
    3,
  );

  expect(
    crossCoursePending,
    400,
    "You already have a pending request with this mentor",
  );

  pass("Duplicate pending request across different courses");

  const secondRequest = await createRequest(
    TEST_STUDENT_3_TOKEN,
    2,
    3,
  );

  expect(secondRequest, 201);

  const requestB = Number(secondRequest.data.request_id);

  assert.ok(Number.isSafeInteger(requestB) && requestB > 0);
  assert.notEqual(requestA, requestB);

  console.log("Student Test 3 request ID:", requestB);

  pass("Second eligible student can create request");

  const pending = await mentorDashboard(MENTOR_TOKEN);

  assert.deepEqual(
    pendingIds(pending),
    [requestA, requestB].sort((a, b) => a - b),
  );

  assert.equal(pending.active_count, 2);

  assert.ok(
    pending.pending_requests.some(
      (item) =>
        Number(item.request_id) === requestA &&
        Number(item.student_id) === 4 &&
        Number(item.course_id) === 1,
    ),
  );

  assert.ok(
    pending.pending_requests.some(
      (item) =>
        Number(item.request_id) === requestB &&
        Number(item.student_id) === 5 &&
        Number(item.course_id) === 3,
    ),
  );

  pass("Exactly two valid pending requests");

  const candidates = [
    {
      requestId: requestA,
      studentId: 4,
      courseId: 1,
      token: TEST_STUDENT_2_TOKEN,
      name: "Student Test 2",
    },
    {
      requestId: requestB,
      studentId: 5,
      courseId: 3,
      token: TEST_STUDENT_3_TOKEN,
      name: "Student Test 3",
    },
  ];

  const acceptanceResults = await Promise.all(
    candidates.map(async (candidate) => ({
      ...candidate,
      result: await respondRequest(
        MENTOR_TOKEN,
        candidate.requestId,
        "accept",
      ),
    })),
  );

  const acceptanceStatuses = acceptanceResults
    .map((item) => item.result.status)
    .sort((a, b) => a - b);

  console.log(
    "Parallel acceptance HTTP statuses:",
    acceptanceStatuses,
  );

  assert.deepEqual(acceptanceStatuses, [200, 400]);

  const winner = acceptanceResults.find(
    (item) => item.result.status === 200,
  );

  const loser = acceptanceResults.find(
    (item) => item.result.status === 400,
  );

  expect(
    loser.result,
    400,
    "You already have 3 active mentees",
  );

  const newMentoringId = Number(
    winner.result.data.mentoring_id,
  );

  assert.ok(
    Number.isSafeInteger(newMentoringId) &&
      newMentoringId > 0,
  );

  console.log("Accepted student:", winner.name);
  console.log("Blocked student:", loser.name);
  console.log("New mentoring ID:", newMentoringId);

  pass("Concurrent acceptance permits only one student");

  const full = await mentorDashboard(MENTOR_TOKEN);

  assert.equal(full.active_count, 3);
  assert.equal(full.max_active, 3);

  assert.deepEqual(
    activeIds(full),
    [2, 3, newMentoringId].sort((a, b) => a - b),
  );

  assert.deepEqual(
    pendingIds(full),
    [loser.requestId],
  );

  const activeStudents = full.active_mentorings.map(
    (item) => Number(item.student_id),
  );

  assert.equal(
    new Set(activeStudents).size,
    3,
  );

  pass("Maximum capacity is exactly three different students");

  const retryAcceptance = await respondRequest(
    MENTOR_TOKEN,
    loser.requestId,
    "accept",
  );

  expect(
    retryAcceptance,
    400,
    "You already have 3 active mentees",
  );

  pass("Acceptance blocked when mentor capacity is full");

  const fullMentorRequest = await createRequest(
    loser.token,
    2,
    5,
  );

  expect(
    fullMentorRequest,
    400,
    "Mentor already has 3 active mentees",
  );

  pass("New request blocked when mentor capacity is full");

  const visibleMentors = await findMentors(loser.token);

  assert.ok(
    !visibleMentors.some(
      (item) => Number(item.id) === 2,
    ),
  );

  assert.ok(
    visibleMentors.some(
      (item) => Number(item.id) === 6,
    ),
  );

  pass("Full mentor hidden from Find Mentor API");

  const sameCourse = await createRequest(
    STUDENT_TOKEN,
    6,
    2,
  );

  expect(
    sameCourse,
    400,
    "You already have active mentoring for this course",
  );

  pass("Same course with different mentor is blocked");

  const differentCourse = await createRequest(
    STUDENT_TOKEN,
    6,
    1,
  );

  expect(differentCourse, 201);

  const crossMentorRequestId = Number(
    differentCourse.data.request_id,
  );

  assert.ok(
    Number.isSafeInteger(crossMentorRequestId) &&
      crossMentorRequestId > 0,
  );

  const secondMentorPending = await mentorDashboard(
    TEST_MENTOR_2_TOKEN,
  );

  assert.deepEqual(
    pendingIds(secondMentorPending),
    [crossMentorRequestId],
  );

  assert.ok(
    secondMentorPending.pending_requests.some(
      (item) =>
        Number(item.request_id) === crossMentorRequestId &&
        Number(item.student_id) === 3 &&
        Number(item.course_id) === 1,
    ),
  );

  console.log(
    "Cross-mentor request ID:",
    crossMentorRequestId,
  );

  pass("Different course with different mentor is allowed");

  const decline = await respondRequest(
    TEST_MENTOR_2_TOKEN,
    crossMentorRequestId,
    "reject",
  );

  expect(
    decline,
    200,
    "Mentoring request declined",
  );

  const declineDashboard = await mentorDashboard(
    TEST_MENTOR_2_TOKEN,
  );

  assert.equal(declineDashboard.pending_requests.length, 0);
  assert.equal(declineDashboard.active_count, 0);

  pass("Mentor can decline a valid pending request");

  const finalMentor = await mentorDashboard(MENTOR_TOKEN);
  const finalSecondMentor = await mentorDashboard(
    TEST_MENTOR_2_TOKEN,
  );

  assert.equal(finalMentor.active_count, 3);
  assert.equal(finalSecondMentor.active_count, 0);

  assert.deepEqual(
    activeIds(finalMentor),
    [2, 3, newMentoringId].sort((a, b) => a - b),
  );

  assert.deepEqual(
    pendingIds(finalMentor),
    [loser.requestId],
  );

  const allActive = [
    ...finalMentor.active_mentorings.map(
      (item) => ({ ...item, mentor_id: 2 }),
    ),
    ...finalSecondMentor.active_mentorings.map(
      (item) => ({ ...item, mentor_id: 6 }),
    ),
  ];

  assertUniqueRelationships(allActive);

  pass("Final capacity and relationship integrity");

  console.log("=".repeat(70));
  console.log("ACCEPTED REQUEST ID:", winner.requestId);
  console.log("PENDING REQUEST ID :", loser.requestId);
  console.log("NEW MENTORING ID   :", newMentoringId);
  console.log("DECLINED REQUEST ID:", crossMentorRequestId);
  console.log("FINAL CAPACITY     : 3/3");
  console.log("=".repeat(70));
  console.log("TOTAL  : 14");
  console.log(`PASSED : ${passed}`);
  console.log("FAILED : 0");
  console.log("=".repeat(70));
}

run().catch((error) => {
  console.error("\nFAIL |", error.message);
  console.error(`Completed checks: ${passed}/14`);
  console.error("Testing stopped.");
  console.error("Inspect database before rerunning this script.");
  process.exitCode = 1;
});