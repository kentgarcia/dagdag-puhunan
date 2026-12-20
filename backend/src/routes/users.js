"use strict";
/**
 * Accounts and reference numbers.
 *
 * Creating an account is two writes that must both succeed: a credential in
 * Supabase Auth and a row in `users` linked by auth_uid. An account with only
 * one of those exists and cannot sign in, which is the single most reported
 * fault in this project's history. The order below — Auth first, row second,
 * Auth user deleted if the row fails — makes that state unreachable.
 */
const express = require("express");
const crypto = require("crypto");
const { admin, unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const PIN = require("../lib/pin");
const { statusChange } = require("../lib/accountStatus");
const { notify } = require("../lib/notify");
const mail = require("../lib/mail");

const router = express.Router();
router.use(authenticate);

// A councilor is a seeded, deliberate act — nothing mints one through the API.
const ASSIGNABLE = ["lgu_admin", "coop_officer", "msme_borrower"];

/**
 * PATCH /api/users/me/theme — the signed-in person's own appearance (017).
 * No capability is needed: it is a personal setting, and the update runs as the
 * person (req.db), so the users_self_update policy confines it to their own row.
 */
const THEMES = ["system", "light", "dark"];
router.patch("/me/theme", asyncRoute(async (req, res) => {
  const theme = req.body?.theme;
  if (!THEMES.includes(theme)) return res.status(422).json({ error: "Choose Light, Dark or Match my device." });
  const { data, error } = await req.db.from("users").update({ theme }).eq("id", req.user.id).select("id, theme");
  if (error) return res.status(400).json({ error: "Your appearance could not be saved." });
  if (!data || !data.length) return res.status(403).json({ error: "Your appearance could not be saved." });
  res.json({ ok: true, theme: data[0].theme });
}));

/** GET /api/users */
router.get("/", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { data } = await req.db.from("users")
    .select("id, full_name, username, email, role, status, office, cooperative, last_login_at, created_at")
    .order("created_at", { ascending: false });
  res.json({ data: data || [] });
}));

/** POST /api/users — creates the credential and the record together. */
router.post("/", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { full_name, username, email, role, office, cooperative } = req.body || {};
  if (!full_name || !username || !role) {
    return res.status(422).json({ error: "Name, username and role are required." });
  }
  if (!ASSIGNABLE.includes(role)) {
    await audit.refused(req, { module: "User Management", action: `Attempted to create a ${role}`, record: username });
    return res.status(403).json({ error: `Accounts with the role "${role}" cannot be created here.` });
  }

  const db = admin();
  const addr = (email || `${username}@dagdagpuhunan.local`).toLowerCase();
  const { data: clash } = await db.from("users")
    .select("id").or(`username.eq.${username.toLowerCase()},email.eq.${addr}`).maybeSingle();
  if (clash) return res.status(409).json({ error: "An account already uses that username or email." });

  // Generated, not chosen: an officer inventing passwords for other people
  // produces predictable ones. Handed over once and changed on first sign-in.
  const tempPassword = crypto.randomBytes(9).toString("base64url").slice(0, 12) + "@1";

  const { data: made, error: authErr } = await db.auth.admin.createUser({
    email: addr, password: tempPassword, email_confirm: true,
    user_metadata: { full_name, role },
  });
  if (authErr) return res.status(400).json({ error: "That account could not be created." });

  try {
    const user = unwrap(await db.from("users").insert({
      full_name, username: username.toLowerCase(), email: addr, role,
      office: office ?? null, cooperative: cooperative ?? null,
      // REV-P14 · H5: staff accounts from anyone but the System Administrator wait.
      status: (req.user.role === "super_admin" || role === "msme_borrower") ? "Active" : "Pending",
      auth_uid: made.user.id,
      password_hash: "managed-by-supabase-auth", password_salt: "managed-by-supabase-auth",
      must_change_password: true, created_by: req.user.full_name,
    }).select().single(), "create user");

    await audit.record(req, { module: "User Management", action: `Created a ${role} account`,
                              record: user.username, updatedValue: full_name });
    // The password is returned once, for handover, and never stored in readable form.
    res.status(201).json({ data: user, temporary_password: tempPassword });
  } catch (err) {
    // Roll back the credential so a half-made account cannot survive.
    await db.auth.admin.deleteUser(made.user.id);
    throw err;
  }
}));

