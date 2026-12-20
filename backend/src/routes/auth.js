"use strict";
/**
 * Authentication.
 *
 * Sign-in, registration against an issued reference, and password reset.
 * Passwords are never compared here: Supabase Auth holds the credential and
 * does the comparison server-side. The prototype's client-side PBKDF2 was a
 * demonstration of the scheme, never a control, and it does not survive into
 * the API.
 */
const express = require("express");
const { limiter } = require("../lib/limiterStore");
const crypto = require("crypto");
const { forUser, admin, unwrap, actorStore } = require("../lib/db");
const { validate, schemas } = require("../middleware/validate");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const mail = require("../lib/mail");

const settings = require("../lib/settings");
const PIN = require("../lib/pin");
const { requireCaptcha, issuePass } = require("../lib/captcha");
const { authenticate } = require("../middleware/auth");

const router = express.Router();

// Brute force is a volume problem, so the answer is a volume limit. Keyed on IP
// and identifier together: limiting by IP alone lets one attacker work through
// many accounts, and by account alone lets a botnet lock a user out.
//
// The counters are kept in the database (lib/limiterStore.js), so they are the same on every
// server instance and survive a restart. Each limiter has its own bucket name.
const signInLimiter = limiter("signin", {
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.MAX_LOGIN_ATTEMPTS || 5),
  // P-A: a staff sign-in is two requests (password, then PIN), so only refused
  // attempts are counted; five wrong passwords or PINs still lock for 15 minutes.
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.ip}:${(req.body?.identifier || "").toLowerCase()}`,
  message: { error: "Too many sign-in attempts. Please wait 15 minutes." },
});

// Asking for a reset code and using one are separate buckets: an office behind one shared
// address should not lose its resets because someone else asked for a code. Each is limited
// per address+account, and per address overall.
const idOf = (req) => String(req.body?.identifier || "").trim().toLowerCase();
const forgotLimiter = limiter("forgot", { windowMs: 60 * 60 * 1000, max: 5,
  keyGenerator: (req) => `${req.ip}:${idOf(req)}`, message: { error: "Too many reset requests for this account. Please wait an hour." } });
const forgotIpLimiter = limiter("forgot-ip", { windowMs: 60 * 60 * 1000, max: 30,
  keyGenerator: (req) => req.ip, message: { error: "Too many reset requests from this network. Please wait an hour." } });
const resetLimiter = limiter("reset", { windowMs: 60 * 60 * 1000, max: 10,
  keyGenerator: (req) => `${req.ip}:${idOf(req)}`, message: { error: "Too many attempts. Please wait an hour." } });
const resetIpLimiter = limiter("reset-ip", { windowMs: 60 * 60 * 1000, max: 60,
  keyGenerator: (req) => req.ip, message: { error: "Too many attempts from this network. Please wait an hour." } });
// A reset code is six digits, so it also has its own count of wrong tries (below).
const RESET_CODE_TRIES = Number(process.env.RESET_CODE_TRIES || 5);

/** POST /api/auth/sign-in */
router.post("/sign-in", requireCaptcha, signInLimiter, asyncRoute(async (req, res) => {
  const { identifier, password } = req.body || {};
  if (!identifier || !password) return res.status(422).json({ error: "Enter your username or email and password." });

  // Either identifier is accepted; staff rarely remember which the office used.
  const { data: profile } = await admin().from("users")
    .select("*")
    .or(`username.eq.${identifier.toLowerCase()},email.eq.${identifier.toLowerCase()}`)
    .maybeSingle();

  // One message for both causes, so the form cannot be used to discover which
  // accounts exist.
  const deny = () => res.status(401).json({ error: "Incorrect username or password." });
  if (!profile) return deny();

  const { data, error } = await forUser().auth.signInWithPassword({
    email: profile.email, password,
  });
  if (error || !data?.session) {
    await audit.failed(req, { module: "Authentication", action: "Failed sign-in",
                              record: profile.username, actorName: profile.full_name });
    return deny();
  }
  if (profile.status !== "Active") {
    // REV-P14 · H9: waiting for approval is not the same as deactivated.
    return res.status(403).json({ error: profile.status === "Pending"
      ? "This account is waiting for the System Administrator's approval. You can sign in once it is approved."
      : "This account is deactivated. Please contact the LGU office." });
  }

  // R1: checked after the password and the account's own status, so only the
  // account holder learns it, and a deactivated borrower is still told so.
  const blocked = await settings.borrowerBlocked(profile);
  if (blocked) {
    await audit.refused(req, { module: "Authentication", action: "Borrower sign-in while online accounts are off",
                               record: profile.username, actorName: profile.full_name });
    // The session Supabase just issued is ended, so no usable token is left behind.
    await admin().auth.admin.signOut(data.session.access_token).catch(() => {});
    return res.status(403).json({ error: blocked, code: "borrower_accounts_off" });
  }

  // P-A (020): staff accounts pass a second check, their own 6-digit PIN. Until
  // it passes, no session is handed over: the one Supabase just issued is ended.
  // The client sends the password again with the PIN (it still holds it in the
  // form), so nothing half-signed-in is kept on the server.
  if (PIN.needsPin(profile)) {
    // "local": end only the session this request just created. The default scope is
    // "global", which would also end the person's other open sessions (another tab,
    // or the session being unlocked at the idle-screen lock).
    const end = () => admin().auth.admin.signOut(data.session.access_token, "local").catch(() => {});
    const { pin, new_pin } = req.body || {};
    const got = await admin().from("user_pins").select("*").eq("user_id", profile.id).maybeSingle();
    if (got.error) {
      // Fail closed, but say why: without the table no PIN can be checked.
      await end();
      req.log?.error?.({ err: got.error }, "user_pins read failed");
      return res.status(503).json({ error: PIN.isMissingTable(got.error) ? PIN.MISSING_TABLE : "Your PIN could not be checked right now. Please try again." });
    }
    const row = got.data;
    if (!row) {
      if (!new_pin) { await end(); return res.json({ pin_required: "set", human_pass: issuePass(identifier) }); }
      const why = PIN.problem(new_pin);
      if (why) { await end(); return res.status(422).json({ error: why, pin_required: "set" }); }
      const { error: e1 } = await admin().from("user_pins").insert({ user_id: profile.id, pin_hash: await PIN.hash(new_pin) });
      if (e1) { await end(); return res.status(400).json({ error: "Your PIN could not be saved. Please try again.", pin_required: "set" }); }
      req.user = profile;
      await audit.record(req, { module: "Authentication", action: "Set sign-in PIN", record: profile.username });
    } else {
      if (!pin && !PIN.lockedFor(row)) { await end(); return res.json({ pin_required: "enter", human_pass: issuePass(identifier) }); }
      const r = await PIN.check(row, pin);
      if (r.update) await admin().from("user_pins").update(r.update).eq("user_id", profile.id);
      if (!r.ok) {
        await end();
        if (!r.locked || r.update) {   // a wrong PIN, or the one that set the lock
          await audit.failed(req, { module: "Authentication", action: r.locked ? "Sign-in PIN locked (too many wrong PINs)" : "Wrong sign-in PIN",
                                    record: profile.username, actorName: profile.full_name });
        }
        return res.status(r.status).json({ error: r.error, pin_required: "enter", tries_left: r.triesLeft });
      }
    }
  }

  await actorStore.run({ actorId: profile.id }, () =>
    admin().from("users").update({ last_login_at: new Date().toISOString() }).eq("id", profile.id));
  req.user = profile;
  await audit.record(req, { module: "Authentication", action: "Signed in", record: profile.username });

  res.json({
    session: { access_token: data.session.access_token, expires_at: data.session.expires_at },
    user: {
      id: profile.id, full_name: profile.full_name, username: profile.username,
      role: profile.role, must_change_password: profile.must_change_password,
      theme: profile.theme || "system",   // 017: the person's saved appearance
    },
  });
}));

/** POST /api/auth/register — redeems a reference number issued on approval. */
router.post("/register", requireCaptcha, validate(schemas.registration), asyncRoute(async (req, res) => {
  const { code, full_name, username, password } = req.body;
  const db = admin();   // the registrant has no session yet, by definition

  // Accept either identifier the applicant might hold: the registration code
  // issued on approval, or the loan reference printed on their application.
  // Requiring a code they were never clearly told about is what made this fail
  // in the field.
  const { data: ref } = await db.from("reference_numbers")
    .select("*").ilike("code", code).maybeSingle();

  let issuedTo = null, applicationRef = null;
  if (ref) {
    if (ref.status === "Consumed") return res.status(409).json({ error: "That reference number has already been used." });
    if (ref.status === "Revoked")  return res.status(403).json({ error: "That reference number has been revoked." });
    issuedTo = ref.issued_to_name; applicationRef = ref.application_ref;
  } else {
    const { data: app } = await db.from("loan_applications")
      .select("ref, full_name, status, borrower_user_id").ilike("ref", code).maybeSingle();
    if (!app) return res.status(404).json({ error: "That reference number does not match any record at this office." });
    if (!["Approved", "Released", "Active", "Overdue", "Closed"].includes(app.status)) {
      return res.status(403).json({ error: `Application ${app.ref} has not been approved yet.` });
    }
    issuedTo = app.full_name; applicationRef = app.ref;
  }

  // R1: no borrower account is created while borrower online accounts are off.
  // Staff codes are unaffected.
  if ((ref?.role || "msme_borrower") === "msme_borrower") {
    const s = await settings.get();
    if (!s.borrower_accounts_enabled) {
      await audit.refused(req, { module: "Registration", action: "Borrower registration while online accounts are off",
                                 record: code, actorName: String(full_name || "") });
      return res.status(403).json({ error: settings.offMessage(s), code: "borrower_accounts_off" });
    }
  }
  // R1: a login added later links to the existing record. If that record already
  // has a login, a second account would be a duplicate borrower, so it is refused
  // before anything is created.
  if (applicationRef) {
    const { data: linked } = await db.from("loan_applications")
      .select("borrower_user_id").eq("ref", applicationRef).maybeSingle();
    if (linked?.borrower_user_id != null) {
      return res.status(409).json({ error: "An account already exists for this applicant. Use Forgot password if you cannot sign in." });
    }
  }

  // Item 7: same rule as the browser. Full stops, capitals and accents ("Niño" typed
  // as "Nino") do not change who the name belongs to; anything else is refused.
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\./g, " ").replace(/\s+/g, " ").trim();
  if (norm(full_name) !== norm(issuedTo)) {
    await audit.refused(req, { module: "Registration", action: "Name did not match the office record",
                               record: code, actorName: full_name });
    return res.status(403).json({ error: "The name does not match the record for this reference number." });
  }

  const { data: existing } = await db.from("users")
    .select("id").or(`username.eq.${username.toLowerCase()},email.eq.${username.toLowerCase()}`).maybeSingle();
  if (existing) return res.status(409).json({ error: "An account already uses that username or email." });

  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(username);
  const email = isEmail ? username.toLowerCase() : `${username.toLowerCase()}@dagdagpuhunan.local`;

  const { data: created, error: authErr } = await db.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  if (authErr) return res.status(400).json({ error: "That account could not be created." });

  const user = unwrap(await db.from("users").insert({
    full_name: issuedTo, username: username.toLowerCase(), email,
    role: ref?.role || "msme_borrower",
    // REV-P14: a staff code not issued by the System Administrator waits for approval.
    status: ["lgu_admin", "coop_officer"].includes(ref?.role) && ref?.issued_by_role !== "super_admin"
      ? "Pending" : "Active",
    auth_uid: created.user.id, password_hash: "managed-by-supabase-auth",
    password_salt: "managed-by-supabase-auth", must_change_password: false,
    created_by: `Self-registered (${code})`,
  }).select().single(), "create user");

  if (ref) {
    await db.from("reference_numbers").update({
      status: "Consumed", consumed_at: new Date().toISOString(), consumed_by_user_id: user.id,
    }).eq("code", ref.code);
  }
  if (applicationRef) {
    await db.from("loan_applications").update({ borrower_user_id: user.id }).eq("ref", applicationRef);
  }

  req.user = user;
  await audit.record(req, { module: "Registration", action: "Registered using an issued reference",
                            record: code, updatedValue: user.username });
  res.status(201).json({ user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role } });
}));

/** POST /api/auth/forgot — always answers the same, whether or not the account exists. */
router.post("/forgot", requireCaptcha, forgotIpLimiter, forgotLimiter, asyncRoute(async (req, res) => {
  const identifier = String(req.body?.identifier || "").trim().toLowerCase();
  const minutes = Number(process.env.RESET_TOKEN_TTL_MINUTES || 15);
  const db = admin();

  const { data: user } = await db.from("users")
    .select("*").or(`username.eq.${identifier},email.eq.${identifier}`).maybeSingle();

  // R1: no reset code is issued to a borrower while the switch is off. The
  // response below stays identical, so the endpoint still reveals nothing.
  if (user && !(await settings.borrowerBlocked(user))) {
    const token = String(crypto.randomInt(100000, 999999));
    const token_hash = crypto.createHash("sha256").update(token).digest("hex");
    // Older tokens are invalidated so a reset cannot be resurrected after a
    // second request.
    await db.from("password_reset_tokens").delete().eq("user_id", user.id).is("used_at", null);
    await db.from("password_reset_tokens").insert({
      user_id: user.id, token_hash,
      expires_at: new Date(Date.now() + minutes * 60000).toISOString(),
      request_ip: req.ip,
    });
    const tpl = mail.templates.passwordReset({ token, minutes });
    await mail.send({ to: user.email, ...tpl, log: req.log });
    req.user = user;
    await audit.record(req, { module: "Authentication", action: "Requested a password reset", record: user.username });
  }

  // Identical response either way — this endpoint must not reveal who is
  // registered.
  res.json({ ok: true, message: "If that account exists, a reset code has been sent." });
}));

/** POST /api/auth/reset */
router.post("/reset", resetIpLimiter, resetLimiter, asyncRoute(async (req, res) => {
  const { identifier, token, new_password } = req.body || {};
  if (!identifier || !token || !new_password) return res.status(422).json({ error: "Missing details." });
  if (String(new_password).length < 10) return res.status(422).json({ error: "Password must be at least 10 characters." });

  const db = admin();
  const { data: user } = await db.from("users")
    .select("*").or(`username.eq.${String(identifier).toLowerCase()},email.eq.${String(identifier).toLowerCase()}`)
    .maybeSingle();
  if (!user) return res.status(400).json({ error: "That reset code is not valid for this account." });
  // R1: answered with the same words as a bad code, so the endpoint does not
  // disclose which identifiers belong to borrowers.
  if (await settings.borrowerBlocked(user)) return res.status(400).json({ error: "That reset code is not valid for this account." });

  // Every try at this account's open code is counted first, in one atomic statement, so a
  // flood of parallel guesses cannot all see "0 tries so far". After RESET_CODE_TRIES the
  // code is dead and a new one must be requested; even the right code is then refused.
  const tried = await db.rpc("reset_token_try", { p_user_id: user.id });
  if (!tried.error && tried.data !== null && Number(tried.data) > RESET_CODE_TRIES) {
    await db.from("password_reset_tokens").delete().eq("user_id", user.id).is("used_at", null);
    req.user = user;
    await audit.failed(req, { module: "Authentication", action: "Password reset code locked (too many wrong tries)", record: user.username });
    return res.status(400).json({ error: "Too many wrong codes. Ask for a new reset code." });
  }
  if (tried.error) console.warn(`[reset] attempt counter unavailable (is migration 023 applied?): ${tried.error.message}`);

  const token_hash = require("crypto").createHash("sha256").update(String(token)).digest("hex");
  const { data: row } = await db.from("password_reset_tokens")
    .select("*").eq("user_id", user.id).eq("token_hash", token_hash).maybeSingle();

  if (!row) return res.status(400).json({ error: "That reset code is not valid for this account." });
  if (row.used_at) return res.status(400).json({ error: "That reset code has already been used." });
  if (new Date(row.expires_at) < new Date()) return res.status(400).json({ error: "That reset code has expired." });

  const { error } = await db.auth.admin.updateUserById(user.auth_uid, { password: new_password });
  if (error) return res.status(400).json({ error: "The password could not be updated." });

  await db.from("password_reset_tokens").update({ used_at: new Date().toISOString() }).eq("id", row.id);
  await db.from("users").update({ must_change_password: false }).eq("id", user.id);

  req.user = user;
  await audit.record(req, { module: "Authentication", action: "Completed a password reset", record: user.username });
  res.json({ ok: true });
}));

// The same five rules the screens show (PASSWORD_RULES in the frontend).
const STRONG = [/.{10,}/, /[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9]/];
const changeLimiter = limiter("change", { windowMs: 15 * 60 * 1000, max: 5,
  keyGenerator: (req) => `${req.ip}:change`, message: { error: "Too many attempts. Please wait 15 minutes." } });

/**
 * POST /api/auth/change-password — { current_password, new_password }.
 * For a signed-in account, and the only route open to an account that must
 * replace a temporary password. The current password is checked by Supabase
 * Auth, never compared here.
 */
/**
 * POST /api/auth/pin/check — P-A: unlocks the idle-screen lock with the PIN.
 * The session is still valid while the screen is locked; this only confirms the
 * person at the keyboard. Wrong PINs count toward the same 15-minute lock.
 */
const pinCheckLimiter = limiter("pin-check", { windowMs: 15 * 60 * 1000, max: 10,
  skipSuccessfulRequests: true, keyGenerator: (req) => `pin:${req.ip}:${req.headers.authorization || ""}`,
  message: { error: "Too many attempts. Please wait 15 minutes." } });
router.post("/pin/check", pinCheckLimiter, authenticate, asyncRoute(async (req, res) => {
  if (!PIN.needsPin(req.user)) return res.status(409).json({ error: "This account does not use a PIN. Use your password." });
  const got = await admin().from("user_pins").select("*").eq("user_id", req.user.id).maybeSingle();
  if (got.error) return res.status(503).json({ error: PIN.isMissingTable(got.error) ? PIN.MISSING_TABLE : "Your PIN could not be checked right now. Use your password." });
  const row = got.data;
  if (!row) return res.status(409).json({ error: "No PIN is set for this account. Use your password." });
  const r = await PIN.check(row, req.body?.pin);
  if (r.update) await admin().from("user_pins").update(r.update).eq("user_id", req.user.id);
  if (!r.ok) {
    if (!r.locked || r.update) await audit.failed(req, { module: "Authentication", action: r.locked ? "Sign-in PIN locked (too many wrong PINs)" : "Wrong PIN at the session lock", record: req.user.username });
    // 400, not 401: the session itself is still valid, and the app treats a 401
    // on a signed-in request as "session ended".
    return res.status(r.status === 401 ? 400 : r.status).json({ error: r.error, tries_left: r.triesLeft });
  }
  res.json({ ok: true });
}));

/**
 * POST /api/auth/pin/change — PIN v2 (26 Nov): a signed-in staff member changes
 * their own PIN after re-entering the current one. A wrong current PIN counts
 * toward the same 15-minute lock. 400 (not 401) for a wrong PIN, so the app does
 * not treat it as "session ended".
 */
router.post("/pin/change", pinCheckLimiter, authenticate, asyncRoute(async (req, res) => {
  if (!PIN.needsPin(req.user)) return res.status(409).json({ error: "This account does not use a PIN." });
  const { current_pin, new_pin } = req.body || {};
  const got = await admin().from("user_pins").select("*").eq("user_id", req.user.id).maybeSingle();
  if (got.error) return res.status(503).json({ error: PIN.isMissingTable(got.error) ? PIN.MISSING_TABLE : "Your PIN could not be checked right now. Please try again." });
  if (!got.data) return res.status(409).json({ error: "No PIN is set for this account. You will choose one at your next sign-in." });
  const why = PIN.problem(new_pin);
  if (why) return res.status(422).json({ error: why });
  const r = await PIN.check(got.data, current_pin);
  if (r.update && !r.ok) await admin().from("user_pins").update(r.update).eq("user_id", req.user.id);
  if (!r.ok) {
    if (!r.locked || r.update) await audit.failed(req, { module: "Authentication", action: r.locked ? "Sign-in PIN locked (too many wrong PINs)" : "Wrong current PIN when changing the PIN", record: req.user.username });
    return res.status(r.status === 401 ? 400 : r.status).json({ error: r.error.replace(/^Incorrect PIN\./, "Your current PIN is not correct."), tries_left: r.triesLeft });
  }
  const { error } = await admin().from("user_pins").update({ pin_hash: await PIN.hash(new_pin), set_at: new Date().toISOString(), failed_count: 0, locked_until: null }).eq("user_id", req.user.id);
  if (error) return res.status(400).json({ error: "Your new PIN could not be saved. Please try again." });
  await audit.record(req, { module: "Authentication", action: "Changed sign-in PIN", record: req.user.username });
  res.json({ ok: true });
}));

// ─── F1 · Forgot your PIN? (26 Nov, migration 021) ───────────────────────────
// Staff who forgot their PIN re-enter the password (they just passed it at sign-in),
// get a 6-digit code by email, and set a new PIN with it. No session is issued here:
// afterwards they sign in again with the password and the new PIN.
const PIN_CODE_MINUTES = 5, PIN_CODE_RESEND_S = 60, PIN_CODE_TRIES = 5;
const pinCodeHash = (code) => crypto.createHash("sha256").update(String(code)).digest("hex");
const pinRecoverLimiter = limiter("pin-recover", { windowMs: 15 * 60 * 1000, max: 20,
  keyGenerator: (req) => `pinrec:${req.ip}:${String(req.body?.identifier || "").toLowerCase()}`,
  message: { error: "Too many attempts. Please wait 15 minutes." } });
const pinRecoverIpLimiter = limiter("pin-recover-ip", { windowMs: 60 * 60 * 1000, max: 60,
  keyGenerator: (req) => `pinrec-ip:${req.ip}`, message: { error: "Too many attempts from this network. Please wait an hour." } });
const NO_MAIL = "Email is not set up on this server, so no code can be sent. Ask an administrator to reset your PIN in User Management.";
const GENERIC_SENT = "If the details are right, a 6-digit code has been sent to the email address on the account. It expires in 5 minutes.";
const BAD_CODE = "That code is not valid or has expired. Ask for a new code.";

// Re-checks the password and returns the staff profile, or null. The session
// Supabase issues for the check is ended at once ("local": only that one).
async function staffByPassword(identifier, password) {
  if (!identifier || !password) return null;
  const { data: profile } = await admin().from("users").select("*")
    .or(`username.eq.${String(identifier).toLowerCase()},email.eq.${String(identifier).toLowerCase()}`).maybeSingle();
  if (!profile || profile.status !== "Active" || !PIN.needsPin(profile)) return null;
  const { data, error } = await forUser().auth.signInWithPassword({ email: profile.email, password });
  if (error || !data?.session) return null;
  return { profile, token: data.session.access_token };
}

/** POST /api/auth/pin/forgot {identifier, password} → emails a code (generic reply). */
router.post("/pin/forgot", requireCaptcha, pinRecoverIpLimiter, pinRecoverLimiter, asyncRoute(async (req, res) => {
  if (!mail.configured()) return res.status(503).json({ error: NO_MAIL, code: "mail_not_configured" });
  const who = await staffByPassword(req.body?.identifier, req.body?.password);
  if (!who) return res.json({ ok: true, message: GENERIC_SENT });          // no hint whether the account exists
  const { profile, token } = who;
  await admin().auth.admin.signOut(token, "local").catch(() => {});
  req.user = profile;
  const open = await admin().from("pin_reset_codes").select("id, created_at").eq("user_id", profile.id).is("used_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (open.error) return res.status(503).json({ error: /pin_reset_codes/.test(String(open.error.message)) || open.error.code === "PGRST205" || open.error.code === "42P01"
    ? "Forgot PIN needs migration 021, which is not in the database yet. Run `npm run migrate`." : "No code could be sent right now. Please try again." });
  const since = open.data ? (Date.now() - Date.parse(open.data.created_at)) / 1000 : Infinity;
  if (since < PIN_CODE_RESEND_S) {
    const wait = Math.ceil(PIN_CODE_RESEND_S - since);
    return res.status(429).json({ error: `Please wait ${wait} second${wait === 1 ? "" : "s"} before asking for another code.`, retry_in: wait });
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  await admin().from("pin_reset_codes").delete().eq("user_id", profile.id).is("used_at", null);   // a new code cancels the old
  const ins = await admin().from("pin_reset_codes").insert({ user_id: profile.id, code_hash: pinCodeHash(code), request_ip: req.ip || null,
    expires_at: new Date(Date.now() + PIN_CODE_MINUTES * 60000).toISOString() });
  if (ins.error) return res.status(503).json({ error: "No code could be sent right now. Please try again." });
  const sent = await mail.send({ to: profile.email, ...mail.templates.pinReset({ code, minutes: PIN_CODE_MINUTES }), log: req.log });
  if (!sent || sent.sent === false) {
    await admin().from("pin_reset_codes").delete().eq("user_id", profile.id).is("used_at", null);
    return res.status(503).json({ error: "The email could not be sent. Ask an administrator to reset your PIN in User Management." });
  }
  await audit.record(req, { module: "Authentication", action: "Asked for a PIN reset code by email", record: profile.username });
  res.json({ ok: true, message: GENERIC_SENT, resend_in: PIN_CODE_RESEND_S, expires_in: PIN_CODE_MINUTES * 60 });
}));

/** POST /api/auth/pin/recover {identifier, password, code, new_pin} → new PIN; every session ended. */
router.post("/pin/recover", pinRecoverIpLimiter, pinRecoverLimiter, asyncRoute(async (req, res) => {
  const { identifier, password, code, new_pin } = req.body || {};
  const why = PIN.problem(new_pin);
  if (why) return res.status(422).json({ error: why });
  if (!/^\d{6}$/.test(String(code || ""))) return res.status(400).json({ error: "Enter the 6-digit code from the email." });
  const who = await staffByPassword(identifier, password);
  if (!who) return res.status(400).json({ error: BAD_CODE });
  const { profile, token } = who;
  req.user = profile;
  const row = (await admin().from("pin_reset_codes").select("*").eq("user_id", profile.id).is("used_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle()).data;
  if (!row || Date.parse(row.expires_at) <= Date.now() || row.attempts >= PIN_CODE_TRIES) {
    await admin().auth.admin.signOut(token, "local").catch(() => {});
    if (row && row.attempts >= PIN_CODE_TRIES) await admin().from("pin_reset_codes").update({ used_at: new Date().toISOString() }).eq("id", row.id);
    return res.status(400).json({ error: BAD_CODE });
  }
  const a = Buffer.from(pinCodeHash(code), "hex"), b = Buffer.from(row.code_hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    const attempts = row.attempts + 1;
    await admin().from("pin_reset_codes").update(attempts >= PIN_CODE_TRIES ? { attempts, used_at: new Date().toISOString() } : { attempts }).eq("id", row.id);
    await admin().auth.admin.signOut(token, "local").catch(() => {});
    await audit.failed(req, { module: "Authentication", action: "Wrong PIN reset code", record: profile.username });
    const left = PIN_CODE_TRIES - attempts;
    return res.status(400).json({ error: left > 0 ? `That code is not correct. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. Ask for a new code.", tries_left: Math.max(0, left) });
  }
  // The code is spent first, so it cannot be used twice even if what follows fails.
  await admin().from("pin_reset_codes").update({ used_at: new Date().toISOString() }).eq("id", row.id);
  const hash = await PIN.hash(new_pin);
  const has = (await admin().from("user_pins").select("user_id").eq("user_id", profile.id).maybeSingle()).data;
  const save = has
    ? await admin().from("user_pins").update({ pin_hash: hash, set_at: new Date().toISOString(), failed_count: 0, locked_until: null }).eq("user_id", profile.id)
    : await admin().from("user_pins").insert({ user_id: profile.id, pin_hash: hash });
  if (save.error) { await admin().auth.admin.signOut(token, "local").catch(() => {}); return res.status(503).json({ error: "Your new PIN could not be saved. Ask for a new code and try again." }); }
  // Every session of this person ends ("global"): sign in again with the new PIN.
  await admin().auth.admin.signOut(token, "global").catch(() => {});
  await mail.send({ to: profile.email, ...mail.templates.pinChanged({ name: profile.full_name, when: new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" }) }), log: req.log }).catch(() => {});
  await audit.record(req, { module: "Authentication", action: "Reset sign-in PIN with an emailed code (signed out everywhere)", record: profile.username });
  res.json({ ok: true, message: "Your PIN was changed. Sign in again with your password and the new PIN." });
}));

router.post("/change-password", changeLimiter, authenticate, asyncRoute(async (req, res) => {
  const current = String(req.body?.current_password || "");
  const next = String(req.body?.new_password || "");
  if (!current || !next) return res.status(422).json({ error: "Enter your current password and a new one." });
  if (!STRONG.every((r) => r.test(next)) || next.length > 128) {
    return res.status(422).json({ error: "The new password does not meet the requirements." });
  }
  if (next === current) return res.status(422).json({ error: "Choose a password different from the current one." });

  const { error: wrong } = await forUser().auth.signInWithPassword({ email: req.user.email, password: current });
  if (wrong) {
    await audit.failed(req, { module: "Authentication", action: "Password change refused: wrong current password", record: req.user.username });
    // 422, not 401: the session itself is fine, and a 401 would sign the person out.
    return res.status(422).json({ error: "The current password is not correct." });
  }
  const { error } = await admin().auth.admin.updateUserById(req.user.auth_uid, { password: next });
  if (error) return res.status(400).json({ error: "The password could not be updated." });
  await admin().from("users").update({ must_change_password: false }).eq("id", req.user.id);
  await audit.record(req, { module: "Authentication", action: "Changed own password", record: req.user.username });
  res.json({ ok: true });
}));

module.exports = router;
