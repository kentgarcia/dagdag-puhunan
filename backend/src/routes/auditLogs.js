"use strict";
/**
 * The activity log (IMP-03). Read through the caller's session, so the
 * database's audit_read policy decides who sees it; the chain check is
 * migration 013's verify_audit_chain().
 */
const express = require("express");
const { unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");

const router = express.Router();
router.use(authenticate);

/** GET /api/audit-logs?limit=&module=&source= */
router.get("/", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
  let q = req.db.from("audit_logs").select("*").order("occurred_at", { ascending: false }).limit(limit);
  if (req.query.module) q = q.eq("module", String(req.query.module));
  if (["api", "database"].includes(req.query.source)) q = q.eq("source", req.query.source);
  res.json({ data: unwrap(await q, "read activity log") || [] });
}));

/** GET /api/audit-logs/verify — is the chain intact? */
router.get("/verify", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const rows = unwrap(await req.db.rpc("verify_audit_chain"), "check activity log");
  res.json({ data: Array.isArray(rows) ? rows[0] : rows });
}));

module.exports = router;
