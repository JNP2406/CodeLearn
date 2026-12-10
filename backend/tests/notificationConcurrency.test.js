const assert = require("node:assert/strict");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");
const { createNotificationOnce } = require("../utils/notificationService");

const table = `notification_test_${randomBytes(8).toString("hex")}`;

let tableCreated = false;
let passed = 0;

const testConnection = {
  query(sql, params) {
    const pattern = /^\s*INSERT INTO notifications\b/i;

    assert.match(sql, pattern);

    return db.query(
      sql.replace(pattern, `INSERT INTO ${table}`),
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
    "Concurrency test notification",
    eventKey
  );
}

async function runConcurrent(tasks) {
  const results = await Promise.allSettled(tasks);

  for (const result of results) {
    if (result.status === "rejected") {
      throw result.reason;
    }
  }
}

async function countRows() {
  const [rows] = await db.query(
    `SELECT COUNT(*) AS total FROM ${table}`
  );

  return Number(rows[0].total);
}

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function runTests() {
  try {
    await db.query(
      `CREATE TABLE ${table} LIKE notifications`
    );

    tableCreated = true;

    await runConcurrent(
      Array.from({ length: 10 }, () =>
        create(1, "mentoring_ended:1")
      )
    );

    assert.equal(await countRows(), 1);

    pass("10 concurrent requests produce only one notification");

    await runConcurrent(
      Array.from({ length: 10 }, (_, index) =>
        create(1, `mentoring_ended:${index + 2}`)
      )
    );

    assert.equal(await countRows(), 11);

    pass("10 different concurrent events remain distinct");

    await runConcurrent(
      Array.from({ length: 10 }, () =>
        create(2, "mentoring_ended:1")
      )
    );

    assert.equal(await countRows(), 12);

    pass("Same event supports different recipients");

    const [duplicates] = await db.query(`
      SELECT user_id, event_key, COUNT(*) AS total
      FROM ${table}
      GROUP BY user_id, event_key
      HAVING COUNT(*) > 1
    `);

    assert.equal(duplicates.length, 0);

    pass("No duplicate event keys detected");
  } catch (error) {
    console.error("[FAIL]", error.message);
    process.exitCode = 1;
  } finally {
    try {
      if (tableCreated) {
        await db.query(`DROP TABLE ${table}`);
        console.log("[CLEANUP] Test table removed");
      }
    } catch (error) {
      console.error("[FAIL] Cleanup:", error.message);
      process.exitCode = 1;
    } finally {
      await db.end();
    }
  }

  console.log("\n==============================");
  console.log(`RESULT: ${passed}/4 TESTS PASSED`);
  console.log("==============================");
}

runTests().catch(error => {
  console.error(error);
  process.exitCode = 1;
});