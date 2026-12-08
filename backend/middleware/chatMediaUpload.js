const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const mediaRoot = path.join(
  __dirname,
  "..",
  "private_uploads",
  "chat",
);

const imageDir = path.join(mediaRoot, "images");
const videoDir = path.join(mediaRoot, "videos");

fs.mkdirSync(imageDir, { recursive: true });
fs.mkdirSync(videoDir, { recursive: true });

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;

const allowedTypes = {
  "image/jpeg": {
    type: "image",
    extension: ".jpg",
    directory: imageDir,
  },
  "image/png": {
    type: "image",
    extension: ".png",
    directory: imageDir,
  },
  "image/webp": {
    type: "image",
    extension: ".webp",
    directory: imageDir,
  },
  "video/mp4": {
    type: "video",
    extension: ".mp4",
    directory: videoDir,
  },
};

const storage = multer.diskStorage({
  destination(req, file, callback) {
    callback(
      null,
      allowedTypes[file.mimetype].directory,
    );
  },

  filename(req, file, callback) {
    const extension =
      allowedTypes[file.mimetype].extension;

    callback(null, `${randomUUID()}${extension}`);
  },
});

const upload = multer({
  storage,

  limits: {
    fileSize: MAX_VIDEO_SIZE,
    files: 1,
    fields: 0,
  },

  fileFilter(req, file, callback) {
    if (
      !Object.prototype.hasOwnProperty.call(
        allowedTypes,
        file.mimetype,
      )
    ) {
      const error = new Error(
        "Unsupported media format",
      );

      error.statusCode = 415;

      return callback(error);
    }

    callback(null, true);
  },
}).single("media");

async function removeMedia(filePath) {
  if (!filePath) return;

  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error(
        "Media cleanup error:",
        error,
      );
    }
  }
}

async function validateSignature(file) {
  const handle = await fs.promises.open(
    file.path,
    "r",
  );

  try {
    const buffer = Buffer.alloc(32);

    const { bytesRead } = await handle.read(
      buffer,
      0,
      buffer.length,
      0,
    );

    if (bytesRead < 12) return false;

    switch (file.mimetype) {
      case "image/jpeg":
        return (
          buffer[0] === 0xff &&
          buffer[1] === 0xd8 &&
          buffer[2] === 0xff
        );

      case "image/png":
        return buffer.subarray(0, 8).equals(
          Buffer.from([
            0x89, 0x50, 0x4e, 0x47,
            0x0d, 0x0a, 0x1a, 0x0a,
          ]),
        );

      case "image/webp":
        return (
          buffer.toString("ascii", 0, 4) ===
            "RIFF" &&
          buffer.toString("ascii", 8, 12) ===
            "WEBP"
        );

      case "video/mp4":
        return (
          buffer.toString("ascii", 4, 8) ===
          "ftyp"
        );

      default:
        return false;
    }
  } finally {
    await handle.close();
  }
}

function chatMediaUpload(req, res, next) {
  upload(req, res, async (error) => {
    if (error) {
      await removeMedia(req.file?.path);

      if (error.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({
          message: "Media exceeds 50 MB",
        });
      }

      if (error instanceof multer.MulterError) {
        return res.status(400).json({
          message: "Invalid media upload",
        });
      }

      if (error.statusCode === 415) {
        return res.status(415).json({
          message: error.message,
        });
      }

      console.error("Media upload error:", error);

      return res.status(500).json({
        message: "Failed to upload media",
      });
    }

    if (!req.file) {
      return res.status(400).json({
        message: "Media file is required",
      });
    }

    try {
      const config =
        allowedTypes[req.file.mimetype];

      const maxSize =
        config.type === "image"
          ? MAX_IMAGE_SIZE
          : MAX_VIDEO_SIZE;

      if (req.file.size > maxSize) {
        await removeMedia(req.file.path);

        return res.status(413).json({
          message:
            config.type === "image"
              ? "Image cannot exceed 10 MB"
              : "Video cannot exceed 50 MB",
        });
      }

      if (!(await validateSignature(req.file))) {
        await removeMedia(req.file.path);

        return res.status(415).json({
          message: "Invalid media file content",
        });
      }

      req.chatMedia = {
        type: config.type,
        filename: req.file.filename,
        path: req.file.path,
        mimeType: req.file.mimetype,
        size: req.file.size,
      };

      next();
    } catch (error) {
      await removeMedia(req.file.path);

      console.error(
        "Media validation error:",
        error,
      );

      return res.status(500).json({
        message: "Failed to validate media",
      });
    }
  });
}

module.exports = {
  chatMediaUpload,
  removeMedia,
  mediaRoot,
};