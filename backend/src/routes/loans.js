"use strict";
const { phToday } = require("../lib/phdate");
/**
 * Loan accounts (IMP-03): what the browser used to read straight from the
 * repayments table, a penalty entry (migration 014), and the due-date check
 * (migration 012). Reads go through the caller's own session, so a borrower
 * gets only their own loan (002 repay_read).
 */
const express = require("express");
const { unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const { notify } = require("../lib/notify");
const HELP_ANSWERERS = ["coop_officer", "lgu_admin"];
const { termsText } = require("../lib/programTerms");
const { checkCollectionAction, checkPenaltyWaiver, checkHardshipRequest, checkHardshipAnswer, HARDSHIP_HELP, HARDSHIP_ANSWERS, ACTION_TYPES } = require("../lib/delinquency");
const reminders = require("../lib/reminders");

const router = express.Router();
router.use(authenticate);

/**
 * GET /api/loans — loan accounts with payments, penalties, waivers (R8, migration 029), requests for help (030), the schedule and
 * (migration 025) the follow-up log. The log is staff-only in the database, so a borrower's copy of this list has none.
 */
router.get("/", requireCap("view.program", "view.own"), asyncRoute(async (req, res) => {
  const data = unwrap(await req.db.from("repayments")
    .select("*, payments(*), penalties(*), penalty_waivers(*), hardship_requests(*), payment_schedules(*), repayment_plans(id, status), collection_actions(*)")
    .order("due_date", { ascending: true }), "read loans");
  res.json({ data: data || [] });
}));

/**
 * GET /api/loans/route?days=7&overdue=1&max=25&start=Narra — P2 Lakad-Singil.
 * The collection round: overdue and soon-due loans, in the shortest visiting
 * order found (straight-line distance between pins). Read-only.
 */
const { planRoute } = require("../lib/route");
const COORDS = require("../lib/barangayCoords");
router.get("/route", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const days = Math.max(0, Math.min(30, parseInt(req.query.days ?? "7", 10) || 0));
  const max = Math.max(1, Math.min(60, parseInt(req.query.max ?? "25", 10) || 25));
  const includeOverdue = String(req.query.overdue ?? "1") !== "0";
  const startName = String(req.query.start || "");
  if (startName && !COORDS[startName]) return res.status(422).json({ error: "Choose a barangay in San Pedro to start from." });
  const loans = unwrap(await req.db.from("repayments")
    .select("id, ref, balance, instalment_due, due_date, status").in("status", ["Active", "Released", "Overdue"]), "read loans") || [];
  const refs = loans.map((l) => l.ref);
  const apps = refs.length ? unwrap(await req.db.from("loan_applications")
    .select("ref, full_name, barangay, contact, latitude, longitude, location_verified").in("ref", refs), "read applications") || [] : [];
  const byRef = Object.fromEntries(apps.map((a) => [a.ref, a]));
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);   // Philippine date
  const plan = planRoute({
    today, days, includeOverdue, max,
    start: startName ? { label: startName, latitude: COORDS[startName][0], longitude: COORDS[startName][1] } : null,
    loans: loans.map((l) => { const a = byRef[l.ref] || {};
      return { id: l.id, ref: l.ref, name: a.full_name || "", barangay: a.barangay || "", contact: a.contact || "",
               latitude: a.latitude != null ? Number(a.latitude) : null, longitude: a.longitude != null ? Number(a.longitude) : null,
               verified: !!a.location_verified, status: l.status, dueDate: l.due_date, due: Number(l.instalment_due || 0), balance: Number(l.balance) }; }),
  });
  res.json({ data: { ...plan, today, days, includeOverdue, max } });
}));

/**
 * GET /api/loans/risk — P1 Bantay-Bayad. Every open loan scored 0–100 with its
 * reasons, highest first. Ranks follow-ups only: nothing here approves,
 * rejects or changes a loan. Read as the signed-in person (RLS applies).
 */
