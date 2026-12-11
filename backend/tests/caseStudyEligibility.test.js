const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const {
  getOrCreateCaseStudyReview
} = require("../utils/caseStudyReview");

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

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
        course_id INT NOT NULL,
        student_id INT NOT NULL DEFAULT 5,
        from_session INT NOT NULL DEFAULT 1,
        to_session INT NULL DEFAULT 3,
        include_final_project TINYINT NOT NULL,
        status VARCHAR(20) NOT NULL,
        deadline_at DATETIME NOT NULL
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
        id INT PRIMARY KEY AUTO_INCREMENT,
        mentoring_id INT NOT NULL UNIQUE,
        case_study_id INT NOT NULL,
        status VARCHAR(30) NOT NULL,
        reviewed_at DATETIME NULL
      ) ENGINE=InnoDB
    `);

    await query(`
      INSERT INTO case_studies (id, course_id)
      VALUES (1, 1), (2, 2)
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
        status VARCHAR(20) NOT NULL,
        PRIMARY KEY (student_id, session_id)
      ) ENGINE=InnoDB
    `);

    await query(`
      INSERT INTO sessions VALUES
        (101, 1, 1),
        (102, 1, 2),
        (103, 1, 3),
        (201, 2, 2)
    `);

    await query(`
      INSERT INTO session_progress VALUES
        (5, 101, 'passed'),
        (5, 102, 'passed'),
        (5, 103, 'passed'),
        (6, 103, 'passed'),
        (7, 101, 'passed'),
        (7, 103, 'passed'),
        (8, 101, 'passed'),
        (8, 103, 'passed'),
        (8, 201, 'passed'),
        (9, 102, 'passed'),
        (9, 103, 'passed')
    `);

    console.log("[SETUP] Isolated temporary tables created");

    // Keep the utility on the isolated connection.
    const isolatedDb = {
      async getConnection() {
        return {
          query: connection.query.bind(connection),
          beginTransaction:
            connection.beginTransaction.bind(connection),
          commit: connection.commit.bind(connection),
          rollback: connection.rollback.bind(connection),
          destroy: connection.destroy.bind(connection),
          release() {}
        };
      }
    };

    async function addMentoring(
      id,
      status = "active",
      finalProject = true,
      expired = false
    ) {
      await query(`
        INSERT INTO mentorings (
          id,
          course_id,
          include_final_project,
          status,
          deadline_at
        )
        VALUES (
          ?, 1, ?, ?,
          DATE_ADD(NOW(), INTERVAL ? DAY)
        )
      `, [
        id,
        finalProject ? 1 : 0,
        status,
        expired ? -1 : 7
      ]);
    }

    async function reviews(mentoringId) {
      return query(`
        SELECT *
        FROM case_study_reviews
        WHERE mentoring_id = ?
      `, [mentoringId]);
    }

    async function verifyBlocked(id, caseStudyId, message) {
      const result = await getOrCreateCaseStudyReview(
        isolatedDb,
        id,
        caseStudyId
      );

      assert.equal(result, null);
      assert.equal((await reviews(id)).length, 0);

      pass(message);
    }

    // TEST 1: Eligible mentoring.
    await addMentoring(1);

    const created = await getOrCreateCaseStudyReview(
      isolatedDb, 1, 1
    );

    assert.ok(created);
    assert.equal(created.status, "under_review");
    assert.equal(Number(created.mentoring_id), 1);
    assert.equal(Number(created.case_study_id), 1);
    assert.equal(created.reviewed_at, null);
    assert.equal((await reviews(1)).length, 1);

    pass("Eligible mentoring creates review");

    // TEST 2: Repeated access.
    const repeated = await getOrCreateCaseStudyReview(
      isolatedDb, 1, 1
    );

    assert.deepEqual(repeated, created);
    assert.equal((await reviews(1)).length, 1);

    pass("Repeated access reuses existing review");

    // TEST 3: No final project.
    await addMentoring(2, "active", false);

    await verifyBlocked(
      2, 1,
      "Mentoring without final project rejected"
    );

    // TEST 4: Expired mentoring.
    await addMentoring(3, "expired");

    await verifyBlocked(
      3, 1,
      "Expired mentoring cannot create review"
    );

    // TEST 5: Completed mentoring.
    await addMentoring(4, "completed");

    await verifyBlocked(
      4, 1,
      "Completed mentoring cannot create review"
    );

    // TEST 6: Active status but expired deadline.
    await addMentoring(5, "active", true, true);

    await verifyBlocked(
      5, 1,
      "Expired deadline prevents review creation"
    );

    // TEST 7: Missing mentoring.
    await verifyBlocked(
      999, 1,
      "Nonexistent mentoring rejected"
    );

    // TEST 8: Case study belongs to another course.
    await addMentoring(6);

    await verifyBlocked(
      6, 2,
      "Cross-course case study rejected"
    );

    // TEST 9: Missing case study.
    await addMentoring(7);

    await verifyBlocked(
      7, 999,
      "Nonexistent case study rejected"
    );

    // TEST 10 and 11: Preserve finalized review history.
    for (const [id, status] of [
      [8, "approved"],
      [9, "not_approved"]
    ]) {
      await addMentoring(id, "completed");

      await query(`
        INSERT INTO case_study_reviews (
          mentoring_id,
          case_study_id,
          status,
          reviewed_at
        )
        VALUES (?, 1, ?, NOW())
      `, [id, status]);

      const before = await reviews(id);

      const result = await getOrCreateCaseStudyReview(
        isolatedDb, id, 1
      );

      assert.deepEqual(result, before[0]);
      assert.deepEqual(await reviews(id), before);

      pass(`Historical ${status} review preserved`);
    }

    await addMentoring(10);

    await query(
      "UPDATE mentorings SET student_id = 10 WHERE id = 10"
    );

    await verifyBlocked(
      10, 1,
      "No passed sessions blocks review creation"
    );

    await addMentoring(11);

    await query(
      "UPDATE mentorings SET student_id = 6 WHERE id = 11"
    );

    await verifyBlocked(
      11, 1,
      "Only last session passed blocks review creation"
    );

    await addMentoring(12);

    await query(
      "UPDATE mentorings SET student_id = 7 WHERE id = 12"
    );

    await verifyBlocked(
      12, 1,
      "Missing middle session blocks review creation"
    );

    await addMentoring(13);

    await query(
      "UPDATE mentorings SET student_id = 8 WHERE id = 13"
    );

    await verifyBlocked(
      13, 1,
      "Foreign student and course progress ignored"
    );

    await addMentoring(14);

    await query(`
      UPDATE mentorings
      SET student_id = 9, from_session = 2
      WHERE id = 14
    `);

    const subrange = await getOrCreateCaseStudyReview(
      isolatedDb, 14, 1
    );

    assert.ok(subrange);
    assert.equal(subrange.status, "under_review");
    assert.equal((await reviews(14)).length, 1);

    pass("Completed mentoring subrange creates review");

    await addMentoring(15);

    await query(`
      UPDATE mentorings
      SET from_session = 3, to_session = 1
      WHERE id = 15
    `);

    await verifyBlocked(
      15, 1,
      "Invalid session range blocks review creation"
    );

    const total = await query(`
      SELECT COUNT(*) AS total
      FROM case_study_reviews
    `);

    assert.equal(Number(total[0].total), 4);

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/17 TESTS PASSED`);
    console.log("==============================");

  } finally {
    if (connection) {
      connection.destroy();
    }

    await db.end();

    console.log("[CLEANUP] Temporary tables removed");
  }
}

runTests().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});