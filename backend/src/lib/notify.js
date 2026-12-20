"use strict";
/**
 * In-app notifications, written by the server (IMP-03).
 *
 * The browser used to insert notification rows itself with the public key,
 * which the database refuses (notifications has no insert policy), so in live
 * mode nobody was ever notified. Notifications are now written here, with the
 * service client, when the event they describe has actually been saved.
 *
 * A notification goes to every active user holding one of the given roles, and
 * optionally to one named user (the borrower the record belongs to). A failure
 * here never undoes the action it reports.
 */
const { admin } = require("./db");

// NOTIF1 (28 Nov): the loan milestones (release, approval, not approved, paid in full) go to
// every staff role that follows the programme; the person who acted is still left out.
const PROGRAMME_STAFF = ["coop_officer", "lgu_admin", "city_councilor"];
async function notify(req, { roles = [], userId = null, title, message, type = "info", module = null,
                             recordId = null, recordLabel = null, priority = "Normal" }) {
  try {
    const db = admin();
    let ids = [];
    if (roles.length) {
      const { data } = await db.from("users").select("id").in("role", roles).eq("status", "Active");
      ids = (data || []).map((u) => u.id);
    }
    if (userId != null) ids.push(userId);
    ids = [...new Set(ids)].filter((id) => id !== req.user?.id);   // not to the person who did it
    // R1: someone who still has an unread notice about this same record and event is not told again.
    if (ids.length && (recordLabel || recordId != null)) {
      let q = db.from("notifications").select("user_id").in("user_id", ids).eq("title", title).is("read_at", null);
      q = recordId != null ? q.eq("record_id", recordId) : q.eq("record_label", recordLabel);
      const { data: waiting } = await q;
      const skip = new Set((waiting || []).map((w) => w.user_id));
      ids = ids.filter((id) => !skip.has(id));
    }
    if (!ids.length) return 0;
    await db.from("notifications").insert(ids.map((user_id) => ({
      user_id, title, message, type, module, record_id: recordId, record_label: recordLabel, priority,
    })));
    return ids.length;
  } catch (err) {
    req.log?.error({ err: err.message, title }, "notification write failed");
    return 0;
  }
}

module.exports = { notify, PROGRAMME_STAFF };
