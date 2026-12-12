const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const db = require("../db");

function initializeChatSocket(server) {
  const io = new Server(server);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;

    if (typeof token !== "string" || !token.trim()) {
      return next(new Error("Authorization token is required"));
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      const userId = Number(decoded.id);

      if (!Number.isSafeInteger(userId) || userId <= 0) {
        return next(new Error("Invalid user identity"));
      }

      socket.data.userId = userId;
      socket.data.expiresAt = decoded.exp;

      next();
    } catch (error) {
      next(new Error("Invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    let expiryTimer;

    function checkTokenExpiry() {
      if (!socket.data.expiresAt) {
        return;
      }

      const remaining = socket.data.expiresAt * 1000 - Date.now();

      if (remaining <= 0) {
        socket.disconnect(true);
        return;
      }

      expiryTimer = setTimeout(
        checkTokenExpiry,
        Math.min(remaining, 2147483647),
      );
    }

    socket.on("disconnect", () => {
      clearTimeout(expiryTimer);
    });

    checkTokenExpiry();

    socket.on("join_mentoring", async (payload, callback) => {
      const respond =
        typeof callback === "function" ? callback : () => {};

      try {
        const mentoringId = Number(payload?.mentoring_id);
        const userId = socket.data.userId;

        if (
          !Number.isSafeInteger(mentoringId) ||
          mentoringId <= 0
        ) {
          return respond({
            success: false,
            message: "Invalid mentoring ID",
          });
        }

        const [rows] = await db.query(
          `
          SELECT id, student_id, mentor_id
          FROM mentorings
          WHERE id = ?
          AND (student_id = ? OR mentor_id = ?)
          LIMIT 1
          `,
          [mentoringId, userId, userId],
        );

        if (rows.length === 0) {
          return respond({
            success: false,
            message: "Mentoring not found",
          });
        }

        if (!socket.connected) {
          return;
        }

        const mentoring = rows[0];

        const room = payload?.continuous === true
          ? `conversation:${mentoring.student_id}:${mentoring.mentor_id}`
          : `mentoring:${mentoringId}`;

        await socket.join(room);

        respond({
          success: true,
          mentoring_id: mentoringId,
          message: "Joined mentoring room",
        });
      } catch (error) {
        console.error("Join mentoring room error:", error);

        respond({
          success: false,
          message: "Failed to join mentoring room",
        });
      }
    });

    socket.on("leave_mentoring", async (payload, callback) => {
      const respond =
        typeof callback === "function" ? callback : () => {};

      const mentoringId = Number(payload?.mentoring_id);

      if (
        !Number.isSafeInteger(mentoringId) ||
        mentoringId <= 0
      ) {
        return respond({
          success: false,
          message: "Invalid mentoring ID",
        });
      }

      await socket.leave(`mentoring:${mentoringId}`);

      respond({
        success: true,
        mentoring_id: mentoringId,
        message: "Left mentoring room",
      });
    });
  });

  return io;
}

module.exports = initializeChatSocket;