const { riskScores } = require("../lib/risk");
const { hasCleanEarlierLoan } = require("../lib/creditHistory");
router.get("/risk", requireCap("view.program"), asyncRoute(async (req, res) => {
  const loans = unwrap(await req.db.from("repayments")
    .select("id, ref, borrower_id, loaned, balance, instalment_due, due_date, status, penalty_total, payment_schedules(*), penalties(id)"), "read loans") || [];
  const refs = loans.map((l) => l.ref);
  const openIds = loans.filter((l) => ["Active", "Released", "Overdue"].includes(l.status)).map((l) => l.id);
  const [apps, forms, sales] = await Promise.all([
    refs.length ? req.db.from("loan_applications").select("ref, full_name, barangay").in("ref", refs) : { data: [] },
    refs.length ? req.db.from("application_forms").select("application_ref, data").eq("form_code", "assessment").in("application_ref", refs) : { data: [] },
    openIds.length ? req.db.from("sales_logs").select("repayment_id, period_month, sales").in("repayment_id", openIds) : { data: [] },
  ]);
  const app = Object.fromEntries((apps.data || []).map((a) => [a.ref, a]));
  const form = Object.fromEntries((forms.data || []).map((f) => [f.application_ref, f.data || {}]));
  const num = (v) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) && n > 0 ? n : 0; };
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);   // Philippine date
  const result = riskScores({ today, loans: loans.map((l) => {
    const a = app[l.ref] || {}, f = form[l.ref] || {};
    return {
      ref: l.ref, name: a.full_name || "", barangay: a.barangay || "", status: l.status,
      loaned: Number(l.loaned), balance: Number(l.balance), due: Number(l.instalment_due || 0), dueDate: l.due_date,
      schedule: (l.payment_schedules || []).map((s) => ({ dueDate: s.due_date, amount: Number(s.amount), paidAmount: Number(s.paid_amount), status: s.status, paidOn: s.paid_on })),
      penalties: (l.penalties || []).length,
      income: (f.incomeRows || []).reduce((t, r) => t + num(r?.income), 0),
      costs: Object.values(f.bizExpenses || {}).reduce((t, v) => t + num(v), 0),
      sales: (sales.data || []).filter((s) => s.repayment_id === l.id).map((s) => ({ month: String(s.period_month).slice(0, 7), sales: Number(s.sales) })),
      // R11: the same rule as the credit-history label: an earlier loan of the same borrower record, repaid in full, no instalment late, no penalty.
      priorClean: l.borrower_id != null && hasCleanEarlierLoan(loans.filter((o) => o.id !== l.id && o.borrower_id === l.borrower_id).map((o) => ({
        ref: o.ref, status: o.status, balance: Number(o.balance), loaned: Number(o.loaned), penaltyTotal: Number(o.penalty_total) || 0,
        penalties: (o.penalties || []).length ? [{ amount: Number(o.penalty_total) || 0 }] : [],
        schedule: (o.payment_schedules || []).map((s) => ({ instalment: s.instalment, dueDate: s.due_date, amount: Number(s.amount), paidAmount: Number(s.paid_amount), status: s.status, paidOn: s.paid_on })),
      })), today),
    };
  }) });
  res.json({ data: { ...result, today } });
}));

