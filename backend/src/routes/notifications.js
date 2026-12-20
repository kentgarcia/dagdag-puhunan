"use strict";
/**
 * Notifications.
 *
 * A null user_id is a broadcast to all staff. N1 (28 Nov): staff only. A borrower
 * reads and clears only notices addressed to them (see readScope).
 * Read state is per user, so
 * marking one read is an update to that row for that reader only — a shared
 * flag would let one officer's reading hide an item from everyone.
 */
const express = require("express");
const { unwrap } = require("../lib/db");
const { authenticate } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const { readScope } = require("../lib/notifyScope");

const router = express.Router();
router.use(authenticate);

/** GET /api/notifications */
router.get("/", asyncRoute(async (req, res) => {
  const { data } = await req.db.from("notifications")
    .select("*")
    .or(readScope(req.user))
    .order("created_at", { ascending: false })
    .limit(Number(req.query.limit || 50));
  const rows = data || [];
  res.json({ data: rows, unread: rows.filter((n) => !n.read_at).length });
}));

/** PATCH /api/notifications/:id/read */
router.patch("/:id/read", asyncRoute(async (req, res) => {
  const data = unwrap(await req.db.from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", req.params.id).select().single(), "mark read");
  res.json({ data });
}));

/** PATCH /api/notifications/read-all */
router.patch("/read-all", asyncRoute(async (req, res) => {
  const { error } = await req.db.from("notifications")
    .update({ read_at: new Date().toISOString() })
    .or(readScope(req.user))
    .is("read_at", null);
  if (error) throw error;
  res.json({ ok: true });
}));

module.exports = router;
