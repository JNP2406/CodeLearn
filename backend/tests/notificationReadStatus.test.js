const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

function loadRouter(connection) {
  const filename = path.resolve(
    "routes/notifications.js"
  );

  const source = fs.readFileSync(filename, "utf8");
  const localRequire = createRequire(filename);

  const routeModule = { exports: {} };

  function testRequire(name) {
    if (name === "../db") {
      return connection;
    }

    if (name === "../middleware/authMiddleware") {
      return (req, res, next) => next();
    }

    return localRequire(name);
  }

  new Function(
    "require",
    "module",
    "exports",
    source
  )(
    testRequire,
    routeModule,
    routeModule.exports
  );

  return routeModule.exports;
}

async function invoke(
  router,
  method,
  routePath,
  userId,
  params = {}
) {
  const layer = router.stack.find(item =>
    item.route &&
    item.route.path === routePath &&
    item.route.methods[method.toLowerCase()]
  );

  assert.ok(layer, `Route not found: ${routePath}`);

  const handler = layer.route.stack.at(-1).handle;

  const result = {
    status: 200,
    data: null
  };

  const req = {
    user: {
      id: userId,
      role: "mentor"
    },
    params
  };

  const res = {
    status(code) {
      result.status = code;
      return this;
    },

    json(data) {
      result.data = data;
      return this;
    }
  };

  await handler(req, res);

  assert.equal(
    result.status,
    200,
    JSON.stringify(result.data)
  );

  return result.data;
}

async function run() {
  const connection = await db.getConnection();

  async function query(sql, params = []) {
    const [result] = await connection.query(
      sql,
      params
    );

    return result;
  }

  async function snapshot() {
    return query(`
      SELECT *
      FROM notifications
      ORDER BY id
    `);
  }

  let original;

  try {
    original = await snapshot();

    await query(`
      CREATE TEMPORARY TABLE notifications (
        id INT NOT NULL AUTO_INCREMENT,
        user_id INT NOT NULL,
        type VARCHAR(50) NOT NULL,
        title VARCHAR(150) NOT NULL,
        message TEXT NOT NULL,
        is_read TINYINT(1) DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        event_key VARCHAR(191) DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uq_notifications_user_event (
          user_id, event_key
        )
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        COLLATE=utf8mb4_general_ci
    `);

    await query(`
      INSERT INTO notifications (
        id,
        user_id,
        type,
        title,
        message,
        is_read,
        event_key,
        created_at
      )
      VALUES
        (
          101, 2, 'mentoring_request',
          'Test A', 'Notification A',
          0, 'test:101', '2026-01-01 10:00:00'
        ),
        (
          102, 2, 'mentoring_request',
          'Test B', 'Notification B',
          0, 'test:102', '2026-01-01 11:00:00'
        ),
        (
          103, 2, 'mentoring_ended',
          'Test C', 'Notification C',
          1, 'test:103', '2026-01-01 12:00:00'
        ),
        (
          104, 6, 'mentoring_request',
          'Test D', 'Notification D',
          0, 'test:104', '2026-01-01 13:00:00'
        )
    `);

    const router = loadRouter(connection);

    console.log("[SETUP] Temporary notification table ready");

    const list = userId =>
      invoke(router, "GET", "/", userId);

    const count = async userId => {
      const result = await invoke(
        router,
        "GET",
        "/unread-count",
        userId
      );

      return result.unread_count;
    };

    const markRead = (userId, notificationId) =>
      invoke(
        router,
        "PATCH",
        "/:notificationId/read",
        userId,
        {
          notificationId: String(notificationId)
        }
      );

    const markAllRead = userId =>
      invoke(
        router,
        "PATCH",
        "/read-all",
        userId
      );

    // TEST 1: Notification list and ordering.
    const initial = await list(2);

    assert.deepEqual(
      initial.notifications.map(row => row.id),
      [103, 102, 101]
    );

    assert.ok(
      initial.notifications.every(
        row => row.user_id === 2
      )
    );

    pass("Notification list and ordering are correct");

    // TEST 2: Initial unread count.
    assert.equal(await count(2), 2);

    pass("Initial unread count is correct");

    // TEST 3: Mark one notification as read.
    const beforeRead = await snapshot();

    await markRead(2, 101);

    const afterRead = await snapshot();

    assert.deepEqual(
      afterRead,
      beforeRead.map(row =>
        row.id === 101
          ? { ...row, is_read: 1 }
          : row
      )
    );

    assert.equal(await count(2), 1);

    pass("Mark as read updates only selected notification");

    // TEST 4: Repeated mark as read.
    await markRead(2, 101);

    assert.deepEqual(await snapshot(), afterRead);
    assert.equal(await count(2), 1);

    pass("Repeated mark as read is idempotent");

    // TEST 5: Mark all as read.
    await markAllRead(2);

    const afterAll = await snapshot();

    assert.deepEqual(
      afterAll,
      afterRead.map(row =>
        row.user_id === 2
          ? { ...row, is_read: 1 }
          : row
      )
    );

    assert.equal(await count(2), 0);

    const updated = await list(2);

    assert.ok(
      updated.notifications.every(
        row => row.is_read === 1
      )
    );

    pass("Mark all as read synchronizes list and unread count");

    // TEST 6: Repeated mark all as read.
    await markAllRead(2);

    assert.deepEqual(await snapshot(), afterAll);
    assert.equal(await count(2), 0);

    pass("Repeated mark all as read is idempotent");

    // TEST 7: Empty notification state.
    const empty = await list(9999);

    assert.deepEqual(empty.notifications, []);
    assert.equal(await count(9999), 0);

    await markAllRead(9999);

    assert.deepEqual(await snapshot(), afterAll);

    pass("Empty notification state handled correctly");

    // TEST 8: Other user unaffected.
    const other = await list(6);

    assert.equal(other.notifications.length, 1);
    assert.equal(other.notifications[0].id, 104);
    assert.equal(other.notifications[0].is_read, 0);
    assert.equal(await count(6), 1);

    pass("Other user notification state remains unchanged");

  } finally {
    try {
      await query(`
        DROP TEMPORARY TABLE IF EXISTS notifications
      `);

      console.log("[CLEANUP] Temporary table removed");

      // TEST 9: Original database integrity.
      if (original) {
        assert.deepEqual(
          await snapshot(),
          original
        );

        pass("Original notification records preserved");
      }

    } finally {
      connection.destroy();
      await db.end();
    }
  }

  assert.equal(passed, 9);

  console.log("\n==============================");
  console.log(`RESULT: ${passed}/9 TESTS PASSED`);
  console.log("==============================");
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});