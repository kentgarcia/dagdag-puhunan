"use strict";
/**
 * File uploads, shared by document evidence and assisted applications so both
 * apply the same type and size rules on the server.
 *
 * In memory only, capped. Loan documents are personal information under RA
 * 10173, so a file is never written to the API server's disk.
 */
const multer = require("multer");

const BUCKET = "evidence";
// DEP1 (28 Nov): the cap is a setting. Vercel Functions accept request bodies up to
// 4.5 MB, so a Vercel deployment sets UPLOAD_MAX_MB=4 (a form upload adds overhead).
const MAX_MB = Math.max(1, Math.min(8, Number(process.env.UPLOAD_MAX_MB) || 8));
const MAX_BYTES = MAX_MB * 1024 * 1024;
const ALLOWED = /^(image\/(jpe?g|png|webp)|application\/pdf)$/;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES },
  fileFilter: (_req, file, cb) =>
    ALLOWED.test(file.mimetype) ? cb(null, true) : cb(new Error("Only JPG, PNG, WebP or PDF files can be attached.")),
});

/**
 * Multer 2.x surfaces upload failures as MulterError rather than a generic
 * Error. Without this they reach the error handler as a 500, so a file that is
 * simply too large reads as a server fault — and the message a user needs
 * ("under 8MB") never reaches them.
 */
const handleUpload = (field) => (req, res, next) =>
  upload.single(field)(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: `That file is larger than ${MAX_MB}MB. Photograph the document at a lower resolution.` });
    }
    if (err.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(422).json({ error: `Expected the file in a field named "${field}".` });
    }
    return res.status(422).json({ error: err.message || "That file could not be accepted." });
  });

const extensionFor = (mime) => ({ "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png", "image/webp": ".webp", "application/pdf": ".pdf" }[mime] || "");

module.exports = { BUCKET, MAX_BYTES, handleUpload, extensionFor };
