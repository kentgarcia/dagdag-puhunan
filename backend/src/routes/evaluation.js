"use strict";
/**
 * ISO/IEC 25010 evaluation kit (P6 light, migration 016).
 * Answers are written through the respondent's own session, so 016's access
 * rules hold: each person answers only as themselves, in their own role.
 */
const express = require("express");
const { unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const evaluation = require("../lib/evaluation");
const timings = require("../lib/timings");

const router = express.Router();
router.use(authenticate);
const BY_CODE = Object.fromEntries(evaluation.EVAL_ITEMS.map((i) => [i.code, i]));

/** GET /api/evaluation/items — the questionnaire and its scale. */
router.get("/items", (_req, res) => res.json({ data: { items: evaluation.EVAL_ITEMS, scale: evaluation.SCALE } }));

/** GET /api/evaluation/mine — the signed-in person's own answers. */
router.get("/mine", asyncRoute(async (req, res) => {
  const rows = unwrap(await req.db.from("eval_responses").select("item_code, score, comment, updated_at").eq("user_id", req.user.id), "read answers");
  res.json({ data: rows || [] });
}));

/** POST /api/evaluation — { answers: [{ item_code, score, comment? }] }. Answering again changes the answer. */
router.post("/", asyncRoute(async (req, res) => {
  const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
  if (!answers.length) return res.status(422).json({ error: "Answer at least one statement." });
  if (answers.length > evaluation.EVAL_ITEMS.length) return res.status(422).json({ error: "Too many answers." });
  const rows = [];
  for (const a of answers) {
    const item = BY_CODE[a?.item_code];
    const score = Number(a?.score);
    if (!item) return res.status(422).json({ error: `Unknown statement ${String(a?.item_code).slice(0, 10)}.` });
    if (!Number.isInteger(score) || score < 1 || score > 5) return res.status(422).json({ error: `Rate ${item.code} from 1 to 5.` });
    const comment = a.comment == null ? null : String(a.comment).trim().slice(0, 500) || null;
    rows.push({ user_id: req.user.id, role: req.user.role, characteristic: item.characteristic, item_code: item.code, score, comment,
                updated_at: new Date().toISOString() });
  }
  const { error } = await req.db.from("eval_responses").upsert(rows, { onConflict: "user_id,item_code" });
  if (error) return res.status(error.code === "42501" ? 403 : 409).json({ error: error.message });
  await audit.record(req, { module: "Evaluation", action: `Answered the ISO/IEC 25010 evaluation (${rows.length} statements)` });
  res.status(201).json({ data: { saved: rows.length } });
}));

/** GET /api/evaluation/results — statistics per characteristic, item and role. */
router.get("/results", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const rows = unwrap(await req.db.from("eval_responses").select("user_id, role, item_code, score"), "read answers") || [];
  res.json({ data: evaluation.summarize(rows) });
}));

/** GET /api/evaluation/performance — recent API response times (kept in memory). */
router.get("/performance", requireCap("user.manage"), (_req, res) => res.json({ data: timings.summary() }));

module.exports = router;
