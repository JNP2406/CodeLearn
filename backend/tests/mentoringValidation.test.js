const assert = require("node:assert/strict");

const BASE_URL = "http://localhost:3001/api";

const STUDENT_TOKEN = process.env.STUDENT_TOKEN;
const MENTOR_TOKEN = process.env.MENTOR_TOKEN;
const DEMO_TOKEN = process.env.DEMO_TOKEN;

if (!STUDENT_TOKEN || !MENTOR_TOKEN || !DEMO_TOKEN) {
  console.error("Authentication tokens are required");
  process.exit(1);
}

const validRequest = {
  mentor_id: 2,
  course_id: 2,
  from_session: 1,
  to_session: 5,
  include_final_project: true,
};

let passed = 0;
let failed = 0;

async function test(
  name,
  method,
  endpoint,
  token,
  expectedStatus,
  body = null,
  expectedMessage = null,
) {
  try {
    const response = await fetch(
      `${BASE_URL}${endpoint}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        ...(body !== null && {
          body: JSON.stringify(body),
        }),
        signal: AbortSignal.timeout(15000),
      },
    );

    const data = await response.json();

    assert.equal(
      response.status,
      expectedStatus,
      `Expected HTTP ${expectedStatus}, received HTTP ${response.status}`,
    );

    if (expectedMessage !== null) {
      assert.ok(
        String(data.message || "").includes(expectedMessage),
        `Unexpected response message: ${data.message}`,
      );
    }

    console.log(
      `PASS | ${name} | HTTP ${response.status}`,
    );

    passed++;

  } catch (error) {
    console.log(
      `FAIL | ${name} | ${error.message}`,
    );

    failed++;
  }
}

async function testRequest(
  name,
  changes,
  expectedMessage,
) {
  await test(
    name,
    "POST",
    "/mentorings/student/requests",
    STUDENT_TOKEN,
    400,
    {
      ...validRequest,
      ...changes,
    },
    expectedMessage,
  );
}

async function run() {
  console.log("\nCODELEARN MENTORING VALIDATION");
  console.log("=".repeat(60));

  await testRequest(
    "01. Negative mentor ID",
    { mentor_id: -2 },
    "valid positive integers",
  );

  await testRequest(
    "02. Decimal mentor ID",
    { mentor_id: 2.5 },
    "valid positive integers",
  );

  await testRequest(
    "03. Invalid course ID",
    { course_id: "invalid" },
    "valid positive integers",
  );

  await testRequest(
    "04. Decimal session number",
    { from_session: 1.5 },
    "valid positive integers",
  );

  await testRequest(
    "05. Zero session number",
    { from_session: 0 },
    "valid positive integers",
  );

  await testRequest(
    "06. Reversed session range",
    {
      from_session: 5,
      to_session: 2,
    },
    "Invalid session range",
  );

  await testRequest(
    "07. Session exceeds course limit",
    { to_session: 6 },
    "Invalid session range",
  );

  await testRequest(
    "08. String final project value",
    { include_final_project: "false" },
    "Invalid final project value",
  );

  await testRequest(
    "09. Invalid numeric final project value",
    { include_final_project: 2 },
    "Invalid final project value",
  );

  await test(
    "10. Invalid request ID",
    "PATCH",
    "/mentorings/requests/invalid/respond",
    MENTOR_TOKEN,
    400,
    { action: "accept" },
    "Invalid mentoring request ID",
  );

  await test(
    "11. Invalid acceptance action",
    "PATCH",
    "/mentorings/requests/3/respond",
    MENTOR_TOKEN,
    400,
    { action: "invalid" },
    "Action must be accept or reject",
  );

  await test(
    "12. Invalid mentoring ID",
    "GET",
    "/mentorings/invalid/status",
    STUDENT_TOKEN,
    400,
    null,
    "Invalid mentoring ID",
  );

  await test(
    "13. Duplicate active mentoring",
    "POST",
    "/mentorings/student/requests",
    STUDENT_TOKEN,
    400,
    validRequest,
    "You already have active mentoring",
  );

  await test(
    "14. Previously accepted request",
    "PATCH",
    "/mentorings/requests/3/respond",
    MENTOR_TOKEN,
    400,
    { action: "accept" },
    "This request has already been responded to",
  );

  await test(
    "15. Student attempting to accept request",
    "PATCH",
    "/mentorings/requests/3/respond",
    STUDENT_TOKEN,
    403,
    { action: "accept" },
    "Mentor access only",
  );

  await test(
    "16. Mentor attempting to create request",
    "POST",
    "/mentorings/student/requests",
    MENTOR_TOKEN,
    403,
    validRequest,
    "Student access only",
  );

  await test(
    "17. Unauthorized mentoring access",
    "GET",
    "/mentorings/2/status",
    DEMO_TOKEN,
    404,
    null,
    "Mentoring not found",
  );

  await test(
    "18. Authorized mentoring access",
    "GET",
    "/mentorings/2/status",
    STUDENT_TOKEN,
    200,
  );

  console.log("=".repeat(60));
  console.log(`TOTAL  : ${passed + failed}`);
  console.log(`PASSED : ${passed}`);
  console.log(`FAILED : ${failed}`);
  console.log("=".repeat(60));

  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});