"use strict";
/**
 * Edit requests on locked application files (revision items 5.1, 5.2).
 *
 * A file is locked once the application is Approved, Released, Active or
 * Overdue. The Coop Officer asks to change it; only the approving officer (LGU
 * Admin, app.approve) decides. An approval opens the file to that officer alone
 * for 24 hours. The rules are the database's (migration 011): every call here
 * goes through the caller's own client, so the guard trigger decides again and
 * the trail of changes is written by the database, not by this server.
 */
const express = require("express");
const { unwrap, admin } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { validate, schemas } = require("../middleware/validate");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");

const router = express.Router();
router.use(authenticate);

/** GET /api/edit-requests?application_ref=DP-2026-0001 — requests with their change trail. Program staff only. */
router.get("/", requireCap("view.program"), asyncRoute(async (req, res) => {
  let q = req.db.from("edit_requests").select("*, changes:edit_request_changes(occurred_at, actor, what)")
    .order("requested_at", { ascending: false });
  if (req.query.application_ref) q = q.eq("application_ref", String(req.query.application_ref));
  if (req.query.status) q = q.eq("status", String(req.query.status));
  const rows = unwrap(await q, "list edit requests") || [];
  // Names, not ids, for the screen: who asked and who decided (staff may not
  // read the users table itself, so only these two names are looked up).
  const ids = [...new Set(rows.flatMap((r) => [r.requested_by, r.decided_by]).filter((x) => x != null))];
  const names = {};
  if (ids.length) {
    const { data: us } = await admin().from("users").select("id, full_name, role").in("id", ids);
    for (const u of us || []) names[u.id] = { name: u.full_name, role: u.role };
  }
  res.json({ data: rows.map((r) => ({ ...r, requested_by_name: names[r.requested_by]?.name || null, requested_by_role: names[r.requested_by]?.role || null,
                                       decided_by_name: names[r.decided_by]?.name || null })) });
}));

/** POST /api/edit-requests — { application_ref, reason }. The officer who keeps the file. */
router.post("/", requireCap("app.verify", "app.ci"), validate(schemas.editRequest), asyncRoute(async (req, res) => {
  const { application_ref, reason } = req.body;
  // requested_by is set by the database from the session; the value sent is ignored.
  const data = unwrap(await req.db.from("edit_requests")
    .insert({ application_ref, reason, requested_by: req.user.id }).select().single(), "file edit request");
  await audit.record(req, { module: "Applications", action: `Requested edit of a locked file (${data.code})`,
                            record: application_ref, updatedValue: reason });
  res.status(201).json({ data });
}));

/** PATCH /api/edit-requests/:id/decision — { approve: boolean, note?: string }. Approving officer only. */
router.patch("/:id/decision", requireCap("app.approve"), validate(schemas.editDecision), asyncRoute(async (req, res) => {
  const { approve, note } = req.body;
  const data = unwrap(await req.db.from("edit_requests")
    .update({ status: approve ? "Approved" : "Denied", decision_note: note || "" })
    .eq("id", Number(req.params.id)).eq("status", "Pending").select().maybeSingle(), "decide edit request");
  if (!data) return res.status(409).json({ error: "This request was not found or has already been decided." });
  await audit.record(req, { module: "Applications", action: `${approve ? "Approved" : "Denied"} edit request ${data.code}`,
                            record: data.application_ref, updatedValue: note || "" });
  res.json({ data });
}));

/** PATCH /api/edit-requests/:id/close — the requester finishes; the approving officer revokes. */
router.patch("/:id/close", requireCap("app.verify", "app.ci", "app.approve"), asyncRoute(async (req, res) => {
  const status = req.user.role === "lgu_admin" ? "Revoked" : "Completed";
  const data = unwrap(await req.db.from("edit_requests").update({ status })
    .eq("id", Number(req.params.id)).eq("status", "Approved").select().maybeSingle(), "close edit request");
  if (!data) return res.status(409).json({ error: "This request is not open." });
  await audit.record(req, { module: "Applications", action: `${status === "Revoked" ? "Revoked" : "Finished"} edit request ${data.code}`,
                            record: data.application_ref });
  res.json({ data });
}));

module.exports = router;
