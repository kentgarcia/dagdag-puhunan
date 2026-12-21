"use strict";
/**
 * R8 · payment reminders raised when staff sign in (migration 026).
 *
 * What a loan has to say today is decided by reminderEventsOf() in delinquency.js (the same code the
 * browser's demo mode runs). This file turns loan rows into events and attaches the borrower's own
 * notice where there is one; run_reminders() in the database records them once and writes the
 * notifications. Pure functions: the route does the reading and the writing.
 */
const { reminderEventsOf, reminderNotice, REMINDER_DIGEST } = require("./delinquency");

/** A repayments row with its payment_schedules → the loan shape delinquencyOf() reads. */
const loanShape = (r) => ({
  balance: Number(r.balance), dueDate: r.due_date, due: Number(r.instalment_due || 0),
  schedule: (r.payment_schedules || []).map((x) => ({ dueDate: x.due_date, amount: Number(x.amount), paidAmount: Number(x.paid_amount || 0), status: x.status })),
});

/** The unpaid part of the instalment that falls due on dueDate (or the loan's instalment when there is no schedule). */
const unpaidDue = (r, dueDate) => {
  const row = (r.payment_schedules || []).find((x) => x.due_date === dueDate && x.status !== "Paid");
  return row ? Math.max(0, Number(row.amount) - Number(row.paid_amount || 0)) : Math.min(Number(r.instalment_due || 0), Number(r.balance || 0));
};

/**
 * rows: open loans as read from repayments (id, ref, status, balance, instalment_due, due_date, payment_schedules).
 * → [{ repayment_id, ref, kind, key, announce, bucket, amount?, dueDate?, daysToDue? }]
 */
function planReminders(rows, today) {
  const plan = [];
  for (const r of rows || []) {
    if (!r || r.status === "Closed" || !(Number(r.balance) > 0)) continue;
    for (const ev of reminderEventsOf(loanShape(r), today)) {
      plan.push({ repayment_id: r.id, ref: r.ref, kind: ev.kind, key: ev.key, announce: ev.announce, bucket: ev.bucket,
                  ...(ev.dueDate ? { dueDate: ev.dueDate, daysToDue: ev.daysToDue, amount: unpaidDue(r, ev.dueDate) } : {}) });
    }
  }
  return plan;
}

/** The refs whose borrowers will get a notice (so the route knows whose accounts to look up). */
const refsNeedingOwners = (plan) => [...new Set(plan.filter((e) => e.announce && (e.kind === "due_soon" || e.kind === "due_today")).map((e) => e.ref))];

/**
 * plan + owners ({ ref: borrower user id }) → the arguments of run_reminders().
 * A borrower who has no online account has no notice to receive; the event is still recorded.
 */
function buildRun(plan, owners = {}) {
  const events = plan.map((e) => {
    const out = { repayment_id: e.repayment_id, ref: e.ref, kind: e.kind, key: e.key, announce: e.announce, bucket: e.bucket };
    const uid = owners[e.ref];
    const notice = e.announce && uid != null ? reminderNotice(e, { ref: e.ref, amount: e.amount }) : null;
    if (notice) Object.assign(out, { borrower_user_id: uid, title: notice.title, message: notice.message });
    return out;
  });
  return { events, digest: REMINDER_DIGEST };
}

module.exports = { planReminders, refsNeedingOwners, buildRun, loanShape };
