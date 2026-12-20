"use strict";
const { phToday } = require("./phdate");
/**
 * Loan arithmetic.
 *
 * Kept in one module because these three rules were each got wrong at least
 * once when they lived inline in a component:
 *
 *   - a schedule whose instalments do not sum to the principal leaves a few
 *     pesos outstanding on a settled loan
 *   - a payment applied without a cap records more collected than was lent
 *   - arrears cleared newest-first do not match how a cooperative settles
 */

const WEIGHTS = { financial: 0.40, character: 0.35, viability: 0.25 };

/** Zero-interest. The final instalment absorbs the rounding remainder. */
function buildSchedule({ principal, termMonths, startDate }) {
  const base = Math.floor((principal / termMonths) / 50) * 50;
  const rows = [];
  let remaining = principal;
  const start = new Date(startDate);
  for (let i = 1; i <= termMonths; i++) {
    const due = new Date(start);
    due.setMonth(due.getMonth() + i);
    const amount = i === termMonths ? remaining : Math.min(base, remaining);
    remaining -= amount;
    rows.push({
      instalment: i,
      due_date: due.toISOString().slice(0, 10),
      amount,
      paid_amount: 0,
      status: "Pending",
      paid_on: null,
    });
  }
  const total = rows.reduce((t, r) => t + r.amount, 0);
  if (Math.abs(total - principal) > 0.01) {
    throw new Error(`Schedule totals ${total} but the principal is ${principal}`);
  }
  return rows;
}

/** Oldest instalment first — how arrears are actually cleared at the counter. */
function applyToSchedule(schedule, amount) {
  let left = amount;
  const today = phToday();
  const rows = (schedule || []).map((r) => ({ ...r }));
  for (const row of rows) {
    if (left <= 0) break;
    if (row.status === "Paid") continue;
    const owing = row.amount - row.paid_amount;
    const take = Math.min(owing, left);
    row.paid_amount += take;
    left -= take;
    if (row.paid_amount >= row.amount) { row.status = "Paid"; row.paid_on = today; }
    else if (row.paid_amount > 0) { row.status = "Partial"; }
  }
  return { schedule: rows, unapplied: left };
}

function scheduleState(schedule, today = phToday()) {
  const rows = schedule || [];
  const next = rows.find((r) => r.status !== "Paid");
  const overdue = rows.filter((r) => r.status !== "Paid" && r.due_date < today);
  return {
    nextDue: next?.due_date ?? null,
    nextAmount: next ? next.amount - next.paid_amount : 0,
    overdueCount: overdue.length,
    overdueAmount: overdue.reduce((t, r) => t + (r.amount - r.paid_amount), 0),
    paidCount: rows.filter((r) => r.status === "Paid").length,
    total: rows.length,
  };
}

/**
 * Never accepts more than is owed. Overpayment is refunded at the counter, not
 * absorbed into a ledger that then cannot balance.
 */
// 014: penalties are owed on top of the amount loaned, so the ledger is
// paid + balance = loaned + penalties.
function settle({ loaned, paid, balance, requested, penalties = 0 }) {
  const applied = Math.min(Number(requested), balance);
  if (!(applied > 0)) throw new Error("Enter the amount received.");
  const newPaid = paid + applied;
  const newBalance = balance - applied;
  if (Math.abs(newPaid + newBalance - loaned - Number(penalties || 0)) > 0.01) {
    throw new Error("Payment refused: this would leave the loan ledger out of balance.");
  }
  return { applied, refund: Number(requested) - applied, newPaid, newBalance,
           status: newBalance <= 0 ? "Closed" : "Active" };
}

const weightedScore = (s) =>
  +(s.financial * WEIGHTS.financial + s.character * WEIGHTS.character + s.viability * WEIGHTS.viability).toFixed(2);

const band = (total) =>
  total >= 7.5 ? "Recommended for Approval" : total >= 5.0 ? "Conditional - Needs Review" : "Not Recommended";

module.exports = { WEIGHTS, buildSchedule, applyToSchedule, scheduleState, settle, weightedScore, band };
