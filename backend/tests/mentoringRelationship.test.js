const assert = require("node:assert/strict");

const BASE_URL = "http://localhost:3001/api";

const STUDENT_TOKEN = process.env.STUDENT_TOKEN;
const DEMO_TOKEN = process.env.DEMO_TOKEN;
const MENTOR_TOKEN = process.env.MENTOR_TOKEN;

if (!STUDENT_TOKEN || !DEMO_TOKEN || !MENTOR_TOKEN) {
  console.error("Authentication tokens are required");
  process.exit(1);
}

let passed = 0;
let failed = 0;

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
    signal: AbortSignal.timeout(15000),
  });

  return {
    status: response.status,
    data: await response.json(),
  };
}

async function test(name, callback) {
  try {
    await callback();

    console.log(`PASS | ${name}`);

    passed++;
  } catch (error) {
    console.log(`FAIL | ${name} | ${error.message}`);

    failed++;
  }
}

async function getDashboard() {
  const result = await api(
    "GET",
    "/mentorings/mentor/dashboard",
    MENTOR_TOKEN,
  );

  assert.equal(result.status, 200);

  return result.data;
}

async function testRelationship(account, token, courseId, courseName) {
  await test(
    `${account} cannot request ${courseName} from the same mentor`,
    async () => {
      const result = await api(
        "POST",
        "/mentorings/student/requests",
        token,
        {
          mentor_id: 2,
          course_id: courseId,
          from_session: 1,
          to_session: 1,
          include_final_project: false,
        },
      );

      assert.equal(
        result.status,
        400,
        JSON.stringify(result.data),
      );

      assert.ok(
        String(result.data.message).includes(
          "You already have active mentoring with this mentor",
        ),
        JSON.stringify(result.data),
      );
    },
  );
}

async function run() {
  console.log("\nCODELEARN MENTORING RELATIONSHIP TEST");
  console.log("=".repeat(65));

  const before = await getDashboard();

  assert.equal(before.active_count, 2);
  assert.equal(before.max_active, 3);

  assert.ok(
    before.active_mentorings.some(
      (item) =>
        Number(item.student_id) === 1 &&
        Number(item.course_id) === 2,
    ),
    "Student Demo must have active C mentoring",
  );

  assert.ok(
    before.active_mentorings.some(
      (item) =>
        Number(item.student_id) === 3 &&
        Number(item.course_id) === 2,
    ),
    "JNP must have active C mentoring",
  );

  const courses = [
    { id: 1, name: "Python" },
    { id: 2, name: "C" },
    { id: 3, name: "Java" },
    { id: 5, name: "Data Structures" },
  ];

  for (const course of courses) {
    await testRelationship(
      "JNP",
      STUDENT_TOKEN,
      course.id,
      course.name,
    );
  }

  for (const course of courses) {
    await testRelationship(
      "Student Demo",
      DEMO_TOKEN,
      course.id,
      course.name,
    );
  }

  const after = await getDashboard();

  await test(
    "Mentor capacity remains unchanged",
    async () => {
      assert.equal(
        after.active_count,
        before.active_count,
      );

      assert.equal(after.active_count, 2);
    },
  );

  await test(
    "No additional pending requests created",
    async () => {
      const beforeIds = before.pending_requests
        .map((item) => Number(item.request_id))
        .sort((a, b) => a - b);

      const afterIds = after.pending_requests
        .map((item) => Number(item.request_id))
        .sort((a, b) => a - b);

      assert.deepEqual(afterIds, beforeIds);
    },
  );

  await test(
    "No duplicate active student-mentor relationships",
    async () => {
      const studentIds = after.active_mentorings.map(
        (item) => Number(item.student_id),
      );

      assert.equal(
        new Set(studentIds).size,
        studentIds.length,
      );
    },
  );

  await test(
    "Existing active mentorings remain unchanged",
    async () => {
      const beforeIds = before.active_mentorings
        .map((item) => Number(item.mentoring_id))
        .sort((a, b) => a - b);

      const afterIds = after.active_mentorings
        .map((item) => Number(item.mentoring_id))
        .sort((a, b) => a - b);

      assert.deepEqual(afterIds, beforeIds);
    },
  );

  console.log("=".repeat(65));
  console.log(`TOTAL  : ${passed + failed}`);
  console.log(`PASSED : ${passed}`);
  console.log(`FAILED : ${failed}`);
  console.log("=".repeat(65));

  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error("FAIL |", error.message);
  process.exitCode = 1;
});