/** POST /api/loans/:id/penalty — { amount, reason, seenTotal? }. Added by apply_penalty() only. */
router.post("/:id/penalty", requireCap("payment.penalty"), asyncRoute(async (req, res) => {
  const amount = Number(req.body?.amount);
  const reason = String(req.body?.reason || "").trim();
  if (!(amount > 0) || amount > 100000) return res.status(422).json({ error: "Enter a penalty between ₱1 and ₱100,000." });
  if (reason.length < 5 || reason.length > 300) return res.status(422).json({ error: "Say why the penalty is applied (5 to 300 characters)." });
  // R8-A4 (migration 031): the posted total the officer was looking at. If it is not the posted total now, someone posted in
  // between and the database refuses (409), so the same penalty is never posted twice. Absent, the old behaviour.
  const seen = req.body?.seenTotal;
  const isFigure = (typeof seen === "number" || (typeof seen === "string" && seen.trim() !== "")) && Number(seen) >= 0 && Number(seen) <= 10000000;
  if (seen !== undefined && seen !== null && !isFigure) return res.status(422).json({ error: "The penalty already posted on this loan was not understood. Close the window and open it again." });
  const { data, error } = await req.db.rpc("apply_penalty", { p_repayment: Number(req.params.id), p_amount: amount, p_reason: reason, p_seen_total: seen === undefined || seen === null ? null : Number(seen) });
  if (error) {
    await audit.refused(req, { module: "Collections", action: "Penalty refused", record: req.params.id, updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : 409).json({ error: error.message });
  }
  await audit.record(req, { module: "Collections", action: `Applied penalty ${amount} — ${reason}`, record: data.ref,
                            previousValue: String(Number(data.balance) - amount), updatedValue: String(data.balance) });
  const { data: owner } = await req.db.from("loan_applications").select("borrower_user_id").eq("ref", data.ref).maybeSingle();
  await notify(req, { userId: owner?.borrower_user_id ?? null, title: "Penalty Applied",
                      message: `${data.ref} — ₱${amount.toLocaleString("en-PH")} penalty added to the balance: ${reason}.`,
                      type: "payment", module: "accounts", recordLabel: data.ref });
  res.status(201).json({ data });
}));

/**
 * POST /api/loans/:id/waive — R8: forgive part or all of a penalty already posted. { amount, reason }.
 * The LGU Admin only (payment.waive; the owner's default for D-I, pending the City's confirmation). Checked by the
 * same function the browser uses, then written by waive_penalty() (migration 029), which repeats the rules and
 * names the person from the session. The waiver is an entry of its own and the penalty stays on the record. If it
 * clears the whole balance the loan closes, and the application and the borrower are settled as a final payment would.
 */
router.post("/:id/waive", requireCap("payment.waive"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const { data: loan } = await req.db.from("repayments").select("id, ref, balance, status, penalty_total, penalty_waived").eq("id", id).maybeSingle();
  if (!loan) return res.status(404).json({ error: "Loan account not found." });
  const checked = checkPenaltyWaiver(req.body, { penaltyTotal: Number(loan.penalty_total), penaltyWaived: Number(loan.penalty_waived || 0), balance: Number(loan.balance), status: loan.status });
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const { amount, reason } = checked.value;
  const { data, error } = await req.db.rpc("waive_penalty", { p_repayment: id, p_amount: amount, p_reason: reason });
  if (error) {
    await audit.refused(req, { module: "Collections", action: "Penalty waiver refused", record: loan.ref, updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : 409).json({ error: error.message });
  }
  await audit.record(req, { module: "Collections", action: `Waived penalty ${amount} — ${reason}`, record: data.ref,
                            previousValue: String(Number(data.balance) + amount), updatedValue: String(data.balance) });
  const { data: owner } = await req.db.from("loan_applications").select("borrower_user_id").eq("ref", data.ref).maybeSingle();
  if (Number(data.balance) <= 0) {
    // the waiver paid the loan off: what a final payment does (payments.js)
    await req.db.from("loan_applications").update({ status: "Closed" }).eq("ref", data.ref);
    if (data.borrower_id) await req.db.from("borrowers").update({ status: "Settled", settled_at: new Date().toISOString() }).eq("id", data.borrower_id);
  }
  await notify(req, { userId: owner?.borrower_user_id ?? null, title: Number(data.balance) <= 0 ? "Loan Paid in Full" : "Penalty Waived",
                      message: `${data.ref} — ₱${amount.toLocaleString("en-PH")} of the penalty was waived: ${reason}.`,
                      type: "payment", module: "accounts", recordLabel: data.ref });
  res.status(201).json({ data });
}));

/**
 * POST /api/loans/:id/help — R8-A6: the borrower asks the office for help paying. { help, message? }.
 * Only the borrower the loan belongs to (view.own here; request_hardship(), migration 030, checks it is their loan).
 * The office is told. This is a request for a conversation: it changes no due date and stops no penalty.
 */
router.post("/:id/help", requireCap("view.own"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: "Loan account not found." });
  const checked = checkHardshipRequest(req.body);
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const { help, message } = checked.value;
  const { data: loan } = await req.db.from("repayments").select("id, ref").eq("id", id).maybeSingle();
  const { data, error } = await req.db.rpc("request_hardship", { p_repayment: id, p_help: help, p_message: message });
  if (error) {
    await audit.refused(req, { module: "Collections", action: "Request for help refused", record: loan?.ref || String(id), updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : 409).json({ error: error.message });
  }
  // the message is the borrower's own words and stays out of the activity log: it records that a request was made, and of what kind
  await audit.record(req, { module: "Collections", action: `Asked for help paying: ${HARDSHIP_HELP[help].en}`, record: loan?.ref || String(id) });
  await notify(req, { roles: HELP_ANSWERERS, title: "Help request", message: `${loan?.ref || "A loan"} \u2014 the borrower asked for help paying: ${HARDSHIP_HELP[help].en}.`,
                      type: "payment", module: "collections", recordLabel: loan?.ref || null });
  res.status(201).json({ data });
}));

