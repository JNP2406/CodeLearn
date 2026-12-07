const express = require("express");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");
const { syncMentoringStatuses } = require("./mentorings");

const router = express.Router();

async function getMentoring(mentoringId, userId) {
  const [rows] = await db.query(
    `
        SELECT
            id,
            student_id,
            mentor_id,
            course_id,
            from_session,
            COALESCE(to_session, from_session) AS to_session,
            include_final_project,
            start_at,
            deadline_at,
            ended_at,
            status,
            CASE
                WHEN status = 'active'
                AND deadline_at >= NOW()
                THEN 1
                ELSE 0
            END AS can_chat
        FROM mentorings
        WHERE id = ?
        AND (student_id = ? OR mentor_id = ?)
        LIMIT 1
        `,
    [mentoringId, userId, userId],
  );

  return rows[0] || null;
}

router.get("/:mentoringId", authMiddleware, async (req, res) => {
  try {
    const mentoringId = Number(req.params.mentoringId);
    const userId = req.user.id;

    if (!Number.isInteger(mentoringId) || mentoringId <= 0) {
      return res.status(400).json({
        message: "Invalid mentoring ID",
      });
    }

    const existingMentoring = await getMentoring(mentoringId, userId);

    if (!existingMentoring) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    await syncMentoringStatuses();

    const mentoring = await getMentoring(mentoringId, userId);

    if (!mentoring) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    const [messages] = await db.query(
      `
            SELECT
                m.id,
                m.mentoring_id,
                m.sender_id,
                u.name AS sender_name,
                m.message_type,
                m.message_text,
                m.media_url,
                m.sent_at
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.mentoring_id = ?
            ORDER BY m.sent_at ASC, m.id ASC
            `,
      [mentoringId],
    );

    return res.status(200).json({
      mentoring,
      can_chat: Boolean(mentoring.can_chat),
      messages,
    });
  } catch (error) {
    console.error("Load messages error:", error);

    return res.status(500).json({
      message: "Failed to load messages",
    });
  }
});

router.post("/:mentoringId", authMiddleware, async (req, res) => {
  try {
    const mentoringId = Number(req.params.mentoringId);
    const userId = req.user.id;

    const {
      message_type = "text",
      message_text,
    } = req.body || {};

    if (!Number.isInteger(mentoringId) || mentoringId <= 0) {
      return res.status(400).json({
        message: "Invalid mentoring ID",
      });
    }

    if (!["text", "link"].includes(message_type)) {
      return res.status(400).json({
        message: "Invalid message type",
      });
    }

    if (typeof message_text !== "string" || !message_text.trim()) {
      return res.status(400).json({
        message: "Message cannot be empty",
      });
    }

    const messageText = message_text.trim();

    if (messageText.length > 5000) {
      return res.status(400).json({
        message: "Message cannot exceed 5000 characters",
      });
    }

    if (message_type === "link") {
      try {
        const url = new URL(messageText);

        if (!["http:", "https:"].includes(url.protocol)) {
          throw new Error("Invalid protocol");
        }
      } catch (error) {
        return res.status(400).json({
          message: "Invalid link",
        });
      }
    }

    const existingMentoring = await getMentoring(mentoringId, userId);

    if (!existingMentoring) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    await syncMentoringStatuses();

    const mentoring = await getMentoring(mentoringId, userId);

    if (!mentoring) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    if (!mentoring.can_chat) {
      return res.status(403).json({
        message: "This mentoring has ended. Chat is read-only.",
      });
    }

    const [result] = await db.query(
      `
            INSERT INTO messages (
                mentoring_id,
                sender_id,
                message_type,
                message_text,
                media_url
            )
            SELECT
                id,
                ?,
                ?,
                ?,
                NULL
            FROM mentorings
            WHERE id = ?
            AND (student_id = ? OR mentor_id = ?)
            AND status = 'active'
            AND deadline_at >= NOW()
            `,
      [
        userId,
        message_type,
        messageText,
        mentoringId,
        userId,
        userId,
      ],
    );

    if (result.affectedRows === 0) {
      return res.status(403).json({
        message: "This mentoring has ended. Chat is read-only.",
      });
    }

    const [messages] = await db.query(
      `
            SELECT
                m.id,
                m.mentoring_id,
                m.sender_id,
                u.name AS sender_name,
                m.message_type,
                m.message_text,
                m.media_url,
                m.sent_at
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.id = ?
            LIMIT 1
            `,
      [result.insertId],
    );

    const savedMessage = messages[0];
    const io = req.app.get("io");

    if (io && savedMessage) {
      io.to(`mentoring:${mentoringId}`).emit(
        "new_message",
        savedMessage,
      );
    }

    return res.status(201).json({
      message: "Message sent successfully",
      data: savedMessage,
    });
  } catch (error) {
    console.error("Send message error:", error);

    return res.status(500).json({
      message: "Failed to send message",
    });
  }
});

module.exports = router;