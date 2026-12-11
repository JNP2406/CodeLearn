const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

let passed = 0;

async function runTests() {
  let connection;

  try {
    connection = await db.getConnection();

    async function query(sql, params = []) {
      const [result] = await connection.query(sql, params);
      return result;
    }

    // Isolated testing tables.
    await query(`
      CREATE TEMPORARY TABLE mentorings (
        id INT PRIMARY KEY,
        student_id INT NOT NULL,
        mentor_id INT NOT NULL,
        course_id INT NOT NULL,
        from_session INT NOT NULL,
        to_session INT NULL,
        include_final_project TINYINT NOT NULL,
        status VARCHAR(20),
        deadline_at DATETIME NOT NULL,
        ended_at DATETIME NULL
      ) ENGINE=InnoDB
    `);

    await query(`
      CREATE TEMPORARY TABLE case_studies (
        id INT PRIMARY KEY,
        course_id INT NOT NULL UNIQUE
      ) ENGINE=InnoDB
    `);

    await query(`
      CREATE TEMPORARY TABLE case_study_reviews (
        id INT PRIMARY KEY,
        mentoring_id INT NOT NULL UNIQUE,
        case_study_id INT NOT NULL,
        status VARCHAR(30) NULL,
        reviewed_at DATETIME NULL
      ) ENGINE=InnoDB
    `);

    await query(`
      CREATE TEMPORARY TABLE sessions (
        id INT PRIMARY KEY,
        course_id INT NOT NULL,
        session_number INT NOT NULL
      ) ENGINE=InnoDB
    `);

    await query(`
      CREATE TEMPORARY TABLE session_progress (
        student_id INT NOT NULL,
        session_id INT NOT NULL,
        status VARCHAR(20),
        PRIMARY KEY (student_id, session_id)
      ) ENGINE=InnoDB
    `);

    // Clone notification structure without foreign keys.
    const definitions = await query(
      "SHOW CREATE TABLE notifications"
    );

    const notificationDDL = definitions[0]["Create Table"]
      .replace(
        /^CREATE TABLE\s+/i,
        "CREATE TEMPORARY TABLE "
      )
      .split("\n")
      .filter(line => !/\bFOREIGN KEY\b/i.test(line))
      .join("\n")
      .replace(/,\s*\n\)/g, "\n)");

    assert.match(
      notificationDDL,
      /^CREATE TEMPORARY TABLE\s+/i
    );

    await query(notificationDDL);

    await query(`
      INSERT INTO case_studies VALUES (1, 1), (2, 2)
    `);

    await query(`
      INSERT INTO sessions VALUES
        (101, 1, 1),
        (102, 1, 2),
        (103, 1, 3)
    `);

    console.log("[SETUP] Isolated temporary tables created");

    let injection = null;
    let injectionExecuted = false;

    // Inject controlled deadline expiration only in test transactions.
    const isolatedConnection = {
      async query(sql, params = []) {
        const isReviewUpdate =
          /^\s*UPDATE case_study_reviews csr\b/i.test(sql);

        if (isReviewUpdate && injection === "before_update") {
          await query(`
            UPDATE mentorings
            SET deadline_at = DATE_SUB(NOW(), INTERVAL 1 SECOND)
            WHERE id = 1
          `);

          injectionExecuted = true;
        }

        const result = await connection.query(sql, params);

        if (
          isReviewUpdate &&
          injection === "after_update" &&
          result[0].affectedRows === 1
        ) {
          await query(`
            UPDATE mentorings
            SET deadline_at = DATE_SUB(NOW(), INTERVAL 1 SECOND)
            WHERE id = 1
          `);

          injectionExecuted = true;
        }

        return result;
      },

      beginTransaction:
        connection.beginTransaction.bind(connection),

      commit: connection.commit.bind(connection),

      rollback: connection.rollback.bind(connection),

      destroy: connection.destroy.bind(connection),

      release() {}
    };

    const isolatedDb = {
      async getConnection() {
        return isolatedConnection;
      }
    };

    // Load the actual route with an isolated database connection.
    const routeFile = path.resolve("routes/caseStudies.js");
    const routeRequire = createRequire(routeFile);

    const routeModule = { exports: {} };

    const loadRoute = new Function(
      "require",
      "module",
      "exports",
      fs.readFileSync(routeFile, "utf8")
    );

    loadRoute(
      name => name === "../db"
        ? isolatedDb
        : routeRequire(name),
      routeModule,
      routeModule.exports
    );

    const router = routeModule.exports;

    const patchRoute = router.stack.find(layer =>
      layer.route?.path === "/reviews/:reviewId" &&
      layer.route.methods.patch
    );

    assert.ok(patchRoute);

    const handler = patchRoute.route.stack.at(-1).handle;

    assert.equal(typeof handler, "function");

    async function seed(config = {}) {
      for (const table of [
        "notifications",
        "case_study_reviews",
        "session_progress",
        "mentorings"
      ]) {
        await query(`DELETE FROM ${table}`);
      }

      const {
        mentoringStatus = "active",
        reviewStatus = "under_review",
        expired = false,
        finalProject = true,
        completedSessions = [101, 102, 103],
        caseStudyId = 1
      } = config;

      await query(`
        INSERT INTO mentorings VALUES (
          1, 5, 2, 1, 1, 3, ?, ?,
          DATE_ADD(NOW(), INTERVAL ? DAY),
          NULL
        )
      `, [
        finalProject ? 1 : 0,
        mentoringStatus,
        expired ? -1 : 7
      ]);

      await query(`
        INSERT INTO case_study_reviews
        VALUES (1, 1, ?, ?, NULL)
      `, [caseStudyId, reviewStatus]);

      for (const sessionId of completedSessions) {
        await query(`
          INSERT INTO session_progress
          VALUES (5, ?, 'passed')
        `, [sessionId]);
      }
    }

    async function snapshot() {
      return {
        mentorings: await query(`
          SELECT * FROM mentorings ORDER BY id
        `),

        reviews: await query(`
          SELECT * FROM case_study_reviews ORDER BY id
        `),

        notifications: await query(`
          SELECT * FROM notifications ORDER BY id
        `)
      };
    }

    async function invoke(reviewId, body) {
      const req = {
        user: {
          id: 2,
          role: "mentor"
        },
        params: {
          reviewId: String(reviewId)
        },
        body
      };

      const res = {
        statusCode: 200,
        data: null,

        status(code) {
          this.statusCode = code;
          return this;
        },

        json(data) {
          this.data = data;
          return this;
        }
      };

      await handler(req, res);

      return res;
    }

    function pass(message) {
      passed++;
      console.log(`[PASS] ${message}`);
    }

    async function blocked(name, config, expected, message) {
      await seed(config);

      injection = config.injection || null;
      injectionExecuted = false;

      const before = await snapshot();

      const result = await invoke(1, {
        status: "approved"
      });

      assert.equal(
        result.statusCode,
        expected,
        JSON.stringify(result.data)
      );

      assert.equal(result.data.message, message);

      if (injection) {
        assert.equal(injectionExecuted, true);
      }

      assert.deepEqual(await snapshot(), before);

      injection = null;

      pass(name);
    }

    // TEST 1: Invalid review IDs.
    await seed();

    const initial = await snapshot();

    for (const id of [
      "0", "-1", "abc", "1.0", "1e0", "2147483648"
    ]) {
      const result = await invoke(id, {
        status: "approved"
      });

      assert.equal(result.statusCode, 400);
      assert.equal(result.data.message, "Invalid review ID");
    }

    assert.deepEqual(await snapshot(), initial);

    pass("Invalid review IDs rejected");

    // TEST 2: Invalid review status.
    for (const body of [
      {},
      { status: null },
      { status: "under_review" },
      { status: "invalid" }
    ]) {
      const result = await invoke(1, body);

      assert.equal(result.statusCode, 400);
    }

    assert.deepEqual(await snapshot(), initial);

    pass("Invalid review status rejected");

    // TEST 3-13: Review eligibility and rollback.
    await blocked(
      "Approved review cannot be finalized again",
      { reviewStatus: "approved" },
      400,
      "This review has already been finalized"
    );

    await blocked(
      "Not approved review cannot be finalized again",
      { reviewStatus: "not_approved" },
      400,
      "This review has already been finalized"
    );

    await blocked(
      "Null initial review status rejected",
      { reviewStatus: null },
      409,
      "Review is not under review"
    );

    await blocked(
      "Completed mentoring review rejected",
      { mentoringStatus: "completed" },
      409,
      "This mentoring is no longer active"
    );

    await blocked(
      "Expired mentoring review rejected",
      { mentoringStatus: "expired" },
      409,
      "This mentoring is no longer active"
    );

    await blocked(
      "Expired deadline review rejected",
      { expired: true },
      409,
      "This mentoring is no longer active"
    );

    await blocked(
      "Mentoring without final project rejected",
      { finalProject: false },
      400,
      "This mentoring does not include a final project"
    );

    await blocked(
      "Incomplete sessions prevent review finalization",
      { completedSessions: [101, 103] },
      403,
      "All required sessions must be passed first"
    );

    await blocked(
      "Cross-course review finalization rejected",
      { caseStudyId: 2 },
      409,
      "Review is no longer eligible for finalization"
    );

    await blocked(
      "Deadline expiration before update rolls back",
      { injection: "before_update" },
      409,
      "Review is no longer eligible for finalization"
    );

    await blocked(
      "Deadline expiration after update rolls back all changes",
      { injection: "after_update" },
      409,
      "Mentoring could not be completed or its deadline has passed"
    );

    // TEST 14-15: Valid review decisions.
    for (const status of ["approved", "not_approved"]) {
      await seed();

      const result = await invoke(1, { status });

      assert.equal(
        result.statusCode,
        200,
        JSON.stringify(result.data)
      );

      assert.equal(result.data.status, status);

      const state = await snapshot();

      assert.equal(state.reviews[0].status, status);
      assert.ok(state.reviews[0].reviewed_at);

      assert.equal(
        state.mentorings[0].status,
        "completed"
      );

      assert.ok(state.mentorings[0].ended_at);

      assert.equal(state.notifications.length, 3);

      const eventTypes = state.notifications
        .map(row => `${row.user_id}:${row.type}`)
        .sort();

      assert.deepEqual(
        eventTypes,
        [
          "2:mentoring_ended",
          `5:case_${status}`,
          "5:mentoring_ended"
        ].sort()
      );

      pass(`Valid ${status} decision completes mentoring`);
    }

    assert.equal(passed, 15);

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/15 TESTS PASSED`);
    console.log("==============================");

  } finally {
    if (connection) connection.destroy();

    await db.end();

    console.log("[CLEANUP] Temporary tables removed");
  }
}

runTests().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});