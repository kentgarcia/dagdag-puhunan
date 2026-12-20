"use strict";
/**
 * Borrowers.
 *
 * The complete record of a person: who they are, what they have borrowed, what
 * they still owe, what was investigated, and every payment. Assembling this was
 * impossible before borrowers existed as records — the same human being was a
 * name repeated across two tables with nothing joining them.
 */
const express = require("express");
const { admin, unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const loan = require("../lib/loan");

const router = express.Router();
router.use(authenticate);

/** GET /api/borrowers */
router.get("/", requireCap("view.program"), asyncRoute(async (req, res) => {
  const { status, q, limit = 50, offset = 0 } = req.query;
  let query = req.db.from("borrowers").select("*", { count: "exact" });
  if (status) query = query.eq("status", status);
  if (q) query = query.or(`full_name.ilike.%${q}%,borrower_ref.ilike.%${q}%,barangay.ilike.%${q}%`);
  const { data, count } = await query.order("created_at", { ascending: false })
    .range(Number(offset), Number(offset) + Number(limit) - 1);
  res.json({ data: data || [], total: count ?? 0 });
}));

/** GET /api/borrowers/:ref — the full profile. */
router.get("/:ref", asyncRoute(async (req, res) => {
  const borrower = unwrap(await req.db.from("borrowers").select("*").eq("borrower_ref", req.params.ref).single(), "read");

  // RLS covers this, but stating it here makes the rule visible to a reader of
  // the route rather than only to a reader of the policies.
  if (req.user.role === "msme_borrower" && borrower.user_id !== req.user.id) {
    return res.status(403).json({ error: "You may only view your own records." });
  }

  const { data: applications } = await req.db.from("loan_applications")
    .select("*").eq("borrower_id", borrower.id).order("submitted_on", { ascending: false });
  const { data: loans } = await req.db.from("repayments")
    .select("*").eq("borrower_id", borrower.id);

  const withSchedules = [];
  for (const l of loans || []) {
    const { data: schedule } = await req.db.from("payment_schedules")
      .select("*").eq("repayment_id", l.id).order("instalment");
    const { data: payments } = await req.db.from("payments")
      .select("*").eq("repayment_id", l.id).order("paid_on", { ascending: false });
    withSchedules.push({ ...l, schedule: schedule || [], payments: payments || [],
                         state: loan.scheduleState(schedule || []) });
  }

  const refs = (applications || []).map((a) => a.ref);
  const { data: investigations } = refs.length
    ? await req.db.from("ci_investigations").select("*").in("application_ref", refs)
    : { data: [] };

  const active = withSchedules.filter((l) => l.status !== "Closed");
  res.json({
    data: {
      borrower, applications: applications || [], loans: withSchedules,
      investigations: investigations || [],
      active_loans: active.length,
      previous_loans: withSchedules.length - active.length,
      outstanding: active.reduce((t, l) => t + Number(l.balance), 0),
      total_borrowed: withSchedules.reduce((t, l) => t + Number(l.loaned), 0),
      total_repaid: withSchedules.reduce((t, l) => t + Number(l.paid), 0),
    },
  });
}));

/**
 * POST /api/borrowers/:ref/archive
 *
 * Settled borrowers are archived, not deleted. Deleting the row would satisfy
 * the Data Privacy Act and destroy the programme's own history — the collection
 * rates and barangay performance that justify its next budget. Anonymisation
 * after the retention period satisfies both: no identifiable person remains,
 * every figure survives.
 */
router.post("/:ref/archive", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const b = unwrap(await req.db.from("borrowers").select("*").eq("borrower_ref", req.params.ref).single(), "read");
  if (b.status !== "Settled") {
    return res.status(409).json({ error: "Only a settled borrower can be archived." });
  }
  const data = unwrap(await req.db.from("borrowers")
    .update({ status: "Archived", archived_at: new Date().toISOString() })
    .eq("id", b.id).select().single(), "archive");
  await audit.record(req, { module: "Borrowers", action: "Archived borrower", record: b.borrower_ref,
                            previousValue: "Settled", updatedValue: "Archived" });
  res.json({ data });
}));

/** GET /api/borrowers/retention/due — who has passed the retention period. */
router.get("/retention/due", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const years = Number(req.query.years || process.env.RETENTION_YEARS || 5);
  const { data } = await admin().rpc("borrowers_due_for_anonymisation", { p_years: years });
  res.json({ data: data || [], retention_years: years,
             note: "The retention period is a records-policy decision for the cooperative, not a system default." });
}));

/** POST /api/borrowers/:ref/anonymise — irreversible, and audited as such. */
router.post("/:ref/anonymise", requireCap("user.manage"), asyncRoute(async (req, res) => {
  const b = unwrap(await req.db.from("borrowers").select("*").eq("borrower_ref", req.params.ref).single(), "read");
  if (!["Settled", "Archived"].includes(b.status)) {
    return res.status(409).json({ error: "Only a settled or archived borrower can be anonymised." });
  }
  await admin().rpc("anonymise_borrower", { p_borrower_id: b.id });
  await audit.record(req, { module: "Borrowers", action: "Anonymised borrower after the retention period",
                            record: b.borrower_ref, updatedValue: "Identifying data cleared; figures retained" });
  res.json({ ok: true, borrower_ref: b.borrower_ref });
}));

module.exports = router;