/**
 * POST /api/loans/hardship/:id/answer — R8-A6: the Coop Officer or the LGU Admin answers a request. { response, note }.
 * The note is what the borrower reads. The answer changes no due date and stops no penalty (see migration 030).
 */
router.post("/hardship/:id/answer", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: "Request not found." });
  const checked = checkHardshipAnswer(req.body);
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const { response, note } = checked.value;
  const { data, error } = await req.db.rpc("answer_hardship", { p_id: id, p_response: response, p_note: note });
  if (error) {
    await audit.refused(req, { module: "Collections", action: "Answer to a request for help refused", record: String(id), updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 409).json({ error: error.message });
  }
  const { data: loan } = await req.db.from("repayments").select("ref").eq("id", data.repayment_id).maybeSingle();
  await audit.record(req, { module: "Collections", action: `Answered a request for help: ${HARDSHIP_ANSWERS[response].en} \u2014 ${note}`, record: loan?.ref || String(data.repayment_id) });
  const { data: owner } = await req.db.from("loan_applications").select("borrower_user_id").eq("ref", loan?.ref || "").maybeSingle();
  await notify(req, { userId: owner?.borrower_user_id ?? null, title: "The office answered your request",
                      message: `${loan?.ref || "Your loan"} \u2014 ${HARDSHIP_ANSWERS[response].en}. ${note}`, type: "payment", module: "accounts", recordLabel: loan?.ref || null });
  res.json({ data });
}));

/**
 * POST /api/loans/:id/actions — R8: one entry in the follow-up log (a call, visit, message, note, or a
 * promise to pay). { type, outcome?, note?, promisedDate?, promisedAmount?, nextActionDate? }.
 * Checked by the same function the browser uses, then written by log_collection_action() (migration 025),
 * which repeats the rules and names the person from the session. Entries are never edited.
 */
router.post("/:id/actions", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(422).json({ error: "Loan account not found." });
  const checked = checkCollectionAction(req.body || {}, phToday());
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const v = checked.value;
  const { data, error } = await req.db.rpc("log_collection_action", {
    p_repayment: id, p_type: v.type, p_outcome: v.outcome, p_note: v.note,
    p_promised_date: v.promisedDate, p_promised_amount: v.promisedAmount, p_next_action_date: v.nextActionDate,
  });
  if (error) {
    await audit.refused(req, { module: "Collections", action: "Follow-up refused", record: req.params.id, updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 409).json({ error: error.message });
  }
  await audit.record(req, { module: "Collections", record: String(id),
    action: `Logged follow-up: ${ACTION_TYPES[v.type].en}${v.outcome ? ` (${v.outcome})` : ""}${v.promisedDate ? ` — ₱${v.promisedAmount} by ${v.promisedDate}` : ""}`,
    updatedValue: `next: ${v.nextActionDate}` });
  res.status(201).json({ data });
}));

/**
 * POST /api/loans/reminders — R8: the payment reminders, raised when a Coop Officer or LGU Admin signs in
 * (there is no scheduler to do it daily). Works out what each open loan has to say today (a payment due
 * in 1 to 3 days or today, a late loan reaching a stage), then run_reminders() (migration 026) records each
 * event once and writes the notifications in one transaction: the borrower's own notice for a payment
 * coming up, and one summary for each officer and admin. Calling it again, or from many sessions at once,
 * adds nothing. Nothing is sent outside the system.
 */
router.post("/reminders", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const today = phToday();
  const rows = unwrap(await req.db.from("repayments")
    .select("id, ref, status, balance, instalment_due, due_date, payment_schedules(due_date, amount, paid_amount, status)")
    .neq("status", "Closed").gt("balance", 0), "read loans") || [];
  const plan = reminders.planReminders(rows, today);
  const none = { recorded: 0, announced: 0, borrowers: 0, staff: 0, today };
  if (!plan.length) return res.json({ data: none });
  // whose account each upcoming-payment notice goes to
  const owners = {};
  const refs = reminders.refsNeedingOwners(plan);
  for (let i = 0; i < refs.length; i += 100) {
    const apps = unwrap(await req.db.from("loan_applications").select("ref, borrower_user_id").in("ref", refs.slice(i, i + 100)), "read applications") || [];
    for (const a of apps) if (a.borrower_user_id != null) owners[a.ref] = a.borrower_user_id;
  }
  const { events, digest } = reminders.buildRun(plan, owners);
  const { data, error } = await req.db.rpc("run_reminders", { p_events: events, p_digest: digest });
  if (error) {
    await audit.refused(req, { module: "Collections", action: "Payment reminders refused", updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : 409).json({ error: error.message });
  }
  res.json({ data: { ...none, ...data } });
}));

