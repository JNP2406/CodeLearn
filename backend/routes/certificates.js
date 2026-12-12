const express = require("express");
const { randomUUID } = require("node:crypto");
const db = require("../db");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

function parsePositiveId(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    /[^0-9]/.test(value)
  ) {
    return null;
  }

  const id = Number(value);

  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    id > 2147483647
  ) {
    return null;
  }

  return id;
}

async function findCertificate(review) {
  const [rows] = await db.query(
    `
    SELECT
      sc.id,
      sc.student_id,
      sc.mentor_id,
      sc.course_id,
      c.name AS course_name,
      sc.review_id,
      sc.certificate_id,
      sc.pdf_url,
      sc.claimed_at
    FROM student_certificates sc
    JOIN courses c
      ON c.id = sc.course_id
    WHERE sc.review_id = ?
      AND sc.student_id = ?
      AND sc.mentor_id = ?
      AND sc.course_id = ?
    LIMIT 1
    `,
    [
      review.review_id,
      review.student_id,
      review.mentor_id,
      review.course_id,
    ],
  );

  return rows[0] || null;
}

router.post(
  "/course/:courseId/claim",
  authMiddleware,
  async (req, res) => {
    try {
      if (req.user.role !== "student") {
        return res.status(403).json({
          message: "Only students can claim certificates",
        });
      }

      const studentId = req.user.id;
      const courseId = parsePositiveId(req.params.courseId);

      if (courseId === null) {
        return res.status(400).json({
          message: "Invalid course ID",
        });
      }

      const [approvedReviews] = await db.query(
        `
        SELECT
          csr.id AS review_id,
          m.mentor_id,
          m.student_id,
          m.course_id
        FROM case_study_reviews csr
        JOIN mentorings m
          ON m.id = csr.mentoring_id
        JOIN case_studies cs
          ON cs.id = csr.case_study_id
          AND cs.course_id = m.course_id
        WHERE m.student_id = ?
          AND m.course_id = ?
          AND csr.status = 'approved'
          AND m.status = 'completed'
          AND m.include_final_project = 1
        ORDER BY csr.id DESC
        LIMIT 1
        `,
        [studentId, courseId],
      );

      if (approvedReviews.length === 0) {
        return res.status(403).json({
          message: "Case study has not been approved",
        });
      }

      const review = approvedReviews[0];

      const existing = await findCertificate(review);

      if (existing) {
        return res.status(200).json({
          message: "Certificate already claimed",
          certificate: existing,
        });
      }

      const certificateId =
        `CL-${courseId}-${studentId}-${randomUUID()}`;

      const pdfUrl = "/certificates/codelearn-certificate.pdf";

      try {
        await db.query(
          `
          INSERT INTO student_certificates (
            student_id,
            mentor_id,
            course_id,
            review_id,
            certificate_id,
            pdf_url,
            claimed_at
          )
          VALUES (?, ?, ?, ?, ?, ?, NOW())
          `,
          [
            studentId,
            review.mentor_id,
            courseId,
            review.review_id,
            certificateId,
            pdfUrl,
          ],
        );
      } catch (error) {
        if (error.code !== "ER_DUP_ENTRY") {
          throw error;
        }

        const concurrentCertificate =
          await findCertificate(review);

        if (!concurrentCertificate) {
          return res.status(409).json({
            message: "Certificate claim conflict",
          });
        }

        return res.status(200).json({
          message: "Certificate already claimed",
          certificate: concurrentCertificate,
        });
      }

      const certificate = await findCertificate(review);

      if (!certificate) {
        throw new Error("Claimed certificate not found");
      }

      return res.status(201).json({
        message: "Certificate claimed successfully",
        certificate,
      });

    } catch (error) {
      console.error("Claim certificate error:", error);

      return res.status(500).json({
        message: "Internal server error",
      });
    }
  },
);

router.get(
  "/my-certificates",
  authMiddleware,
  async (req, res) => {
    try {
      if (req.user.role !== "student") {
        return res.status(403).json({
          message: "Only students can access certificates",
        });
      }

      const [certificates] = await db.query(
        `
        SELECT
          sc.id,
          sc.student_id,
          sc.mentor_id,
          sc.course_id,
          c.name AS course_name,
          sc.review_id,
          sc.certificate_id,
          sc.pdf_url,
          sc.claimed_at
        FROM student_certificates sc
        JOIN courses c
          ON c.id = sc.course_id
        WHERE sc.student_id = ?
        ORDER BY sc.claimed_at DESC, sc.id DESC
        `,
        [req.user.id],
      );

      return res.status(200).json({
        message: "Certificates retrieved successfully",
        certificates,
      });

    } catch (error) {
      console.error("Get certificates error:", error);

      return res.status(500).json({
        message: "Internal server error",
      });
    }
  },
);

module.exports = router;
