"use strict";
/**
 * Audit trail.
 *
 * Written with the service client, deliberately. audit_logs has an RLS policy
 * refusing all client inserts and database rules rewriting UPDATE and DELETE to
 * no-ops, so an actor cannot forge an entry, edit one, or delete their own. The
 * only way in is through here.
 *
 * The IP address is the one the server observed. An earlier build generated it
 * client-side, so every entry carried an invented address in a page described
 * as an audit trail — worse than recording none.
 */
const { admin } = require("./db");

async function record(req, entry) {
  const actor = req.user || {};
  try {
    await admin().from("audit_logs").insert({
      user_id: actor.id ?? null,
      full_name: actor.full_name || entry.actorName || "System",
      username: actor.username ?? null,
      role: actor.role ?? null,
      module: entry.module,
      action: entry.action,
      record: entry.record ?? null,
      previous_value: entry.previousValue ?? null,
      updated_value: entry.updatedValue ?? null,
      device: req.get("user-agent")?.slice(0, 200) ?? null,
      ip_address: req.ip ?? null,
      outcome: entry.outcome || "Success",
    });
  } catch (err) {
    // A failed audit write must not take down the operation being audited, but
    // it must be loud: an unlogged action is a hole in the trail.
    req.log?.error({ err, entry }, "audit write failed");
  }
}

const refused = (req, entry) => record(req, { ...entry, outcome: "Refused" });
const failed  = (req, entry) => record(req, { ...entry, outcome: "Failed" });

module.exports = { record, refused, failed };
