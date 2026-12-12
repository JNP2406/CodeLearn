const assert = require("node:assert/strict");

const {
  validateMentoringSessionRange: validate,
} = require("../utils/mentoringSessionEligibility");

const partial = {
  total_sessions: 5,
  existing_sessions: [1, 2, 3, 4, 5],
  passed_sessions: [1, 2],
  available_sessions: [3, 4, 5],
  all_sessions_passed: false,
  final_project_approved: false,
  can_request_final_project_only: false,
};

const completed = {
  ...partial,
  passed_sessions: [1, 2, 3, 4, 5],
  available_sessions: [],
  all_sessions_passed: true,
  can_request_final_project_only: true,
};

const approved = {
  ...completed,
  final_project_approved: true,
  can_request_final_project_only: false,
};

let passed = 0;

function check(name, fn) {
  fn();
  passed++;
  console.log("[PASS] " + name);
}

check("Single passed session rejected", () => {
  assert.ok(validate(partial, 1, 1, 0).error);
});

check("Multiple passed sessions rejected", () => {
  assert.ok(validate(partial, 1, 2, 0).error);
});

check("Mixed passed and unfinished sessions rejected", () => {
  assert.ok(validate(partial, 2, 4, 0).error);
});

check("Unfinished single session accepted", () => {
  assert.equal(validate(partial, 3, 3, 0).error, null);
});

check("Unfinished session range accepted", () => {
  assert.equal(validate(partial, 3, 5, 0).error, null);
});

check("Unfinished sessions with final project accepted", () => {
  assert.equal(validate(partial, 3, 5, 1).error, null);
});

check("Invalid session range rejected", () => {
  assert.ok(validate(partial, 4, 3, 0).error);
  assert.ok(validate(partial, 0, 3, 0).error);
  assert.ok(validate(partial, 3, 6, 0).error);
  assert.ok(validate(partial, 3.5, 4, 0).error);
});

check("Missing session rejected", () => {
  assert.ok(validate({
    ...partial,
    existing_sessions: [1, 2, 3, 5],
  }, 3, 5, 0).error);
});

check("Completed course cannot request ordinary mentoring", () => {
  assert.ok(validate(completed, 5, 5, 0).error);
});

check("Eligible final-project-only request accepted", () => {
  assert.deepEqual(
    validate(completed, 5, 5, 1),
    {
      error: null,
      finalProjectOnly: true,
    }
  );
});

check("Final-project-only request requires final session reference", () => {
  assert.ok(validate(completed, 1, 5, 1).error);
});

check("Already approved final project cannot be requested again", () => {
  assert.ok(validate(approved, 5, 5, 1).error);
});

check("Unavailable final project rejected", () => {
  assert.ok(validate({
    ...completed,
    can_request_final_project_only: false,
  }, 5, 5, 1).error);
});

check("Pending request invalidated by newly passed session", () => {
  assert.equal(validate(partial, 3, 3, 0).error, null);

  assert.ok(validate({
    ...partial,
    passed_sessions: [1, 2, 3],
    available_sessions: [4, 5],
  }, 3, 3, 0).error);
});

check("Missing course rejected", () => {
  assert.ok(validate(null, 1, 1, 0).error);
});

assert.equal(passed, 15);

console.log("\n==============================");
console.log("RESULT: " + passed + "/15 TESTS PASSED");
console.log("==============================");