// ─── Kuwaderno AI (N1, migration 015): monthly sales and cash-flow plans ─────
// Reads and writes go through the caller's own session, so 015's access rules
// decide: a borrower reaches only their own loan, the councilor only reads.
const cashflow = require("../lib/cashflow");

const monthStart = (v) => {
  const m = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(String(v || "").trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return `${m[1]}-${m[2]}-01`;
};
const loanById = async (req, id) => (await req.db.from("repayments")
  .select("id, ref, status, balance, application_id").eq("id", id).maybeSingle()).data;
const ownerOf = async (req, ref) => (await req.db.from("loan_applications")
  .select("borrower_user_id").eq("ref", ref).maybeSingle()).data?.borrower_user_id ?? null;
const denied = (error) => (error?.code === "42501" ? 403 : 409);

/** GET /api/loans/:id/cashflow — the loan's monthly sales, plans and current schedule. */
router.get("/:id/cashflow", requireCap("view.program", "view.own"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const loanRow = await loanById(req, id);
  if (!loanRow) return res.status(404).json({ error: "Loan account not found." });
  const logs = unwrap(await req.db.from("sales_logs").select("*").eq("repayment_id", id).order("period_month"), "read sales");
  const plans = unwrap(await req.db.from("repayment_plans").select("*").eq("repayment_id", id).order("created_at", { ascending: false }), "read plans");
  const schedule = unwrap(await req.db.from("payment_schedules").select("*").eq("repayment_id", id).order("instalment"), "read schedule");
  res.json({ data: { loan: loanRow, logs: logs || [], plans: plans || [], schedule: schedule || [], limits: cashflow.LIMITS } });
}));

/** POST /api/loans/:id/sales-logs — { period_month: 'YYYY-MM', sales, days_recorded?, source?, document_id?, ocr_confidence? }.
 *  One row per month: entering a month again corrects it. */
router.post("/:id/sales-logs", requireCap("payment.record", "view.own"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const period = monthStart(req.body?.period_month);
  const sales = Number(req.body?.sales);
  const days = req.body?.days_recorded == null || req.body.days_recorded === "" ? null : Number(req.body.days_recorded);
  const source = req.body?.source === "ocr" ? "ocr" : "manual";
  const conf = req.body?.ocr_confidence == null ? null : Number(req.body.ocr_confidence);
  if (!period) return res.status(422).json({ error: "Choose the month (YYYY-MM)." });
  if (!(sales >= 0) || sales > 10000000) return res.status(422).json({ error: "Enter the month's total sales, from ₱0 to ₱10,000,000." });
  if (days != null && !(Number.isInteger(days) && days >= 0 && days <= 31)) return res.status(422).json({ error: "Days recorded must be 0 to 31." });
  if (conf != null && !(conf >= 0 && conf <= 1)) return res.status(422).json({ error: "OCR confidence must be between 0 and 1." });
  if (period > phToday()) return res.status(422).json({ error: "A month that has not started yet cannot have sales." });
  const loanRow = await loanById(req, id);
  if (!loanRow) return res.status(404).json({ error: "Loan account not found." });
  const { data, error } = await req.db.from("sales_logs").upsert({
    repayment_id: id, period_month: period, sales: Math.round(sales * 100) / 100, days_recorded: days, source,
    document_id: req.body?.document_id ? Number(req.body.document_id) : null, ocr_confidence: conf,
    entered_by: req.user.full_name, entered_by_user_id: req.user.id, updated_at: new Date().toISOString(),
  }, { onConflict: "repayment_id,period_month" }).select().single();
  if (error) {
    await audit.refused(req, { module: "Loan Accounts", action: "Sales entry refused", record: loanRow.ref, updatedValue: error.message });
    return res.status(denied(error)).json({ error: error.message });
  }
  await audit.record(req, { module: "Loan Accounts", action: `Recorded sales for ${period.slice(0, 7)} (${source})`,
                            record: loanRow.ref, updatedValue: String(data.sales) });
  res.status(201).json({ data });
}));

