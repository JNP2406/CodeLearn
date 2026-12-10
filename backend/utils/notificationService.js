async function createNotificationOnce(
  connection,
  userId,
  type,
  title,
  message,
  eventKey,
) {
  if (
    typeof eventKey !== "string" ||
    eventKey.length === 0 ||
    eventKey.length > 191 ||
    eventKey !== eventKey.trim()
  ) {
    throw new Error("Invalid notification event key");
  }

  await connection.query(
    `
      INSERT INTO notifications
        (user_id, type, title, message, is_read, event_key)
      VALUES (?, ?, ?, ?, 0, ?)
      ON DUPLICATE KEY UPDATE id = id
    `,
    [userId, type, title, message, eventKey],
  );
}

module.exports = { createNotificationOnce };