/** PATCH /api/users/:id/decision — REV-P14: approve (Active) or decline (Suspended) a pending account. */
router.patch("/:id/decision", requireCap("user.approve"), asyncRoute(async (req, res) => {
  const approve = req.body?.approve === true;
  const before = unwrap(await req.db.from("users").select("*").eq("id", req.params.id).single(), "read");
  if (before.status !== "Pending") {
    return res.status(409).json({ error: "Only an account waiting for approval can be approved or declined." });
  }
  const status = approve ? "Active" : "Suspended";
  const data = unwrap(await req.db.from("users")
    .update({ status }).eq("id", req.params.id).select().single(), "decision");
  await audit.record(req, { module: "User Management", action: `${approve ? "Approved" : "Declined"} a ${before.role} account`,
                            record: data.username, previousValue: "Pending", updatedValue: status });
  res.json({ data });
}));

/**
 * PATCH /api/users/:id/status — deactivate or restore. Accounts are never deleted.
 * U4 (27 Nov): { status, reason, note, from }. Activating or deactivating needs a
 * reason from the list and an explanation; both go into the audit record, which
 * cannot be edited or deleted. `from` is the status the administrator saw: if the
 * account changed in the meantime the request is refused (409), and the update
 * itself only applies while the status is still the one read, so two changes made
 * at the same moment cannot both pass. "Suspended" stays System Administrator only.
 */
router.patch("/:id/status", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { status, from } = req.body || {};
  if (!["Active", "Inactive", "Suspended"].includes(status)) {
    return res.status(422).json({ error: "Status must be Active, Inactive or Suspended." });
  }
  const why = status === "Suspended" ? { ok: true, text: String(req.body?.note || "").trim() || "Suspended by the System Administrator" }
                                     : statusChange({ to: status, reason: req.body?.reason, note: req.body?.note });
  if (!why.ok) return res.status(422).json({ error: why.error });
  const before = unwrap(await req.db.from("users").select("*").eq("id", req.params.id).single(), "read");

  // REV-P14: a pending account is decided through /decision, never toggled; the
  // System Administrator's row and suspended accounts answer only to that role.
  // RLS (004) enforces the same rules; these return a readable reason first.
  if (before.status === "Pending") {
    return res.status(409).json({ error: "This account is waiting for the System Administrator's approval." });
  }
  if ((before.role === "super_admin" || before.status === "Suspended" || status === "Suspended")
      && req.user.role !== "super_admin") {
    return res.status(403).json({ error: "Only the System Administrator can change this account." });
  }

  // Locking yourself out is not a permission question, it is a mistake.
  if (before.id === req.user.id && status !== "Active") {
    return res.status(409).json({ error: "You cannot deactivate your own account." });
  }
  if ((from && from !== before.status) || before.status === status) {
    return res.status(409).json({ error: `This account is already ${before.status}. Reload the list to see the latest change.` });
  }

  const was = before.status;   // kept before the write
  const upd = await req.db.from("users").update({ status }).eq("id", req.params.id).eq("status", was).select();
  const data = unwrap(upd, "update");
  if (!data || !data.length) {
    return res.status(409).json({ error: "Someone else changed this account just now. Reload the list to see the latest change." });
  }
  const verb = status === "Active" ? "Reactivated" : status === "Inactive" ? "Deactivated" : "Suspended";
  await audit.record(req, { module: "User Management", action: `${verb} user account — reason: ${why.text}`,
                            record: data[0].username, previousValue: was, updatedValue: status });
  // U5: the administrators are told in the app, and the person by email. A failure never undoes the change.
  await notify(req, { roles: ["super_admin", "lgu_admin"], title: `Account ${verb.toLowerCase()}`,
                      message: `${data[0].full_name || data[0].username} (${before.role}): ${why.text}`, module: "settings",
                      recordLabel: data[0].username });
  if (data[0].email && status !== "Suspended") {
    try {
      await mail.send({ to: data[0].email, log: req.log,
        subject: status === "Active" ? "Your Dagdag Puhunan account is active again" : "Your Dagdag Puhunan account was deactivated",
        text: `${status === "Active" ? "Your account has been reactivated" : "Your account has been deactivated"} by the program administrator.\nReason: ${why.text}\nYour records are kept. For questions, contact the program office.` });
    } catch (err) { req.log?.error({ err: err.message }, "status notice email failed"); }
  }
  res.json({ data: data[0] });
}));