/**
 * POST /api/loans/:id/sales-ocr — a photo of one notebook page (field "document").
 * Returns the lines read, the page total and what a person should check. Nothing
 * is saved: the person confirms the total, then it is recorded through
 * /sales-logs with source "ocr". The photo is not kept (RA 10173: only the
 * monthly total is needed).
 */
const { handleUpload } = require("../lib/upload");
const notebook = require("../lib/notebook");
let visionClient = null;
router.post("/:id/sales-ocr", requireCap("payment.record", "view.own"), handleUpload("document"), asyncRoute(async (req, res) => {
  if (!req.file) return res.status(422).json({ error: "No photo was received." });
  const loanRow = await loanById(req, Number(req.params.id));
  if (!loanRow) return res.status(404).json({ error: "Loan account not found." });
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return res.status(503).json({ error: "Reading photos is not set up on this server. Type the month's total instead." });
  }
  const vision = require("@google-cloud/vision");
  visionClient = visionClient || new vision.ImageAnnotatorClient();
  const [result] = await visionClient.documentTextDetection({
    image: { content: req.file.buffer }, imageContext: { languageHints: ["en", "fil"] },
  });
  if (!result.fullTextAnnotation?.text) {
    return res.status(422).json({ error: "No writing was found. Retake the photo in better light, with the whole page in view." });
  }
  const parsed = notebook.parseNotebook(notebook.linesFromVision(result.fullTextAnnotation));
  if (!parsed.entries.length) {
    return res.status(422).json({ error: "No daily amounts were found on this page. Type the month's total instead." });
  }
  await audit.record(req, { module: "Loan Accounts", action: `Read a sales notebook page (${parsed.entries.length} lines)`, record: loanRow.ref });
  res.json({ data: { ...parsed, engine: "google-cloud-vision:documentTextDetection" } });
}));

/** POST /api/loans/:id/plans/propose — computes a cash-flow plan from the recorded sales and keeps it as Proposed. */
router.post("/:id/plans/propose", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const loanRow = await loanById(req, id);
  if (!loanRow) return res.status(404).json({ error: "Loan account not found." });
  if (loanRow.status === "Closed" || Number(loanRow.balance) <= 0) return res.status(409).json({ error: "This loan is paid in full; there is nothing to re-plan." });
  const logs = unwrap(await req.db.from("sales_logs").select("period_month, sales").eq("repayment_id", id), "read sales") || [];
  const schedule = unwrap(await req.db.from("payment_schedules").select("*").eq("repayment_id", id).order("instalment"), "read schedule") || [];
  let plan;
  try { plan = cashflow.proposePlan({ schedule, logs }); }
  catch (e) { return res.status(422).json({ error: e.message }); }
  if (!plan.changed) return res.status(422).json({ error: "The recorded sales are even across months, so the current schedule already fits." });
  // A new proposal replaces one still waiting (015 allows one open plan per loan).
  await req.db.from("repayment_plans").update({ status: "Superseded" }).eq("repayment_id", id).eq("status", "Proposed");
  const { data, error } = await req.db.from("repayment_plans").insert({
    repayment_id: id, status: "Proposed", method: "cashflow-v1",
    rows: plan.rows.map(({ instalment, due_date, old_amount, new_amount, index }) => ({ instalment, due_date, old_amount, new_amount, index })),
    basis: plan.basis, flags: plan.flags, proposed_by: req.user.full_name, proposed_by_user_id: req.user.id,
  }).select().single();
  if (error) return res.status(denied(error)).json({ error: error.message });
  await audit.record(req, { module: "Loan Accounts", action: `Proposed a cash-flow repayment plan (${plan.rows.length} instalments)`,
                            record: loanRow.ref, updatedValue: plan.rows.map((r) => r.new_amount).join(", ") });
  await notify(req, { userId: await ownerOf(req, loanRow.ref), title: "Repayment Plan Proposed",
                      message: `${loanRow.ref} — a plan that follows your monthly sales was proposed. ${termsText.stillZero("en")}`,
                      type: "payment", module: "accounts", recordLabel: loanRow.ref });
  res.status(201).json({ data });
}));

