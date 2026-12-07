const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

const certificateDirectory = path.join(
  __dirname,
  "..",
  "uploads",
  "mentor-certificates",
);

fs.mkdirSync(certificateDirectory, { recursive: true });

function mentorOnly(req, res, next) {
  if (req.user.role !== "mentor") {
    return res.status(403).json({
      message: "Only mentors can manage certificates",
    });
  }

  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
    fields: 1,
    fieldSize: 1024,
  },
  fileFilter: (req, file, cb) => {
    if (
      file.mimetype === "application/pdf" &&
      path.extname(file.originalname).toLowerCase() === ".pdf"
    ) {
      return cb(null, true);
    }

    cb(new Error("Only PDF files are allowed"));
  },
});

function uploadCertificate(req, res, next) {
  upload.single("certificate_pdf")(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        message:
          error.code === "LIMIT_FILE_SIZE"
            ? "PDF file must not exceed 10 MB"
            : error.message,
      });
    }

    next();
  });
}

router.get("/", authMiddleware, mentorOnly, async (req, res) => {
  try {
    const [certificates] = await db.query(
      `
        SELECT
          id,
          mentor_id,
          certificate_name,
          pdf_url,
          uploaded_at
        FROM mentor_certificates
        WHERE mentor_id = ?
        ORDER BY uploaded_at DESC, id DESC
      `,
      [req.user.id],
    );

    return res.status(200).json({
      message: "Certificates retrieved successfully",
      certificates,
    });
  } catch (error) {
    console.error("Get mentor certificates error:", error);

    return res.status(500).json({
      message: "Failed to load certificates",
    });
  }
});

router.post(
  "/",
  authMiddleware,
  mentorOnly,
  uploadCertificate,
  async (req, res) => {
    let savedFilePath = null;
    let inserted = false;

    try {
      const certificateName =
        typeof req.body.certificate_name === "string"
          ? req.body.certificate_name.trim()
          : "";

      if (!certificateName) {
        return res.status(400).json({
          message: "Certificate name is required",
        });
      }

      if (certificateName.length > 150) {
        return res.status(400).json({
          message: "Certificate name must not exceed 150 characters",
        });
      }

      if (!req.file) {
        return res.status(400).json({
          message: "Certificate PDF is required",
        });
      }

      if (
        req.file.buffer.subarray(0, 5).toString() !== "%PDF-"
      ) {
        return res.status(400).json({
          message: "Invalid PDF file",
        });
      }

      const filename =
        `${req.user.id}-${crypto.randomUUID()}.pdf`;

      savedFilePath = path.join(
        certificateDirectory,
        filename,
      );

      await fs.promises.writeFile(
        savedFilePath,
        req.file.buffer,
        { flag: "wx" },
      );

      const pdfUrl =
        `/uploads/mentor-certificates/${filename}`;

      const [result] = await db.query(
        `
          INSERT INTO mentor_certificates (
            mentor_id,
            certificate_name,
            pdf_url
          )
          VALUES (?, ?, ?)
        `,
        [
          req.user.id,
          certificateName,
          pdfUrl,
        ],
      );

      inserted = true;

      const [certificates] = await db.query(
        `
          SELECT
            id,
            mentor_id,
            certificate_name,
            pdf_url,
            uploaded_at
          FROM mentor_certificates
          WHERE id = ?
        `,
        [result.insertId],
      );

      return res.status(201).json({
        message: "Certificate uploaded successfully",
        certificate: certificates[0],
      });
    } catch (error) {
      if (savedFilePath && !inserted) {
        await fs.promises.unlink(savedFilePath).catch(
          (cleanupError) => {
            console.error(cleanupError);
          },
        );
      }

      console.error("Upload mentor certificate error:", error);

      return res.status(500).json({
        message: "Failed to upload certificate",
      });
    }
  },
);

router.delete(
  "/:id",
  authMiddleware,
  mentorOnly,
  async (req, res) => {
    try {
      const certificateId = Number(req.params.id);

      if (
        !Number.isSafeInteger(certificateId) ||
        certificateId <= 0
      ) {
        return res.status(400).json({
          message: "Invalid certificate ID",
        });
      }

      const [certificates] = await db.query(
        `
          SELECT id, pdf_url
          FROM mentor_certificates
          WHERE id = ?
          AND mentor_id = ?
          LIMIT 1
        `,
        [certificateId, req.user.id],
      );

      if (certificates.length === 0) {
        return res.status(404).json({
          message: "Certificate not found",
        });
      }

      const certificate = certificates[0];

      const [result] = await db.query(
        `
          DELETE FROM mentor_certificates
          WHERE id = ?
          AND mentor_id = ?
        `,
        [certificateId, req.user.id],
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({
          message: "Certificate not found",
        });
      }

      const filename = path.basename(certificate.pdf_url);

      if (
        filename.endsWith(".pdf") &&
        certificate.pdf_url ===
          `/uploads/mentor-certificates/${filename}`
      ) {
        const filePath = path.join(
          certificateDirectory,
          filename,
        );

        try {
          await fs.promises.unlink(filePath);
        } catch (error) {
          if (error.code !== "ENOENT") {
            console.error(
              "Certificate file cleanup error:",
              error,
            );
          }
        }
      }

      return res.status(200).json({
        message: "Certificate deleted successfully",
      });
    } catch (error) {
      console.error("Delete mentor certificate error:", error);

      return res.status(500).json({
        message: "Failed to delete certificate",
      });
    }
  },
);

module.exports = router;