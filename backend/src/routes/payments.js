"use strict";
const { phToday } = require("../lib/phdate");
/**
 * Collections: counter payments and field rounds.
 *
 * A payment is immutable once written. Corrections are made by recording an
 * adjusting entry, never by editing history — the RLS policies refuse UPDATE
 * and DELETE on the payments table entirely.
 */
const express = require("express");
const { admin, unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { validate, schemas } = require("../middleware/validate");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const mail = require("../lib/mail");
const loan = require("../lib/loan");
const { notify, PROGRAMME_STAFF } = require("../lib/notify");
const { withLock, idempotent } = require("../lib/once");

const router = express.Router();
router.use(authenticate);

/** GET /api/payments/sheet — the accounts a collector would visit, arrears first. */
router.get("/sheet", requireCap("payment.record"), asyncRoute(async (req, res) => {
  const onDate = req.query.date || phToday();
  const { data } = await req.db.from("repayments")
    .select("id, ref, borrower_id, loaned, paid, balance, instalment_due, due_date, collector, borrowers(full_name, barangay, address)")
    .neq("status", "Closed").gt("balance", 0);

  const sheet = [];
  for (const r of data || []) {
    const { data: sched } = await req.db.from("payment_schedules")
      .select("*").eq("repayment_id", r.id).order("instalment");
    const st = loan.scheduleState(sched || [], onDate);
    sheet.push({
      repayment_id: r.id, ref: r.ref, balance: r.balance, collector: r.collector,
      name: r.borrowers?.full_name, barangay: r.borrowers?.barangay, address: r.borrowers?.address,
      due: st.nextAmount || r.instalment_due, due_date: st.nextDue || r.due_date,
      overdue_instalments: st.overdueCount, overdue_amount: st.overdueAmount,
    });
  }
  // Arrears first: the point of a round is to reach the accounts that are behind.
  sheet.sort((a, b) => (b.overdue_amount - a.overdue_amount) || String(a.due_date).localeCompare(String(b.due_date)));
  res.json({ data: sheet, as_of: onDate });
}));

/** POST /api/payments/:repaymentId — a single counter payment. */
router.post("/:repaymentId", requireCap("payment.record"), validate(schemas.payment),
  asyncRoute(async (req, res) => {
    // R1: the same request sent again (same client_key) gets the first answer, not a second payment.
    const key = req.body.client_key ? `${req.user.id}:${req.body.client_key}` : null;
    const { replayed, value: result } = await idempotent(key, () => postPayment({ req, repaymentId: Number(req.params.repaymentId), entry: req.body }));
    res.status(replayed ? 200 : 201).json({ data: result.payment, loan: result.loan, emailed: result.emailed, ...(replayed ? { replayed: true } : {}) });
  }));

/** POST /api/payments/runs — a field round, posted as one submission. */
router.post("/runs", requireCap("payment.record"), validate(schemas.collectionRun),
  asyncRoute(async (req, res) => {
    const { collected_on, collector, method, notes, lines } = req.body;
    if (collected_on > phToday()) {
      return res.status(422).json({ error: "A collection run cannot be dated in the future." });
    }

    const run = unwrap(await admin().from("collection_runs").insert({
      collected_on, collector, method, notes, posted_by: req.user.full_name,
    }).select().single(), "create run");

    // Sequential, not parallel. Each posting reads the balance it settles
    // against, and two payments racing on one account is how a ledger ends up
    // out of balance. A failing line does not discard the round.
    const results = [];
    const ors = new Set();
    for (const line of lines) {
      const or = String(line.receipt_no || "").trim();
      if (or && ors.has(or)) { results.push({ ok: false, repayment_id: line.repayment_id, error: `OR ${or} appears twice in this round.` }); continue; }
      if (or) ors.add(or);
      try {
        const r = await postPayment({
          req, repaymentId: line.repayment_id,
          entry: { amount: line.amount, paid_on: collected_on, method: line.method || method,
                   receipt_no: line.receipt_no, notes },
          runId: run.id,
        });
        results.push({ ok: true, repayment_id: line.repayment_id, payment: r.payment });
      } catch (err) {
        results.push({ ok: false, repayment_id: line.repayment_id, error: err.message });
      }
    }

    const posted = results.filter((r) => r.ok);
    const total = posted.reduce((t, r) => t + Number(r.payment.amount), 0);
    await audit.record(req, { module: "Collections", action: `Posted collection run — ${posted.length} payment(s)`,
                              record: run.run_ref, updatedValue: `${collector} · ${total}` });

    res.status(201).json({
      run: run.run_ref, posted: posted.length, failed: results.length - posted.length, total, results,
    });
  }));

/** GET /api/payments/arrears */
router.get("/arrears", requireCap("view.program"), asyncRoute(async (req, res) => {
  const { data } = await req.db.from("v_arrears").select("*").order("days_in_arrears", { ascending: false });
  res.json({ data: data || [] });
}));

// ── posting ─────────────────────────────────────────────────────────────────
// R1: payments to one loan are posted one at a time, so neither starts from a stale balance.
function postPayment(args) { return withLock(`repayment:${args.repaymentId}`, () => postPaymentLocked(args)); }

async function postPaymentLocked({ req, repaymentId, entry, runId = null }) {
  const db = admin();
  const r = unwrap(await db.from("repayments").select("*, borrowers(full_name, email)").eq("id", repaymentId).single(), "read loan");
  if (r.balance <= 0) throw Object.assign(new Error("This loan is already fully repaid."), { status: 409 });

  // R1: an official receipt is issued once; the same OR number recorded twice is the same payment twice.
  // OR1 (28 Nov): required. A payment never gets a made-up receipt number.
  const or = String(entry.receipt_no || "").trim();
  if (!or) throw Object.assign(new Error("Enter the OR number from the receipt you issued. Nothing was saved."), { status: 422 });
  {
    const { data: dup } = await db.from("payments").select("payment_ref, paid_on, repayment_id").eq("receipt_no", or).limit(1).maybeSingle();
    if (dup) throw Object.assign(new Error(`OR ${or} is already recorded (${dup.payment_ref}, ${dup.paid_on}). Nothing was saved.`), { status: 409 });
  }

  const paidOn = entry.paid_on || phToday();
  if (paidOn > phToday()) {
    throw Object.assign(new Error("A payment cannot be dated in the future."), { status: 422 });
  }

  // Never accepts more than is owed; the excess is refunded at the counter.
  const s = loan.settle({ loaned: Number(r.loaned), paid: Number(r.paid), balance: Number(r.balance),
                          requested: Number(entry.amount), penalties: Number(r.penalty_total || 0) - Number(r.penalty_waived || 0) });   // 029: waived penalty is not owed

  const { data: sched } = await db.from("payment_schedules")
    .select("*").eq("repayment_id", repaymentId).order("instalment");
  const settled = loan.applyToSchedule(sched || [], s.applied);
  const st = loan.scheduleState(settled.schedule, paidOn);

  const payment = unwrap(await db.from("payments").insert({
    repayment_id: repaymentId,
    payment_ref: `PAY-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`,
    receipt_no: or.slice(0, 40),
    paid_on: paidOn, amount: s.applied, method: entry.method || "Cash",
    balance_after: s.newBalance, recorded_by: req.user.full_name, collection_run_id: runId,
  }).select().single(), "record payment");

  for (const row of settled.schedule) {
    await db.from("payment_schedules").update({
      paid_amount: row.paid_amount, status: row.status, paid_on: row.paid_on,
    }).eq("repayment_id", repaymentId).eq("instalment", row.instalment);
  }

  unwrap(await db.from("repayments").update({
    paid: s.newPaid, balance: s.newBalance, status: s.status,
    instalment_due: st.nextAmount || 0, due_date: st.nextDue || r.due_date,
  }).eq("id", repaymentId), "update loan");

  if (s.newBalance <= 0) {
    await db.from("loan_applications").update({ status: "Closed" }).eq("ref", r.ref);
    if (r.borrower_id) {
      await db.from("borrowers").update({ status: "Settled", settled_at: new Date().toISOString() })
        .eq("id", r.borrower_id);
    }
  }

  let emailed = { sent: false, reason: "no address on file" };
  if (r.borrowers?.email) {
    const tpl = mail.templates.paymentReceived({
      name: r.borrowers.full_name, ref: r.ref, amount: s.applied,
      receipt: payment.receipt_no, method: payment.method, paidOn,
      balance: s.newBalance, settled: s.newBalance <= 0,
    });
    emailed = await mail.send({ to: r.borrowers.email, ...tpl, log: req.log });
  }

  // IMP-03: the borrower hears about the payment from the server.
  const { data: owner } = await db.from("loan_applications").select("borrower_user_id").eq("ref", r.ref).maybeSingle();
  await notify(req, { userId: owner?.borrower_user_id ?? null, roles: s.newBalance <= 0 ? PROGRAMME_STAFF : [],   // NOTIF1
                      title: s.newBalance <= 0 ? "Loan Paid in Full" : "Payment Recorded",
                      message: `${r.ref} — payment of ₱${s.applied.toLocaleString("en-PH")} recorded; balance ₱${s.newBalance.toLocaleString("en-PH")}.`,
                      type: "payment", module: "accounts", recordLabel: r.ref });

  await audit.record(req, {
    module: "Collections",
    action: `Recorded payment ${s.applied} · ${payment.method} · ${payment.receipt_no}`,
    record: r.ref, previousValue: String(r.balance), updatedValue: String(s.newBalance),
  });

  return { payment, loan: { ref: r.ref, paid: s.newPaid, balance: s.newBalance, status: s.status,
                            next_due: st.nextDue, next_amount: st.nextAmount, refund: s.refund }, emailed };
}

module.exports = router;
module.exports.postPayment = postPayment;   // R1: for tests
