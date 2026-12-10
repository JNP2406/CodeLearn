const assert = require("node:assert/strict");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");
const {
  transitionMentoring,
} = require("../utils/mentoringLifecycle");

const suffix = randomBytes(8).toString("hex");

const mentoringTable = `lifecycle_mentoring_test_${suffix}`;
const notificationTable = `lifecycle_notification_test_${suffix}`;

let mentoringTableCreated = false;
let notificationTableCreated = false;
let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

function createTestConnection(connection, injectFailure = false) {
  let notificationAttempts = 0;

  return {
    async query(sql, params) {
      if (/^\s*INSERT INTO notifications\b/i.test(sql)) {
        notificationAttempts++;

        if (injectFailure && notificationAttempts === 2) {
          throw new Error("Simulated notification failure");
        }
      }

      const testSql = sql
        .replace(/\bmentorings\b/g, mentoringTable)
        .replace(/\bnotifications\b/g, notificationTable);

      return connection.query(testSql, params);
    },
  };
}

async function runTransition(mentoringId, injectFailure = false) {
  const connection = await db.getConnection();

  let reusable = true;

  try {
    await connection.beginTransaction();

    const result = await transitionMentoring(
      createTestConnection(connection, injectFailure),
      mentoringId
    );

    await connection.commit();

    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      reusable = false;
      connection.destroy();
      console.error("Rollback failed:", rollbackError.message);
    }

    throw error;
  } finally {
    if (reusable) {
      connection.release();
    }
  }
}

async function getMentoring(mentoringId) {
  const [rows] = await db.query(
    `SELECT id, student_id, mentor_id, status, ended_at
     FROM ${mentoringTable}
     WHERE id = ?`,
    [mentoringId]
  );

  assert.equal(rows.length, 1);

  return rows[0];
}

async function getNotifications(mentoringId) {
  const [rows] = await db.query(
    `SELECT user_id, event_key
     FROM ${notificationTable}
     WHERE event_key = ?
     ORDER BY user_id`,
    [`mentoring_ended:${mentoringId}`]
  );

  return rows;
}

async function runTests() {
  try {
    await db.query(
      `CREATE TABLE ${mentoringTable} LIKE mentorings`
    );

    mentoringTableCreated = true;

    await db.query(
      `CREATE TABLE ${notificationTable} LIKE notifications`
    );

    notificationTableCreated = true;

    await db.query(`
      INSERT INTO ${mentoringTable}
      SELECT *
      FROM mentorings
      WHERE id IN (2, 5)
    `);

    const [fixtures] = await db.query(
      `SELECT COUNT(*) AS total FROM ${mentoringTable}`
    );

    assert.equal(Number(fixtures[0].total), 2);

    await db.query(`
      UPDATE ${mentoringTable}
      SET
        status = 'active',
        deadline_at = DATE_SUB(NOW(), INTERVAL 1 DAY),
        ended_at = NULL
      WHERE id IN (2, 5)
    `);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        runTransition(5)
      )
    );

    for (const result of results) {
      if (result.status === "rejected") {
        throw result.reason;
      }
    }

    const statuses = results.map(result => result.value);

    assert.equal(
      statuses.filter(status => status === "expired").length,
      1
    );

    assert.equal(
      statuses.filter(status => status === null).length,
      9
    );

    pass("Only one concurrent lifecycle transition succeeds");

    const expiredMentoring = await getMentoring(5);

    assert.equal(expiredMentoring.status, "expired");
    assert.ok(expiredMentoring.ended_at);

    pass("Mentoring expiration status is consistent");

    const notifications = await getNotifications(5);

    assert.equal(notifications.length, 2);

    assert.deepEqual(
      notifications.map(row => Number(row.user_id)),
      [
        Number(expiredMentoring.student_id),
        Number(expiredMentoring.mentor_id),
      ].sort((a, b) => a - b)
    );

    pass("Exactly one notification per recipient");

    await assert.rejects(
      () => runTransition(2, true),
      /Simulated notification failure/
    );

    const rolledBackMentoring = await getMentoring(2);

    assert.equal(rolledBackMentoring.status, "active");
    assert.equal(rolledBackMentoring.ended_at, null);
    assert.equal((await getNotifications(2)).length, 0);

    pass("Transaction rollback preserves original state");

    assert.equal(await runTransition(2), "expired");
    assert.equal((await getNotifications(2)).length, 2);

    pass("Failed transition can be retried successfully");

    assert.equal(await runTransition(2), null);
    assert.equal(await runTransition(5), null);

    assert.equal((await getNotifications(2)).length, 2);
    assert.equal((await getNotifications(5)).length, 2);

    pass("Repeated synchronization creates no duplicates");

  } catch (error) {
    console.error("[FAIL]", error.message);
    process.exitCode = 1;
  } finally {
    try {
      if (notificationTableCreated) {
        await db.query(`DROP TABLE ${notificationTable}`);
      }
    } catch (error) {
      console.error("[FAIL] Notification cleanup:", error.message);
      process.exitCode = 1;
    }

    try {
      if (mentoringTableCreated) {
        await db.query(`DROP TABLE ${mentoringTable}`);
      }
    } catch (error) {
      console.error("[FAIL] Mentoring cleanup:", error.message);
      process.exitCode = 1;
    }

    if (!process.exitCode) {
      console.log("[CLEANUP] Test tables removed");
    }

    await db.end();
  }

  console.log("\n==============================");
  console.log(`RESULT: ${passed}/6 TESTS PASSED`);
  console.log("==============================");
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});