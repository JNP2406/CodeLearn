const assert = require("node:assert/strict");
const path = require("node:path");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");
const { createNotificationOnce } = require("../utils/notificationService");

async function runTests() {
  let connection;
  let passed = 0;

  function pass(message) {
    passed++;
    console.log(`[PASS] ${message}`);
  }

  try {
    connection = await db.getConnection();

    await connection.query(`
      CREATE TEMPORARY TABLE notification_idempotency_test
      LIKE notifications
    `);

    const testConnection = {
      query(sql, params) {
        const pattern = /^\s*INSERT INTO notifications\b/i;

        assert.match(sql, pattern);

        return connection.query(
          sql.replace(
            pattern,
            "INSERT INTO notification_idempotency_test"
          ),
          params
        );
      },
    };

    async function create(userId, eventKey) {
      await createNotificationOnce(
        testConnection,
        userId,
        "mentoring_ended",
        "Mentoring ended",
        "The chat is now read-only.",
        eventKey
      );
    }

    async function countRows() {
      const [rows] = await connection.query(`
        SELECT COUNT(*) AS total
        FROM notification_idempotency_test
      `);

      return Number(rows[0].total);
    }

    await create(1, "mentoring_ended:1");

    assert.equal(await countRows(), 1);

    pass("New notification inserted");

    await create(1, "mentoring_ended:1");

    assert.equal(await countRows(), 1);

    pass("Duplicate event prevented");

    await connection.query(`
      UPDATE notification_idempotency_test
      SET is_read = 1
      WHERE user_id = 1
      AND event_key = 'mentoring_ended:1'
    `);

    await create(1, "mentoring_ended:1");

    const [readRows] = await connection.query(`
      SELECT is_read
      FROM notification_idempotency_test
      WHERE user_id = 1
      AND event_key = 'mentoring_ended:1'
    `);

    assert.equal(Number(readRows[0].is_read), 1);
    assert.equal(await countRows(), 1);

    pass("Existing read status preserved");

    await create(1, "mentoring_ended:3");

    assert.equal(await countRows(), 2);

    pass("Different events with identical content allowed");

    await create(2, "mentoring_ended:1");

    assert.equal(await countRows(), 3);

    pass("Same event allowed for different recipients");

    await connection.query(`
      INSERT INTO notification_idempotency_test
        (user_id, type, title, message, event_key)
      VALUES
        (1, 'legacy', 'Legacy', 'Legacy message', NULL),
        (1, 'legacy', 'Legacy', 'Legacy message', NULL)
    `);

    assert.equal(await countRows(), 5);

    pass("Legacy notifications with NULL keys preserved");

    for (const invalidKey of [
      null,
      "",
      " invalid ",
      "a".repeat(192),
    ]) {
      await assert.rejects(
        () => create(1, invalidKey),
        /Invalid notification event key/
      );
    }

    assert.equal(await countRows(), 5);

    pass("Invalid event keys rejected");

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/7 TESTS PASSED`);
    console.log("==============================");
  } catch (error) {
    console.error("[FAIL]", error.message);
    console.error(`RESULT: ${passed}/7 TESTS PASSED`);
    process.exitCode = 1;
  } finally {
    try {
      if (connection) {
        try {
          await connection.query(`
            DROP TEMPORARY TABLE IF EXISTS
            notification_idempotency_test
          `);
        } finally {
          connection.release();
        }
      }
    } finally {
      await db.end();
    }
  }
}

runTests();