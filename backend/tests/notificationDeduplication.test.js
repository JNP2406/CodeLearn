const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const {
  createNotificationOnce
} = require("../utils/notificationService");

const prefix = `test_notification:${randomUUID()}`;

const keyA = `${prefix}:a`;
const keyB = `${prefix}:b`;
const keyRollback = `${prefix}:rollback`;

const keys = [keyA, keyB, keyRollback];

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function query(sql, params = []) {
  const [result] = await db.query(sql, params);
  return result;
}

async function snapshot() {
  return query(
    "SELECT * FROM notifications ORDER BY id"
  );
}

async function findEvent(eventKey) {
  return query(`
    SELECT *
    FROM notifications
    WHERE event_key = ?
    ORDER BY user_id
  `, [eventKey]);
}

async function create(userId, eventKey, connection = db) {
  return createNotificationOnce(
    connection,
    userId,
    "mentoring_request",
    "Notification Test",
    "Temporary notification testing",
    eventKey
  );
}

async function run() {
  let before;

  try {
    before = await snapshot();

    // TEST 1: Verify unique database constraint.
    const indexes = await query(
      "SHOW INDEX FROM notifications"
    );

    const uniqueIndex = indexes
      .filter(row =>
        row.Key_name === "uq_notifications_user_event"
      )
      .sort((a, b) =>
        a.Seq_in_index - b.Seq_in_index
      );

    assert.deepEqual(
      uniqueIndex.map(row => row.Column_name),
      ["user_id", "event_key"]
    );

    assert.ok(
      uniqueIndex.every(
        row => Number(row.Non_unique) === 0
      )
    );

    pass("Unique notification constraint verified");

    // TEST 2: Concurrent notification creation.
    const results = await Promise.allSettled(
      Array.from(
        { length: 20 },
        () => create(2, keyA)
      )
    );

    for (const result of results) {
      assert.equal(
        result.status,
        "fulfilled",
        String(result.reason || "")
      );
    }

    const first = await findEvent(keyA);

    assert.equal(first.length, 1);
    assert.equal(first[0].user_id, 2);
    assert.equal(first[0].is_read, 0);

    pass("20 concurrent requests create only one notification");

    // TEST 3: Duplicate preserves existing notification.
    await query(`
      UPDATE notifications
      SET is_read = 1
      WHERE id = ?
        AND user_id = 2
        AND event_key = ?
    `, [first[0].id, keyA]);

    const readSnapshot = await findEvent(keyA);

    assert.equal(readSnapshot[0].is_read, 1);

    await createNotificationOnce(
      db,
      2,
      "mentoring_request",
      "Changed title",
      "Changed message",
      keyA
    );

    assert.deepEqual(
      await findEvent(keyA),
      readSnapshot
    );

    pass("Duplicate preserves read status and original content");

    // TEST 4: Same event for different recipients.
    await create(6, keyA);

    const recipients = await findEvent(keyA);

    assert.deepEqual(
      recipients.map(row => row.user_id),
      [2, 6]
    );

    assert.equal(recipients[0].is_read, 1);
    assert.equal(recipients[1].is_read, 0);

    pass("Same event can notify different users independently");

    // TEST 5: Different events for the same recipient.
    await create(2, keyB);

    const second = await findEvent(keyB);

    assert.equal(second.length, 1);
    assert.equal(second[0].user_id, 2);
    assert.notEqual(second[0].id, first[0].id);
    assert.equal(second[0].is_read, 0);

    assert.deepEqual(
      await findEvent(keyA),
      recipients
    );

    pass("Different events create independent notifications");

    // TEST 6: Invalid event key validation.
    const invalidKeys = [
      null,
      undefined,
      "",
      " ",
      " leading",
      "trailing ",
      "x".repeat(192),
      123
    ];

    let queryCalls = 0;

    const mockConnection = {
      async query() {
        queryCalls++;
      }
    };

    for (const invalid of invalidKeys) {
      await assert.rejects(
        () => createNotificationOnce(
          mockConnection,
          2,
          "mentoring_request",
          "Test",
          "Test",
          invalid
        ),
        /Invalid notification event key/
      );
    }

    assert.equal(queryCalls, 0);

    pass("All invalid event keys rejected before SQL execution");

    // TEST 7: Transaction rollback.
    const connection = await db.getConnection();

    try {
      await connection.beginTransaction();

      await create(
        2,
        keyRollback,
        connection
      );

      const [inside] = await connection.query(`
        SELECT id
        FROM notifications
        WHERE event_key = ?
          AND user_id = 2
      `, [keyRollback]);

      assert.equal(inside.length, 1);

    } finally {
      try {
        await connection.rollback();
      } finally {
        connection.destroy();
      }
    }

    assert.deepEqual(
      await findEvent(keyRollback),
      []
    );

    pass("Notification creation supports transaction rollback");

  } finally {
    try {
      await query(`
        DELETE FROM notifications
        WHERE user_id IN (2, 6)
          AND event_key IN (?, ?, ?)
      `, keys);

      console.log("[CLEANUP] Test notifications removed");

      // TEST 8: Original database integrity.
      if (before) {
        assert.deepEqual(
          await snapshot(),
          before
        );

        pass("Original notification records preserved");
      }

    } finally {
      await db.end();
    }
  }

  assert.equal(passed, 8);

  console.log("\n==============================");
  console.log(`RESULT: ${passed}/8 TESTS PASSED`);
  console.log("==============================");
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  console.error("[TEST PREFIX]", prefix);
  process.exitCode = 1;
});
