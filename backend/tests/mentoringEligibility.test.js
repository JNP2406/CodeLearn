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
    token,
  );

  assert.equal(
    response.status,
    200,
    JSON.stringify(response.data),
  );

  assert.ok(Array.isArray(response.data.mentors));

  return response.data.mentors;
}

async function getDashboard(token) {
  const response = await get(
    "/mentorings/mentor/dashboard",
    token,
  );

  assert.equal(response.status, 200);

  return response.data;
}

function findMentor(mentors, id) {
  const mentor = mentors.find(
    (item) => Number(item.id) === id,
  );

  assert.ok(mentor, `Mentor ${id} not found`);

  return mentor;
}

function findCourse(mentor, id) {
  const course = mentor.specializations.find(
    (item) => Number(item.course_id) === id,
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
  pendingMentors = [],
) {
  return {
    activeMentorIds: new Set(activeMentors),
    activeCourseIds: new Set(activeCourses),
    pendingMentorIds: new Set(pendingMentors),
  };
}

async function run() {
  console.log("\nCODELEARN MENTORING ELIGIBILITY TEST");
  console.log("=".repeat(70));

  const mentorBefore = await getDashboard(tokens.MENTOR);
  const mentor2Before = await getDashboard(tokens.MENTOR2);

  assert.equal(mentorBefore.active_count, 3);
  assert.equal(mentorBefore.max_active, 3);
  assert.equal(mentor2Before.active_count, 0);

  assert.ok(
    mentor2Before.pending_requests.some(
      (item) =>
        Number(item.request_id) === 9 &&
        Number(item.student_id) === 5 &&
        Number(item.course_id) === 1,
    ),
    "Pending request ID 9 is required",
  );

  const results = {
    JNP: await getMentors(tokens.JNP),
    DEMO: await getMentors(tokens.DEMO),
    STUDENT2: await getMentors(tokens.STUDENT2),
    STUDENT3: await getMentors(tokens.STUDENT3),
  };

  await test(
    "Full mentor hidden for every student",
    () => {
      for (const mentors of Object.values(results)) {
        assert.ok(
          !mentors.some(
            (item) => Number(item.id) === 2,
          ),
        );
      }
    },
  );

  await test(
    "Available mentor visible for every student",
    () => {
      for (const mentors of Object.values(results)) {
        const mentor = findMentor(mentors, 6);

        assert.equal(mentor.active_mentees, 0);
      }
    },
  );

  await test(
    "JNP can request Mentor Test 2",
    () => {
      expectEligibility(
        findMentor(results.JNP, 6),
        true,
      );
    },
  );

  await test(
    "JNP can request Python",
    () => {
      expectEligibility(
        findCourse(findMentor(results.JNP, 6), 1),
        true,
      );
    },
  );

  await test(
    "JNP cannot request existing active C course",
    () => {
      expectEligibility(
        findCourse(findMentor(results.JNP, 6), 2),
        false,
        COURSE_REASON,
      );
    },
  );

  await test(
    "Student Demo can request Python",
    () => {
      expectEligibility(
        findCourse(findMentor(results.DEMO, 6), 1),
        true,
      );
    },
  );

  await test(
    "Student Demo cannot request existing active C course",
    () => {
      expectEligibility(
        findCourse(findMentor(results.DEMO, 6), 2),
        false,
        COURSE_REASON,
      );
    },
  );

  await test(
    "Completed mentoring does not block mentor eligibility",
    () => {
      expectEligibility(
        findMentor(results.STUDENT2, 6),
        true,
      );
    },
  );

  await test(
    "Completed mentoring does not block course eligibility",
    () => {
      const mentor = findMentor(
        results.STUDENT2,
        6,
      );

      expectEligibility(
        findCourse(mentor, 1),
        true,
      );

      expectEligibility(
        findCourse(mentor, 2),
        true,
      );
    },
  );

  await test(
    "Pending request blocks Student Test 3",
    () => {
      expectEligibility(
        findMentor(results.STUDENT3, 6),
        false,
        PENDING_REASON,
      );
    },
  );

  await test(
    "Pending request blocks all courses for the same mentor",
    () => {
      const mentor = findMentor(
        results.STUDENT3,
        6,
      );

      for (const course of mentor.specializations) {
        expectEligibility(
          course,
          false,
          PENDING_REASON,
        );
      }
    },
  );

  await test(
    "Eligibility response preserves existing API fields",
    () => {
      for (const mentors of Object.values(results)) {
        for (const mentor of mentors) {
          assert.ok("id" in mentor);
          assert.ok("name" in mentor);
          assert.ok("campus" in mentor);
          assert.ok("profile_image" in mentor);
          assert.ok("cover_image" in mentor);
          assert.ok("active_mentees" in mentor);
          assert.ok(Array.isArray(mentor.specializations));

          assert.equal(
            typeof mentor.can_request,
            "boolean",
          );

          for (const course of mentor.specializations) {
            assert.ok("course_id" in course);
            assert.ok("course_name" in course);

            assert.equal(
              typeof course.can_request,
              "boolean",
            );
          }
        }
      }
    },
  );

  await test(
    "Mentor cannot access student eligibility API",
    async () => {
      const response = await get(
        "/mentorings/student/mentors",
        tokens.MENTOR,
      );

      assert.equal(response.status, 403);
    },
  );

  await test(
    "Active relationship blocks mentor and every course",
    () => {
      const [mentor] = applyMentoringEligibility(
        [mockMentor()],
        mockEligibility([2], [1]),
      );

      expectEligibility(
        mentor,
        false,
        ACTIVE_REASON,
      );

      for (const course of mentor.specializations) {
        expectEligibility(
          course,
          false,
          ACTIVE_REASON,
        );
      }
    },
  );

  await test(
    "All courses blocked disables mentor request",
    () => {
      const [mentor] = applyMentoringEligibility(
        [mockMentor()],
        mockEligibility([], [1, 2]),
      );

      expectEligibility(
        mentor,
        false,
        "No available courses for mentoring",
      );

      for (const course of mentor.specializations) {
        expectEligibility(
          course,
          false,
          COURSE_REASON,
        );
      }
    },
  );

  await test(
    "Mentor without specialization cannot receive request",
    () => {
      const [mentor] = applyMentoringEligibility(
        [
          {
            ...mockMentor(),
            specializations: [],
          },
        ],
        mockEligibility(),
      );

      expectEligibility(
        mentor,
        false,
        "Mentor has no specialization",
      );
    },
  );

  await test(
    "Eligibility helper preserves original mentor data",
    () => {
      const original = mockMentor();
      const snapshot = structuredClone(original);

      applyMentoringEligibility(
        [original],
        mockEligibility([2], [1]),
      );

      assert.deepEqual(original, snapshot);
    },
  );

  await test(
    "Mentor capacity and pending requests remain unchanged",
    async () => {
      const mentorAfter = await getDashboard(
        tokens.MENTOR,
      );

      const mentor2After = await getDashboard(
        tokens.MENTOR2,
      );

      for (const [before, after] of [
        [mentorBefore, mentorAfter],
        [mentor2Before, mentor2After],
      ]) {
        assert.equal(
          after.active_count,
          before.active_count,
        );

        assert.deepEqual(
          after.active_mentorings
            .map((item) => Number(item.mentoring_id))
            .sort((a, b) => a - b),
          before.active_mentorings
            .map((item) => Number(item.mentoring_id))
            .sort((a, b) => a - b),
        );

        assert.deepEqual(
          after.pending_requests
            .map((item) => Number(item.request_id))
            .sort((a, b) => a - b),
          before.pending_requests
            .map((item) => Number(item.request_id))
            .sort((a, b) => a - b),
        );
      }
    },
  );

  console.log("=".repeat(70));
  console.log(`TOTAL  : ${passed + failed}`);
  console.log(`PASSED : ${passed}`);
  console.log(`FAILED : ${failed}`);
  console.log("=".repeat(70));

  if (failed > 0) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error("FAIL |", error.message);
  process.exitCode = 1;
});