const express = require("express");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");
const { syncMentoringStatuses } = require("./mentorings");
const {
  chatMediaUpload,
  removeMedia,
  mediaRoot,
} = require("../middleware/chatMediaUpload");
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

async function authorizeMediaUpload(req, res, next) {
  try {
    const mentoringId = Number(req.params.mentoringId);
    const userId = req.user.id;

    if (
      !Number.isSafeInteger(mentoringId) ||
      mentoringId <= 0
    ) {
      return res.status(400).json({
        message: "Invalid mentoring ID",
      });
    }

    const existingMentoring = await getMentoring(
      mentoringId,
      userId,
    );

    if (!existingMentoring) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    await syncMentoringStatuses();

    const mentoring = await getMentoring(
      mentoringId,
      userId,
    );

    if (!mentoring) {
      return res.status(404).json({
        message: "Mentoring not found",
      });
    }

    if (!mentoring.can_chat) {
      return res.status(403).json({
        message:
          "This mentoring has ended. Chat is read-only.",
      });
    }

    next();
  } catch (error) {
    console.error(
      "Media authorization error:",
      error,
    );

    return res.status(500).json({
      message: "Failed to authorize media upload",
    });
  }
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
            JOIN mentorings history
                ON history.id = m.mentoring_id
            WHERE history.student_id = ?
              AND history.mentor_id = ?
            ORDER BY m.sent_at ASC, m.id ASC
            `,
      [mentoring.student_id, mentoring.mentor_id],
    );

    const [periods] = await db.query(
      `
      SELECT
        mt.id,
        mt.course_id,
        c.name AS course_name,
        mt.from_session,
        COALESCE(
          mt.to_session,
          mt.from_session
        ) AS to_session,
        mt.include_final_project,
        mt.start_at,
        mt.deadline_at,
        mt.ended_at,
        mt.status,
        CASE
          WHEN mt.status = 'active'
            AND mt.deadline_at >= NOW()
          THEN 1
          ELSE 0
        END AS can_chat
      FROM mentorings mt
      JOIN courses c ON c.id = mt.course_id
      WHERE mt.student_id = ?
        AND mt.mentor_id = ?
      ORDER BY mt.start_at ASC, mt.id ASC
      `,
      [mentoring.student_id, mentoring.mentor_id],
    );

    const currentPeriod =
      [...periods].reverse().find(
        period => Number(period.can_chat) === 1
      ) || periods.at(-1) || null;

    return res.status(200).json({
      mentoring,
      can_chat: Boolean(mentoring.can_chat),
      messages,
      periods,
      current_period: currentPeriod,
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
      io.to(`mentoring:${mentoringId}`).to(`conversation:${mentoring.student_id}:${mentoring.mentor_id}`).emit(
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

router.post(
  "/:mentoringId/media",
  authMiddleware,
  authorizeMediaUpload,
  chatMediaUpload,
  async (req, res) => {
    const media = req.chatMedia;
    let saved = false;

    try {
      const mentoringId = Number(
        req.params.mentoringId,
      );

      const userId = req.user.id;

      await syncMentoringStatuses();

      const mentoring = await getMentoring(
        mentoringId,
        userId,
      );

      if (!mentoring) {
        return res.status(404).json({
          message: "Mentoring not found",
        });
      }

      if (!mentoring.can_chat) {
        return res.status(403).json({
          message:
            "This mentoring has ended. Chat is read-only.",
        });
      }

      const directory =
        media.type === "image"
          ? "images"
          : "videos";

      const mediaUrl =
        `${directory}/${media.filename}`;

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
            NULL,
            ?
        FROM mentorings
        WHERE id = ?
        AND (student_id = ? OR mentor_id = ?)
        AND status = 'active'
        AND deadline_at >= NOW()
        `,
        [
          userId,
          media.type,
          mediaUrl,
          mentoringId,
          userId,
          userId,
        ],
      );

      if (result.affectedRows === 0) {
        return res.status(403).json({
          message:
            "This mentoring has ended. Chat is read-only.",
        });
      }

      saved = true;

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

      if (!savedMessage) {
        return res.status(500).json({
          message: "Failed to retrieve saved media message",
        });
      }

      const io = req.app.get("io");

      if (io) {
        io.to(`mentoring:${mentoringId}`).to(`conversation:${mentoring.student_id}:${mentoring.mentor_id}`).emit(
          "new_message",
          savedMessage,
        );
      }

      return res.status(201).json({
        message: "Media sent successfully",
        data: savedMessage,
      });
    } catch (error) {
      console.error(
        "Send media message error:",
        error,
      );

      return res.status(500).json({
        message: "Failed to send media message",
      });
    } finally {
      if (!saved) {
        await removeMedia(media?.path);
      }
    }
  },
);

router.get(
  "/media/:messageId",
  authMiddleware,
  async (req, res) => {
    try {
      const messageId = Number(req.params.messageId);
      const userId = req.user.id;

      if (
        !Number.isSafeInteger(messageId) ||
        messageId <= 0
      ) {
        return res.status(400).json({
          message: "Invalid message ID",
        });
      }

      const [rows] = await db.query(
        `
        SELECT
            m.id,
            m.message_type,
            m.media_url
        FROM messages m
        JOIN mentorings mt
            ON mt.id = m.mentoring_id
        WHERE m.id = ?
        AND (
            mt.student_id = ?
            OR mt.mentor_id = ?
        )
        AND m.message_type IN ('image', 'video')
        AND m.media_url IS NOT NULL
        LIMIT 1
        `,
        [messageId, userId, userId],
      );

      const media = rows[0];

      if (!media) {
        return res.status(404).json({
          message: "Media not found",
        });
      }

      const imagePattern =
        /^images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

      const videoPattern =
        /^videos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/;

      const validPath =
        media.message_type === "image"
          ? imagePattern.test(media.media_url)
          : videoPattern.test(media.media_url);

      if (!validPath) {
        return res.status(404).json({
          message: "Media not found",
        });
      }

      res.sendFile(
        media.media_url,
        {
          root: mediaRoot,
          dotfiles: "deny",
          acceptRanges: true,
          cacheControl: false,
          lastModified: false,
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
          },
        },
        (error) => {
          if (!error) return;

          if (res.headersSent) {
            res.destroy();
            return;
          }

          if (res.destroyed) return;

          const status =
            error.statusCode || error.status;

          if (
            status === 404 ||
            error.code === "ENOENT"
          ) {
            return res.status(404).json({
              message: "Media file not found",
            });
          }

          if (status === 416) {
            return res.status(416).json({
              message: "Invalid media range",
            });
          }

          console.error(
            "Media delivery error:",
            error,
          );

          return res.status(500).json({
            message: "Failed to load media",
          });
        },
      );
    } catch (error) {
      console.error(
        "Load media error:",
        error,
      );

      return res.status(500).json({
        message: "Failed to load media",
      });
    }
  },
);

module.exports = router;