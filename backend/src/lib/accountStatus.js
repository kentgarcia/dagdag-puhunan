"use strict";
// U1–U4 (27 Nov): an account is never activated or deactivated without a named
// actor (the audit record), a reason from a neutral list and a written
// explanation. The reason is kept in the append-only, hash-chained audit log
// (migrations 002 and 013), so it cannot be edited or erased later. The lists
// are administrative classifications, not findings of misconduct.
const DEACTIVATE_REASONS = [
  "Administrative decision",
  "Security concern",
  "Violation of organizational policy",
  "Suspected unauthorized activity",
  "Employee or officer separation",
  "Temporary access suspension",
  "Duplicate account",
  "Other",
];
const REACTIVATE_REASONS = [
  "The cause of the deactivation is resolved",
  "Returned to the office or post",
  "Deactivated by mistake",
  "Other",
];

/** { to: "Active"|"Inactive", reason, note } → { ok, reason, note, text } or { ok:false, error } */
function statusChange(input = {}) {
  const to = input.to === "Active" ? "Active" : input.to === "Inactive" ? "Inactive" : null;
  if (!to) return { ok: false, error: "Choose whether to activate or deactivate the account." };
  const list = to === "Inactive" ? DEACTIVATE_REASONS : REACTIVATE_REASONS;
  const reason = String(input.reason || "").trim();
  const note = String(input.note || "").replace(/\s+/g, " ").trim();
  if (!reason) return { ok: false, error: `Choose a reason for ${to === "Inactive" ? "deactivating" : "reactivating"} the account.` };
  if (!list.includes(reason)) return { ok: false, error: "Choose one of the listed reasons." };
  if (note.length < 10) return { ok: false, error: "Explain the change (at least 10 characters)." };
  if (note.length > 300) return { ok: false, error: "The explanation is too long (300 characters at most)." };
  return { ok: true, to, reason, note, text: `${reason} — ${note}` };
}

module.exports = { DEACTIVATE_REASONS, REACTIVATE_REASONS, statusChange };
