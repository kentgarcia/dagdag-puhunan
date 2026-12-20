"use strict";
/**
 * System-wide settings (migration 008).
 *
 * The borrower online accounts switch is read on every borrower request. It is
 * cached for five seconds per server process so a busy server does not query it
 * per request; the server that changes it clears its own cache at once, and any
 * other server picks the change up within those five seconds. The database
 * itself has no cache: current_role_name() reads the row directly, so row level
 * security follows the setting immediately whatever this file believes.
 */
const { admin } = require("./db");

const TTL_MS = 5000;
const OFF_NOTICE = "Online borrower accounts are currently unavailable.";
let cache = { at: 0, value: null };

async function get({ fresh = false } = {}) {
  if (!fresh && cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
  const { data, error } = await admin().from("system_settings")
    .select("key, value, updated_by, updated_at")
    .in("key", ["borrower_accounts_enabled", "borrower_accounts_message", "first_time_message"]);
  // A failed read is an error, never "on": a borrower request must not slip
  // through because the setting could not be checked.
  if (error) { const err = new Error("The system settings could not be read."); err.status = 503; throw err; }
  const row = Object.fromEntries((data || []).map((r) => [r.key, r]));
  const value = {
    borrower_accounts_enabled: row.borrower_accounts_enabled ? row.borrower_accounts_enabled.value !== false : true,
    borrower_accounts_message: typeof row.borrower_accounts_message?.value === "string" ? row.borrower_accounts_message.value : "",
    first_time_message: typeof row.first_time_message?.value === "string" ? row.first_time_message.value : "",   // IMP-22
    updated_by: row.borrower_accounts_enabled?.updated_by ?? null,
    updated_at: row.borrower_accounts_enabled?.updated_at ?? null,
  };
  cache = { at: Date.now(), value };
  return value;
}

const invalidate = () => { cache = { at: 0, value: null }; };

/** The fixed notice plus the administrator's own text. No contact detail is invented. */
const offMessage = (s) => [OFF_NOTICE, String(s?.borrower_accounts_message || "").trim()].filter(Boolean).join(" ");

/** True when this account is a borrower and borrower online accounts are off. */
async function borrowerBlocked(profile) {
  if (profile?.role !== "msme_borrower") return null;
  const s = await get();
  return s.borrower_accounts_enabled ? null : offMessage(s);
}

module.exports = { get, invalidate, offMessage, borrowerBlocked };
