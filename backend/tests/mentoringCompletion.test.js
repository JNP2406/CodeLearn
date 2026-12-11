const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const {
  transitionMentoring
} = require("../utils/mentoringLifecycle");

const studentId = 5;
const mentorId = 2;
const courseId = 2;
const mentoringId = 1;

let passed = 0;

async function runTests() {
  let connection;

  try {
    connection = await db.getConnection();

    async function query(sql, params = []) {
      const [result] = await connection.query(sql, params);
      return result;
    }

    // Verify existing reference data.
    const users = await query(`
      SELECT id, role
      FROM users
      WHERE id IN (1, 2, 5)
      ORDER BY id
    `);

    assert.equal(users.length, 3);
    assert.equal(users[0].role, "student");
    assert.equal(users[1].role, "mentor");
    assert.equal(users[2].role, "student");

    const sessions = await query(`
      SELECT id, course_id, session_number
      FROM sessions
      WHERE course_id = ?
      ORDER BY session_number
    `, [courseId]);

    assert.deepEqual(
      sessions.map(s => Number(s.session_number)),
      [1, 2, 3, 4, 5]
    );

    const sessionMap = new Map(
      sessions.map(s => [
        Number(s.session_number),
        Number(s.id)
      ])
    );

    const foreignSession = await query(`
      SELECT id
      FROM sessions
      WHERE course_id <> ?
        AND session_number = 2
      LIMIT 1
    `, [courseId]);

    assert.equal(foreignSession.length, 1);

    // Isolated tables exist only on this connection.
    await query(`
      CREATE TEMPORARY TABLE mentorings (
        id INT PRIMARY KEY,
        student_id INT NOT NULL,
        mentor_id INT NOT NULL,
        course_id INT NOT NULL,
        from_session INT NOT NULL,
        to_session INT NULL,
        include_final_project TINYINT NOT NULL,
        status VARCHAR(20) NOT NULL,
        deadline_at DATETIME NOT NULL,
        ended_at DATETIME NULL
      ) ENGINE=InnoDB
    `);

    async function createTemporaryClone(table) {
      assert.ok(
        ["session_progress", "notifications"].includes(table)
      );

      const definitions = await query(
        "SHOW CREATE TABLE " + table
      );

      assert.equal(definitions.length, 1);

      const definition = definitions[0]["Create Table"];

      assert.ok(definition);

      let ddl = definition
        .replace(
          /^CREATE TABLE\s+/i,
          "CREATE TEMPORARY TABLE "
        )
        .split("\n")
        .filter(line =>
          !/\bFOREIGN KEY\b/i.test(line)
        )
        .join("\n")
        .replace(/,\s*\n\)/g, "\n)");

      assert.match(
        ddl,
        /^CREATE TEMPORARY TABLE\s+/i
      );

      assert.ok(
        !/\bFOREIGN KEY\b/i.test(ddl)
      );

      await query(ddl);

      console.log(
        "[SETUP] Temporary clone created: " + table
      );
    }

    await createTemporaryClone("session_progress");
    await createTemporaryClone("notifications");

    await query(`
      CREATE TEMPORARY TABLE case_study_reviews (
        id INT PRIMARY KEY,
        mentoring_id INT NOT NULL,
        status VARCHAR(30) NOT NULL
      ) ENGINE=InnoDB
    `);

    console.log("[SETUP] Isolated temporary tables created");

    async function addPassed(userId, sessionId) {
      await query(`
        INSERT INTO session_progress (
          student_id,
          session_id,
          started_at,
          deadline_at,
          completed_at,
          status,
          quiz_score
        )
        VALUES (
          ?, ?,
          NOW(),
          DATE_ADD(NOW(), INTERVAL 7 DAY),
          NOW(),
          'passed',
          100
        )
      `, [userId, sessionId]);
    }

    async function test(name, config) {
      await connection.beginTransaction();

      try {
        const {
          from = 1,
          to = 3,
          completed = [],
          extraProgress = [],
          expired = false,
          finalProject = false,
          reviewStatus = null,
          expected = null
        } = config;

        await query(`
          INSERT INTO mentorings (
            id,
            student_id,
            mentor_id,
            course_id,
            from_session,
            to_session,
            include_final_project,
            status,
            deadline_at,
            ended_at
          )
          VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            'active',
            DATE_ADD(NOW(), INTERVAL ? DAY),
            NULL
          )
        `, [
          mentoringId,
          studentId,
          mentorId,
          courseId,
          from,
          to,
          finalProject ? 1 : 0,
          expired ? -1 : 7
        ]);

        for (const number of completed) {
          const sessionId = sessionMap.get(number);

          assert.ok(sessionId);

          await addPassed(studentId, sessionId);
        }

        for (const item of extraProgress) {
          await addPassed(
            item.studentId,
            item.sessionId
          );
        }

        if (reviewStatus) {
          await query(`
            INSERT INTO case_study_reviews (
              id,
              mentoring_id,
              status
            )
            VALUES (1, ?, ?)
          `, [mentoringId, reviewStatus]);
        }

        const result = await transitionMentoring(
          connection,
          mentoringId
        );

        assert.equal(result, expected);

        const mentoring = await query(`
          SELECT status, ended_at
          FROM mentorings
          WHERE id = ?
        `, [mentoringId]);

        assert.equal(mentoring.length, 1);

        const notices = await query(`
          SELECT user_id, event_key, type
          FROM notifications
          ORDER BY user_id
        `);

        if (expected === null) {
          assert.equal(mentoring[0].status, "active");
          assert.equal(mentoring[0].ended_at, null);
          assert.equal(notices.length, 0);
        } else {
          assert.equal(mentoring[0].status, expected);
          assert.ok(mentoring[0].ended_at);

          assert.equal(notices.length, 2);

          assert.deepEqual(
            notices.map(n => Number(n.user_id)),
            [mentorId, studentId]
          );

          for (const notice of notices) {
            assert.equal(
              notice.event_key,
              `mentoring_ended:${mentoringId}`
            );

            assert.equal(
              notice.type,
              "mentoring_ended"
            );
          }

          // Repeated transition must not duplicate notifications.
          const repeated = await transitionMentoring(
            connection,
            mentoringId
          );

          assert.equal(repeated, null);

          const duplicateCheck = await query(`
            SELECT COUNT(*) AS total
            FROM notifications
          `);

          assert.equal(
            Number(duplicateCheck[0].total),
            2
          );
        }

        passed++;

        console.log(`[PASS] ${name}`);

      } finally {
        // Restore empty temporary fixtures for the next test.
        await connection.rollback();
      }
    }

    await test("No passed sessions remain active", {});

    await test("Only last session passed remains active", {
      completed: [3]
    });

    await test("Missing middle session blocks completion", {
      completed: [1, 3]
    });

    await test("Entire session range completes mentoring", {
      completed: [1, 2, 3],
      expected: "completed"
    });

    await test("Subrange completion works correctly", {
      from: 3,
      to: 5,
      completed: [3, 4, 5],
      expected: "completed"
    });

    await test("Foreign student and course progress ignored", {
      completed: [1, 3, 4, 5],
      extraProgress: [
        {
          studentId: 1,
          sessionId: sessionMap.get(2)
        },
        {
          studentId,
          sessionId: Number(foreignSession[0].id)
        }
      ]
    });

    await test("Single session with null to_session completes", {
      from: 2,
      to: null,
      completed: [2],
      expected: "completed"
    });

    await test("Invalid session range cannot complete", {
      from: 3,
      to: 1,
      completed: [1, 2, 3]
    });

    await test("Missing required session prevents completion", {
      from: 1,
      to: 6,
      completed: [1, 2, 3, 4, 5]
    });

    await test("Expired deadline takes precedence", {
      completed: [1, 2, 3],
      expired: true,
      expected: "expired"
    });

    await test("Final project without review remains active", {
      from: 1,
      to: 5,
      completed: [1, 2, 3, 4, 5],
      finalProject: true
    });

    await test("Approved final project remains compatible", {
      from: 1,
      to: 5,
      completed: [1, 2, 3, 4, 5],
      finalProject: true,
      reviewStatus: "approved",
      expected: "completed"
    });

    await test("Not approved final project remains compatible", {
      from: 1,
      to: 5,
      completed: [1, 2, 3, 4, 5],
      finalProject: true,
      reviewStatus: "not_approved",
      expected: "completed"
    });

    await test("Approved review without passed sessions remains active", {
      from: 1,
      to: 5,
      completed: [],
      finalProject: true,
      reviewStatus: "approved"
    });

    await test("Not approved review with missing sessions remains active", {
      from: 1,
      to: 5,
      completed: [1, 2, 4, 5],
      finalProject: true,
      reviewStatus: "not_approved"
    });

    await test("Finalized review cannot bypass invalid session range", {
      from: 5,
      to: 1,
      completed: [1, 2, 3, 4, 5],
      finalProject: true,
      reviewStatus: "approved"
    });

    await test("Finalized review cannot bypass missing required session", {
      from: 1,
      to: 6,
      completed: [1, 2, 3, 4, 5],
      finalProject: true,
      reviewStatus: "approved"
    });

    await test("Under review remains active after all sessions passed", {
      from: 1,
      to: 5,
      completed: [1, 2, 3, 4, 5],
      finalProject: true,
      reviewStatus: "under_review"
    });

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/18 TESTS PASSED`);
    console.log("==============================");

  } finally {
    // Destroying this connection removes its temporary tables.
    if (connection) connection.destroy();

    await db.end();

    console.log("[CLEANUP] Temporary tables removed");
  }
}

runTests().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});