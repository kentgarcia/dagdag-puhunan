"use strict";
/**
 * Sign-in PIN for every account (P-A, approved 25 Nov 2026 for staff; F4,
 * 26 Nov 2026, extended to borrowers).
 *
 * A second check after the password: each staff member chooses their own
 * 6-digit PIN the first time they sign in, so no one else (not even the System
 * Administrator) ever knows it. It is stored only as a scrypt hash in
 * user_pins (migration 020), which no account can read; only this API does.
 *
 * Honest scope: a password and a PIN are both "something you know", so this is
 * a second check, not two-factor authentication (NIST SP 800-63B). Two-factor
 * with an authenticator app (TOTP, RFC 6238) is recorded as future work.
 */
const crypto = require("crypto");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);

const STAFF_ROLES = ["lgu_admin", "coop_officer", "city_councilor", "super_admin"];
// F4 (26 Nov, approved): borrowers set and use a PIN too, the same way as staff.
const PIN_ROLES = [...STAFF_ROLES, "msme_borrower"];
const MAX_TRIES = 5;            // wrong PINs in a row before the lock
const LOCK_MINUTES = 15;
const N = 16384, R = 8, P = 1, KEYLEN = 32;

const needsPin = (profile) => !!profile && PIN_ROLES.includes(profile.role);

/** Why a PIN cannot be used, or null when it can.
 *  26 Nov (Jomar): any 6 digits are accepted; the "easy to guess" refusals
 *  (common picks, one digit repeated, counting up or down) were removed on
 *  request. Five wrong PINs still lock the PIN for 15 minutes. */
function problem(pin) {
  return /^\d{6}$/.test(String(pin ?? "")) ? null : "Your PIN must be exactly 6 digits.";
}

async function hash(pin) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pin), salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString("hex")}$${key.toString("hex")}`;
}

async function verify(pin, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltHex, keyHex] = parts;
  const want = Buffer.from(keyHex, "hex");
  const got = await scrypt(String(pin ?? ""), Buffer.from(saltHex, "hex"), want.length, { N: Number(n), r: Number(r), p: Number(p) });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const lockedFor = (row, now = Date.now()) => {
  const t = row?.locked_until ? Date.parse(row.locked_until) : 0;
  return t > now ? t - now : 0;
};
const minutesWord = (ms) => { const m = Math.max(1, Math.ceil(ms / 60000)); return `${m} minute${m === 1 ? "" : "s"}`; };
const lockedMessage = (ms) => `Too many wrong PINs. Try again in ${minutesWord(ms)}, or ask an administrator to reset your PIN in User Management.`;

/**
 * Checks a PIN against the stored row and returns what to save and what to say.
 * { ok, update, error, status, triesLeft, locked }
 */
async function check(row, pin, now = Date.now()) {
  const wait = lockedFor(row, now);
  if (wait) return { ok: false, status: 423, error: lockedMessage(wait), locked: true, update: null };
  if (await verify(pin, row.pin_hash)) {
    return { ok: true, update: row.failed_count || row.locked_until ? { failed_count: 0, locked_until: null } : null };
  }
  const failed = (row.failed_count || 0) + 1;
  if (failed >= MAX_TRIES) {
    return { ok: false, status: 423, locked: true, error: lockedMessage(LOCK_MINUTES * 60000),
             update: { failed_count: 0, locked_until: new Date(now + LOCK_MINUTES * 60000).toISOString() } };
  }
  const left = MAX_TRIES - failed;
  return { ok: false, status: 401, triesLeft: left, error: `Incorrect PIN. ${left} ${left === 1 ? "try" : "tries"} left before a ${LOCK_MINUTES}-minute lock.`,
           update: { failed_count: failed } };
}

// The user_pins table is missing when migration 020 has not been applied yet.
// PostgREST answers PGRST205 ("could not find the table"); Postgres 42P01.
const isMissingTable = (err) => !!err && (err.code === "PGRST205" || err.code === "42P01" || /user_pins/.test(String(err.message || "")) && /not find|does not exist/i.test(String(err.message || "")));
const MISSING_TABLE = "Staff sign-in needs the PIN table, which is not in the database yet. Run `npm run migrate` in the API folder (or migrations/020_user_pins.sql in the Supabase SQL editor), then sign in again.";

module.exports = { isMissingTable, MISSING_TABLE, STAFF_ROLES, MAX_TRIES, LOCK_MINUTES, needsPin, problem, hash, verify, check, lockedFor, lockedMessage };
