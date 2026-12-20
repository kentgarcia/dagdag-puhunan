"use strict";
/** GET /api/captcha/challenge: the puzzle the visitor's browser solves when they tick the box. */
const express = require("express");
const rateLimit = require("express-rate-limit");
const { newChallenge, disabled } = require("../lib/captcha");
const { asyncRoute } = require("../middleware/error");

const router = express.Router();

// Making a challenge costs the server a little work, and a bot could ask for
// thousands. A person needs one per form.
router.use(rateLimit({ windowMs: 60_000, max: 40, standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many requests. Please wait a minute." } }));

router.get("/challenge", asyncRoute(async (_req, res) => {
  if (disabled()) return res.status(404).json({ error: "The human check is switched off." });
  res.set("Cache-Control", "no-store");
  res.json(await newChallenge());
}));

module.exports = router;
