const assert = require("node:assert/strict");

const {
  applyMentoringEligibility,
} = require("../utils/mentoringEligibility");

const BASE_URL = "http://localhost:3001/api";

const tokens = {
  JNP: process.env.STUDENT_TOKEN,
  DEMO: process.env.DEMO_TOKEN,
  STUDENT2: process.env.TEST_STUDENT_2_TOKEN,
  STUDENT3: process.env.TEST_STUDENT_3_TOKEN,
  MENTOR: process.env.MENTOR_TOKEN,
  MENTOR2: process.env.TEST_MENTOR_2_TOKEN,
};

for (const [name, token] of Object.entries(tokens)) {
  if (!token) {
    console.error(`${name} token is required`);
    process.exit(1);
  }
}

const ACTIVE_REASON =
  "You already have active mentoring with this mentor";

const PENDING_REASON =
  "You already have a pending request with this mentor";

const COURSE_REASON =
  "You already have active mentoring for this course";

let passed = 0;
let failed = 0;

async function get(endpoint, token) {
  const response = await fetch(`${BASE_URL}${endpoint}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(30000),
  });

  return {
    status: response.status,
    data: await response.json(),
  };
}

async function test(name, callback) {
  try {
    await callback();
    passed++;
    console.log(`PASS | ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL | ${name} | ${error.message}`);
  }
}

async function getMentors(token) {
  const response = await get(
    "/mentorings/student/mentors",
    token
  );

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.data.mentors));

  return response.data.mentors;
}

async function getDashboard(token) {
  const response = await get(
    "/mentorings/mentor/dashboard",
    token
  );

  assert.equal(response.status, 200);

  return response.data;
}

function findMentor(mentors, id) {
  const mentor = mentors.find(
    item => Number(item.id) === id
  );

  assert.ok(mentor, `Mentor ${id} not found`);

  return mentor;
}

function findCourse(mentor, id) {
  const course = mentor.specializations.find(
    item => Number(item.course_id) === id
  );

  assert.ok(course, `Course ${id} not found`);

  return course;
}

function expectEligibility(item, allowed, reason = null) {
  assert.equal(item.can_request, allowed);
  assert.equal(item.request_block_reason, reason);
}

function mockMentor() {
  return {
    id: 2,
    name: "Mentor Demo",
    active_mentees: 1,
    specializations: [
      {
        course_id: 1,
        course_name: "Python",
      },
      {
        course_id: 2,
        course_name: "C",
      },
    ],
  };
}

function mockEligibility(
  activeMentors = [],
  activeCourses = [],
  pendingMentors = []
) {
  return {
    activeMentorIds: new Set(activeMentors),
    activeCourseIds: new Set(activeCourses),
    pendingMentorIds: new Set(pendingMentors),
  };
}

function snapshotDashboard(dashboard) {
  return {
    active_count: dashboard.active_count,
    max_active: dashboard.max_active,
    active_mentorings: dashboard.active_mentorings
      .map(item => Number(item.mentoring_id))
      .sort((a, b) => a - b),
    pending_requests: dashboard.pending_requests
      .map(item => Number(item.request_id))
      .sort((a, b) => a - b),
  };
}

async function run() {
  console.log("\nCODELEARN LIFECYCLE REGRESSION TEST");
  console.log("=".repeat(70));

  const mentorBefore = await getDashboard(tokens.MENTOR);
  const mentor2Before = await getDashboard(tokens.MENTOR2);

  const results = {
    JNP: await getMentors(tokens.JNP),
    DEMO: await getMentors(tokens.DEMO),
    STUDENT2: await getMentors(tokens.STUDENT2),
    STUDENT3: await getMentors(tokens.STUDENT3),
  };

  await test("Mentor capacity released after mentoring ends", () => {
    assert.equal(mentorBefore.active_count, 0);
    assert.equal(mentorBefore.max_active, 3);
    assert.equal(mentor2Before.active_count, 0);
    assert.equal(mentor2Before.max_active, 3);
  });

  await test("Existing pending request ID 9 preserved", () => {
    assert.ok(
      mentor2Before.pending_requests.some(
        item =>
          Number(item.request_id) === 9 &&
          Number(item.student_id) === 5 &&
          Number(item.course_id) === 1
      )
    );
  });

  await test("Both available mentors visible to all students", () => {
    for (const mentors of Object.values(results)) {
      assert.equal(
        findMentor(mentors, 2).active_mentees,
        0
      );

      assert.equal(
        findMentor(mentors, 6).active_mentees,
        0
      );
    }
  });

  await test("JNP can request courses after completion", () => {
    const mentor = findMentor(results.JNP, 6);

    expectEligibility(mentor, true);
    expectEligibility(findCourse(mentor, 1), true);
    expectEligibility(findCourse(mentor, 2), true);
  });

  await test("Student Demo can request courses after completion", () => {
    const mentor = findMentor(results.DEMO, 6);

    expectEligibility(mentor, true);
    expectEligibility(findCourse(mentor, 1), true);
    expectEligibility(findCourse(mentor, 2), true);
  });

  await test("Completed relationship does not block mentor", () => {
    expectEligibility(
      findMentor(results.STUDENT2, 2),
      true
    );
  });

  await test("Completed relationship does not block course", () => {
    const mentor = findMentor(results.STUDENT2, 6);

    expectEligibility(findCourse(mentor, 1), true);
    expectEligibility(findCourse(mentor, 2), true);
  });

  await test("Pending request still blocks Student Test 3", () => {
    expectEligibility(
      findMentor(results.STUDENT3, 6),
      false,
      PENDING_REASON
    );
  });

  await test("Pending request blocks every course of same mentor", () => {
    const mentor = findMentor(results.STUDENT3, 6);

    assert.ok(mentor.specializations.length > 0);

    for (const course of mentor.specializations) {
      expectEligibility(
        course,
        false,
        PENDING_REASON
      );
    }
  });

  await test("Ended relationships do not block another mentor", () => {
    const mentor = findMentor(results.STUDENT3, 2);

    expectEligibility(mentor, true);
    expectEligibility(findCourse(mentor, 1), true);
  });

  await test("Existing API response fields preserved", () => {
    for (const mentors of Object.values(results)) {
      for (const mentor of mentors) {
        for (const field of [
          "id",
          "name",
          "campus",
          "profile_image",
          "cover_image",
          "active_mentees",
          "can_request",
          "request_block_reason",
        ]) {
          assert.ok(field in mentor, `Missing ${field}`);
        }

        assert.equal(typeof mentor.can_request, "boolean");
        assert.ok(Array.isArray(mentor.specializations));

        for (const course of mentor.specializations) {
          assert.ok("course_id" in course);
          assert.ok("course_name" in course);
          assert.ok("request_block_reason" in course);
          assert.equal(typeof course.can_request, "boolean");
        }
      }
    }
  });

  await test("Mentor cannot access student eligibility API", async () => {
    const response = await get(
      "/mentorings/student/mentors",
      tokens.MENTOR
    );

    assert.equal(response.status, 403);
  });

  await test("Active relationship blocks same mentor and courses", () => {
    const [mentor] = applyMentoringEligibility(
      [mockMentor()],
      mockEligibility([2], [1])
    );

    expectEligibility(mentor, false, ACTIVE_REASON);

    for (const course of mentor.specializations) {
      expectEligibility(course, false, ACTIVE_REASON);
    }
  });

  await test("Active course blocked across different mentors", () => {
    const [mentor] = applyMentoringEligibility(
      [mockMentor()],
      mockEligibility([6], [1])
    );

    expectEligibility(mentor, true);

    expectEligibility(
      findCourse(mentor, 1),
      false,
      COURSE_REASON
    );

    expectEligibility(findCourse(mentor, 2), true);
  });

  await test("All blocked courses disable mentor request", () => {
    const [mentor] = applyMentoringEligibility(
      [mockMentor()],
      mockEligibility([], [1, 2])
    );

    expectEligibility(
      mentor,
      false,
      "No available courses for mentoring"
    );

    for (const course of mentor.specializations) {
      expectEligibility(course, false, COURSE_REASON);
    }
  });

  await test("Mentor without specialization cannot receive request", () => {
    const [mentor] = applyMentoringEligibility(
      [
        {
          ...mockMentor(),
          specializations: [],
        },
      ],
      mockEligibility()
    );

    expectEligibility(
      mentor,
      false,
      "Mentor has no specialization"
    );
  });

  await test("Eligibility helper preserves original data", () => {
    const original = mockMentor();
    const snapshot = structuredClone(original);

    applyMentoringEligibility(
      [original],
      mockEligibility([2], [1])
    );

    assert.deepEqual(original, snapshot);
  });

  await test("Mentor capacity and pending requests remain unchanged", async () => {
    const mentorAfter = await getDashboard(tokens.MENTOR);
    const mentor2After = await getDashboard(tokens.MENTOR2);

    assert.deepEqual(
      snapshotDashboard(mentorAfter),
      snapshotDashboard(mentorBefore)
    );

    assert.deepEqual(
      snapshotDashboard(mentor2After),
      snapshotDashboard(mentor2Before)
    );
  });

  console.log("=".repeat(70));
  console.log(`TOTAL  : ${passed + failed}`);
  console.log(`PASSED : ${passed}`);
  console.log(`FAILED : ${failed}`);
  console.log("=".repeat(70));

  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch(error => {
  console.error("FAIL |", error.message);
  process.exitCode = 1;
});