/** POST /api/loans/plans/:planId/decide — { decision: 'Approved'|'Rejected', reason }. Applied by apply_repayment_plan() only. */
router.post("/plans/:planId/decide", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const decision = req.body?.decision;
  const reason = String(req.body?.reason || "").trim();
  if (!["Approved", "Rejected"].includes(decision)) return res.status(422).json({ error: "Choose Accept or Decline." });
  // The reason is optional when accepting and needed when declining. The stored function wants 5 or more
  // characters, so an accepted plan with no reason is recorded as "Accepted as proposed."
  if (reason.length > 300) return res.status(422).json({ error: "Keep the reason under 300 characters." });
  if (decision === "Rejected" && reason.length < 5) return res.status(422).json({ error: "Say why you are declining (at least 5 characters)." });
  const why = reason || "Accepted as proposed.";
  const { data, error } = await req.db.rpc("apply_repayment_plan", { p_plan: Number(req.params.planId), p_decision: decision, p_reason: why });
  if (error) {
    await audit.refused(req, { module: "Loan Accounts", action: "Repayment plan decision refused", record: req.params.planId, updatedValue: error.message });
    return res.status(denied(error)).json({ error: error.message });
  }
  const loanRow = await loanById(req, data.repayment_id);
  const ref = loanRow?.ref || `plan ${data.id}`;
  await audit.record(req, { module: "Loan Accounts", action: `${decision === "Approved" ? "Accepted" : "Declined"} cash-flow repayment plan — ${why}`, record: ref });
  await notify(req, { userId: loanRow ? await ownerOf(req, loanRow.ref) : null,
                      title: decision === "Approved" ? "Repayment Plan Approved" : "Repayment Plan Not Approved",
                      message: decision === "Approved"
                        ? `${ref} — your instalments now follow your monthly sales. ${termsText.stillZero("en")}`
                        : `${ref} — the proposed plan was not approved: ${reason}. Your schedule stays as it was.`,
                      type: "payment", module: "accounts", recordLabel: ref });
  res.json({ data });
}));

/**
 * POST /api/loans/plans/:planId/response — { answer: 'ok' | 'change', note } (2.6). The borrower says OK to a plan
 * made from their sales, or asks for a change. This decides nothing: the plan stays Proposed and the officer
 * accepts or declines it. The officers are told, and the answer is in the activity log.
 */
router.post("/plans/:planId/response", requireCap("view.own"), asyncRoute(async (req, res) => {
  if (req.user.role !== "msme_borrower") return res.status(403).json({ error: "Only the borrower can answer a plan made from their own sales." });
  const answer = req.body?.answer;
  const note = String(req.body?.note || "").trim();
  if (!["ok", "change"].includes(answer)) return res.status(422).json({ error: "Choose OK or Ask for a change." });
  if (note.length > 300) return res.status(422).json({ error: "Keep the note under 300 characters." });
  if (answer === "change" && note.length < 5) return res.status(422).json({ error: "Say what you would like changed (at least 5 characters)." });
  // the borrower's own session only sees the plans of their own loan (policy plans_read)
  const { data: plan } = await req.db.from("repayment_plans").select("id, repayment_id, status").eq("id", Number(req.params.planId)).maybeSingle();
  if (!plan) return res.status(404).json({ error: "Plan not found." });
  if (plan.status !== "Proposed") return res.status(409).json({ error: `This plan was already ${String(plan.status).toLowerCase()}.` });
  const loanRow = await loanById(req, plan.repayment_id);
  if (!loanRow) return res.status(404).json({ error: "Loan account not found." });
  const said = answer === "ok" ? "said OK to" : "asked for a change to";
  await audit.record(req, { module: "Loan Accounts", action: `Borrower ${said} the proposed repayment plan${note ? ` — ${note}` : ""}`, record: loanRow.ref });
  await notify(req, { roles: ["coop_officer", "lgu_admin"], title: answer === "ok" ? "Borrower agrees with the plan" : "Borrower asks for a plan change",
                      message: answer === "ok" ? `${loanRow.ref} — the borrower said OK to the proposed repayment plan. It is still waiting for your decision.`
                                               : `${loanRow.ref} — the borrower asks for a change to the proposed plan: ${note}`,
                      type: "payment", module: "accounts", recordLabel: loanRow.ref });
  res.json({ data: { plan_id: plan.id, answer, note } });
}));

/** POST /api/loans/overdue-check — runs the due-date check now (also meant for a daily job). */
router.post("/overdue-check", requireCap("view.program"), asyncRoute(async (req, res) => {
  const changed = unwrap(await req.db.rpc("mark_overdue_loans"), "due-date check");
  res.json({ changed: Number(changed) || 0 });
}));

module.exports = router;
