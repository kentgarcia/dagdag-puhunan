"use strict";
const { phToday } = require("./phdate");
/**
 * Kuwaderno AI · cash-flow-adaptive repayment plans (N1, migration 015).
 *
 * A borrower's monthly sales give each calendar month a seasonal index
 * (that month's sales over the borrower's average month). The REMAINING,
 * untouched instalments are re-weighted by the index of the month they fall
 * due, so lean months ask for less and peak months for more.
 *
 * Rules that make it safe to put in front of a person for approval:
 *   - the total of the instalments re-planned never changes (zero interest stays zero)
 *   - each instalment stays between MIN_FACTOR and MAX_FACTOR of what it was
 *     (Field et al., AER 2013: unbounded flexibility raised default)
 *   - nothing is planned from fewer than MIN_MONTHS months of sales
 *   - an instalment above AFFORDABILITY_SHARE of that month's expected sales is
 *     flagged for the officer, not hidden
 *
 * The same function runs in the browser's demo mode (work.jsx), so both paths
 * propose the same plan from the same numbers.
 */

const LIMITS = Object.freeze({
  minFactor: 0.6,
  maxFactor: 1.4,
  minMonths: 3,
  affordabilityShare: 0.15,
  step: 50,
});

const round2 = (n) => Math.round(n * 100) / 100;
const monthOf = (isoDate) => Number(String(isoDate).slice(5, 7));

/** Seasonal index per calendar month (1–12) from monthly sales logs. */
function seasonalIndex(logs) {
  const usable = (logs || []).filter((l) => Number(l.sales) >= 0 && l.period_month);
  if (!usable.length) return { mean: 0, byMonth: {}, months: 0 };
  const mean = usable.reduce((t, l) => t + Number(l.sales), 0) / usable.length;
  const sums = {}, counts = {};
  for (const l of usable) {
    const m = monthOf(l.period_month);
    sums[m] = (sums[m] || 0) + Number(l.sales);
    counts[m] = (counts[m] || 0) + 1;
  }
  const byMonth = {};
  for (const m of Object.keys(sums)) byMonth[m] = mean > 0 ? round2(sums[m] / counts[m] / mean) : 1;
  return { mean: round2(mean), byMonth, months: usable.length };
}

/**
 * Bounded proportional fit: amounts proportional to the weights, each kept within
 * [lo_i, hi_i], summing to `total`. Rows that hit a bound are fixed and the rest
 * re-shared, until nothing moves.
 */
function fitWithinBounds(weights, lo, hi, total) {
  const n = weights.length;
  const fixed = new Array(n).fill(null);
  for (let pass = 0; pass < n + 1; pass++) {
    const free = [...Array(n).keys()].filter((i) => fixed[i] === null);
    const left = total - fixed.reduce((t, v) => t + (v ?? 0), 0);
    const wsum = free.reduce((t, i) => t + weights[i], 0);
    let moved = false;
    for (const i of free) {
      const v = wsum > 0 ? (left * weights[i]) / wsum : left / free.length;
      if (v < lo[i]) { fixed[i] = lo[i]; moved = true; }
      else if (v > hi[i]) { fixed[i] = hi[i]; moved = true; }
    }
    if (!moved) {
      return weights.map((w, i) => fixed[i] ?? (wsum > 0 ? (left * w) / wsum : left / free.length));
    }
  }
  return fixed.map((v, i) => v ?? lo[i]);
}

/**
 * Rounds to `step` pesos, then puts the rounding difference on the instalment
 * with the most room, so the total is exact and the bounds still hold.
 */
function roundKeepingTotal(amounts, lo, hi, total, step) {
  const out = amounts.map((a) => Math.max(step, Math.round(a / step) * step));
  let diff = round2(total - out.reduce((t, a) => t + a, 0));
  // Move whole steps first, toward the rows with the most room in that direction.
  let guard = 0;
  while (Math.abs(diff) >= step && guard++ < 10000) {
    const dir = diff > 0 ? 1 : -1;
    let best = -1, room = -Infinity;
    out.forEach((a, i) => {
      const r = dir > 0 ? hi[i] - a : a - Math.max(lo[i], step);
      if (r >= step && r > room) { room = r; best = i; }
    });
    if (best < 0) break;
    out[best] += dir * step;
    diff = round2(diff - dir * step);
  }
  // The few centavos or pesos left go to the last instalment, as buildSchedule does.
  out[out.length - 1] = round2(out[out.length - 1] + diff);
  return out;
}

/**
 * schedule: payment_schedules rows ({instalment, due_date, amount, paid_amount, status})
 * logs:     sales_logs rows ({period_month, sales})
 * today:    'YYYY-MM-DD'
 * Throws an Error with a plain message when no plan can be made.
 */
function proposePlan({ schedule, logs, today = phToday(), limits = LIMITS }) {
  const L = { ...LIMITS, ...limits };
  const future = (schedule || [])
    .filter((r) => r.status === "Pending" && Number(r.paid_amount || 0) === 0 && r.due_date >= today)
    .sort((a, b) => a.instalment - b.instalment);
  if (future.length < 2) {
    throw new Error("At least 2 unpaid future instalments are needed to re-plan this loan.");
  }
  const idx = seasonalIndex(logs);
  if (idx.months < L.minMonths) {
    throw new Error(`Record at least ${L.minMonths} months of sales first (${idx.months} so far).`);
  }
  if (!(idx.mean > 0)) throw new Error("The recorded sales are all zero, so there is no pattern to follow.");

  const old = future.map((r) => Number(r.amount));
  const total = round2(old.reduce((t, a) => t + a, 0));
  const factors = future.map((r) => {
    const f = idx.byMonth[monthOf(r.due_date)];
    return f === undefined ? 1 : Math.min(L.maxFactor, Math.max(L.minFactor, f));
  });
  const weights = factors.map((f, i) => f * old[i]);
  const lo = old.map((a) => a * L.minFactor);
  const hi = old.map((a) => a * L.maxFactor);
  const fitted = fitWithinBounds(weights, lo, hi, total);
  const amounts = roundKeepingTotal(fitted, lo, hi, total, L.step);

  const rows = future.map((r, i) => ({
    instalment: r.instalment,
    due_date: r.due_date,
    old_amount: old[i],
    new_amount: amounts[i],
    index: idx.byMonth[monthOf(r.due_date)] ?? null,
  }));
  const flags = rows
    .map((r) => {
      const expected = idx.mean * (r.index ?? 1);
      return r.new_amount > L.affordabilityShare * expected
        ? { instalment: r.instalment, due_date: r.due_date, amount: r.new_amount, expectedSales: round2(expected),
            message: `₱${r.new_amount.toLocaleString("en-PH")} is more than ${Math.round(L.affordabilityShare * 100)}% of the sales expected that month.` }
        : null;
    })
    .filter(Boolean);
  const changed = rows.some((r) => Math.abs(r.new_amount - r.old_amount) >= 0.01);
  return {
    rows,
    total,
    changed,
    flags,
    basis: { method: "cashflow-v1", mean: idx.mean, byMonth: idx.byMonth, monthsUsed: idx.months, limits: L },
  };
}

module.exports = { LIMITS, seasonalIndex, proposePlan, fitWithinBounds, roundKeepingTotal };