/**
 * POST /api/users/:id/reset-pin — P-A (020): clears a staff member's sign-in PIN
 * so they choose a new one at their next sign-in. The PIN itself is never shown
 * or chosen by the administrator. Same guards as the status change: the System
 * Administrator's account answers only to that role, and no one resets their own.
 */
router.post("/:id/reset-pin", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const target = unwrap(await req.db.from("users").select("id, username, role, status").eq("id", req.params.id).single(), "read");
  if (!PIN.needsPin(target)) return res.status(409).json({ error: "This account does not use a PIN." });
  if (target.role === "super_admin" && req.user.role !== "super_admin") {
    return res.status(403).json({ error: "Only the System Administrator can change this account." });
  }
  if (target.id === req.user.id) return res.status(409).json({ error: "You cannot reset your own PIN. Ask another administrator." });
  const { data: gone, error } = await admin().from("user_pins").delete().eq("user_id", target.id).select("user_id");
  if (error) return res.status(PIN.isMissingTable(error) ? 503 : 400).json({ error: PIN.isMissingTable(error) ? PIN.MISSING_TABLE : "The PIN could not be reset." });
  await audit.record(req, { module: "User Management", action: "Reset sign-in PIN (a new one is chosen at the next sign-in)", record: target.username });
  res.json({ ok: true, had_pin: !!(gone && gone.length) });
}));

/** POST /api/users/references — issue a registration code. */
router.post("/references", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { issued_to_name, role = "msme_borrower", application_ref } = req.body || {};
  if (!issued_to_name) return res.status(422).json({ error: "A name is required." });

  const code = `SP-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 899999))}`;
  const data = unwrap(await req.db.from("reference_numbers").insert({
    code, issued_to_name, role, issued_by: req.user.full_name,
    issued_by_role: req.user.role,   // REV-P14: registration reads this to decide Pending
    application_ref: application_ref ?? null, status: "Available",
  }).select().single(), "issue reference");

  await audit.record(req, { module: "User Management", action: "Issued a registration reference",
                            record: code, updatedValue: issued_to_name });
  res.status(201).json({ data });
}));

/** GET /api/users/references */
router.get("/references", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const { data } = await req.db.from("reference_numbers")
    .select("*").order("issued_at", { ascending: false });
  res.json({ data: data || [] });
}));

/** PATCH /api/users/references/:code/revoke */
router.patch("/references/:code/revoke", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const ref = unwrap(await req.db.from("reference_numbers")
    .select("*").eq("code", req.params.code).single(), "read");
  if (ref.status === "Consumed") {
    return res.status(409).json({ error: "That reference has already been used to register." });
  }
  const data = unwrap(await req.db.from("reference_numbers")
    .update({ status: "Revoked" }).eq("code", ref.code).select().single(), "revoke");
  await audit.record(req, { module: "User Management", action: "Revoked a registration reference",
                            record: ref.code, previousValue: ref.status, updatedValue: "Revoked" });
  res.json({ data });
}));

module.exports = router;
