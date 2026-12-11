const express = require("express");
const path = require("node:path");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

const certificateFile = path.join(
  __dirname,
  "..",
  "assets",
  "student-certificates",
  "codelearn-certificate.pdf",
);

router.get(
  "/codelearn-certificate.pdf",
  authMiddleware,
  async (req, res, next) => {
    try {
      if (req.user.role !== "student") {
        return res.status(403).json({
          message: "Only students can access this certificate",
        });
      }

      const [certificates] = await db.query(
        "SELECT id FROM student_certificates WHERE student_id = ? LIMIT 1",
        [req.user.id],
      );

      if (certificates.length === 0) {
        return res.status(403).json({
          message: "Claim your certificate first",
        });
      }

      res.setHeader(
        "Cache-Control",
        "private, no-store",
      );

      res.setHeader(
        "X-Content-Type-Options",
        "nosniff",
      );

      return res.sendFile(
        certificateFile,
        {
          cacheControl: false,
          lastModified: false,
        },
        (error) => {
          if (!error) return;

          if (res.headersSent) {
            return next(error);
          }

          console.error("Certificate PDF error:", error);

          return res.status(
            error.code === "ENOENT" ? 404 : 500
          ).json({
            message: "Certificate PDF unavailable",
          });
        },
      );

    } catch (error) {
      console.error("Certificate access error:", error);

      return res.status(500).json({
        message: "Failed to access certificate",
      });
    }
  },
);

module.exports = router;
