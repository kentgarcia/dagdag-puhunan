"use strict";
/**
 * P1 · Bantay-Bayad — explainable repayment early warning.
 *
 * A 0–100 score for each open loan: the chance-like output of a logistic model
 * over eight things the system already records, with the three that push the
 * score up most written out in words. It ranks follow-up visits; it is never
 * used to approve, reject, price or penalise a loan.
 *
 * The weights are STARTING weights set from the direction of the evidence
 * (late payment history, arrears, repayment burden, falling sales, local
 * default rates — see the innovation document's R2 and R3) because the
 * programme has no history of defaults to learn from yet. No accuracy is
 * claimed. fitLogistic() re-fits them from real outcomes once a pilot has them.
 *
 * The same function runs in the browser (demo mode); tests keep them equal.
 */

const DAY = 86400000;
const WEIGHTS = {
  bias: -2.2,
  lateShare: 2.5,      // share of instalments due so far that were missed or paid late
  daysOverdue: 1.2,    // days past the earliest unpaid due date, per 30 (capped at 60)
  arrears: 3.0,        // amount behind schedule, as a share of the loan
  burden: 3.0,         // instalment above 30% of net monthly business income
  salesDrop: 2.0,      // fall in the last two months' sales against the months before (Kuwaderno)
  areaRate: 1.5,       // share of OTHER loans in the same barangay that are overdue
  penalties: 0.4,      // penalties applied (up to 3)
  cleanHistory: -0.8,  // an earlier loan repaid in full with no penalty
};
const BANDS = [{ min: 67, label: "High" }, { min: 34, label: "Watch" }, { min: 0, label: "Low" }];
const OPEN = ["Active", "Released", "Overdue"];

const dayNum = (iso) => Math.floor(Date.parse(String(iso).slice(0, 10) + "T00:00:00Z") / DAY);
const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const peso = (n) => "₱" + Math.round(n).toLocaleString("en-US");
const sigmoid = (z) => 1 / (1 + Math.exp(-z));

function features(l, ctx) {
  const t = dayNum(ctx.today);
  const sched = (l.schedule || []).filter((s) => s.status !== "Waived");
  const dueSoFar = sched.filter((s) => dayNum(s.dueDate) < t);
  const missed = dueSoFar.filter((s) => s.status !== "Paid");
  const late = dueSoFar.filter((s) => s.status === "Paid" && s.paidOn && dayNum(s.paidOn) > dayNum(s.dueDate));
  const firstUnpaid = missed.map((s) => dayNum(s.dueDate)).sort((a, b) => a - b)[0];
  const daysOver = firstUnpaid != null ? t - firstUnpaid : (l.status === "Overdue" && l.dueDate ? Math.max(1, t - dayNum(l.dueDate)) : 0);
  const expected = dueSoFar.reduce((x, s) => x + Number(s.amount || 0), 0);
  const paidSoFar = dueSoFar.reduce((x, s) => x + Number(s.paidAmount || 0), 0);
  const behind = Math.max(0, expected - paidSoFar);
  const income = Number(l.income || 0), costs = Number(l.costs || 0), net = income - costs;
  const instalment = Number(l.due || 0);
  const sales = (l.sales || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month))).map((s) => Number(s.sales || 0));
  let drop = null;
  if (sales.length >= 4) {
    const recent = (sales[sales.length - 1] + sales[sales.length - 2]) / 2;
    const before = sales.slice(0, -2).reduce((x, v) => x + v, 0) / (sales.length - 2);
    drop = before > 0 ? clip(1 - recent / before, 0, 1) : 0;
  }
  const area = ctx.area[l.barangay] || { n: 0, overdue: 0 };
  const others = area.n - 1, othersOver = area.overdue - (l.status === "Overdue" ? 1 : 0);
  return {
    raw: { dueSoFar: dueSoFar.length, missed: missed.length, late: late.length, daysOver, behind, net, instalment, drop, sales: sales.length,
           others, othersOver, penalties: Number(l.penalties || 0), cleanHistory: !!l.priorClean },
    x: {
      lateShare: dueSoFar.length ? (missed.length + late.length) / dueSoFar.length : 0,
      daysOverdue: clip(daysOver, 0, 60) / 30,
      arrears: Number(l.loaned) > 0 ? clip(behind / Number(l.loaned), 0, 1) : 0,
      burden: net > 0 && instalment > 0 ? clip(instalment / net - 0.3, 0, 1.2) : 0,
      salesDrop: drop ?? 0,
      areaRate: others >= 3 ? clip(othersOver / others, 0, 1) : 0,
      penalties: clip(Number(l.penalties || 0), 0, 3),
      cleanHistory: l.priorClean ? 1 : 0,
    },
  };
}

function words(k, r) {
  switch (k) {
    case "lateShare": return `${r.missed + r.late} of ${r.dueSoFar} instalment${r.dueSoFar > 1 ? "s" : ""} due so far ${r.late && !r.missed ? "paid late" : r.late ? "missed or paid late" : "not yet paid"}`;
    case "daysOverdue": return `Earliest unpaid instalment is ${r.daysOver} day${r.daysOver > 1 ? "s" : ""} past due`;
    case "arrears": return `${peso(r.behind)} behind schedule`;
    case "burden": return `Instalment ${peso(r.instalment)} is ${Math.round(r.instalment / r.net * 100)}% of net monthly business income`;
    case "salesDrop": return `Recorded sales fell ${Math.round(r.drop * 100)}% in the last two months (Kuwaderno)`;
    case "areaRate": return `In this barangay, ${r.othersOver} of ${r.others} other loans are overdue`;
    case "penalties": return `${r.penalties} penalt${r.penalties > 1 ? "ies" : "y"} applied`;
    case "cleanHistory": return "An earlier loan was repaid in full with no penalty";
    default: return k;
  }
}

/**
 * @param {object} o  { loans, today, weights? }
 *   loans [{ ref, name, barangay, status, loaned, balance, due, dueDate, schedule, penalties, income, costs, sales, priorClean }]
 *   Closed loans may be included: they count toward the barangay rate only.
 */
function riskScores(o) {
  const { loans = [], today, weights = WEIGHTS } = o;
  const area = {};
  for (const l of loans) {
    if (!OPEN.includes(l.status)) continue;
    const a = area[l.barangay] || (area[l.barangay] = { n: 0, overdue: 0 });
    a.n++; if (l.status === "Overdue") a.overdue++;
  }
  const out = [];
  for (const l of loans) {
    if (!OPEN.includes(l.status) || !(Number(l.balance) > 0)) continue;
    const f = features(l, { today, area });
    const parts = Object.keys(f.x).map((k) => ({ k, c: weights[k] * f.x[k] }));
    const z = weights.bias + parts.reduce((x, p) => x + p.c, 0);
    const score = Math.round(sigmoid(z) * 100);
    const up = parts.filter((p) => p.c > 0.05).sort((a, b) => b.c - a.c);
    const down = parts.filter((p) => p.c < -0.05).sort((a, b) => a.c - b.c);
    const notes = [];
    if (!(f.raw.net > 0)) notes.push("No business income on the assessment form: repayment burden not counted");
    if (f.raw.drop == null) notes.push(f.raw.sales ? "Fewer than 4 months of sales recorded: sales trend not counted" : "No sales recorded: sales trend not counted");
    out.push({ ref: l.ref, name: l.name || "", barangay: l.barangay || "", status: l.status, balance: Number(l.balance),
               score, band: BANDS.find((b) => score >= b.min).label,
               reasons: up.slice(0, 3).map((p) => ({ factor: p.k, text: words(p.k, f.raw), weight: +p.c.toFixed(2) })),
               helps: down.map((p) => ({ factor: p.k, text: words(p.k, f.raw), weight: +p.c.toFixed(2) })),
               notes });
  }
  out.sort((a, b) => b.score - a.score || String(a.ref).localeCompare(String(b.ref)));
  return { loans: out, counts: { High: out.filter((x) => x.band === "High").length, Watch: out.filter((x) => x.band === "Watch").length, Low: out.filter((x) => x.band === "Low").length },
           weights, bands: BANDS, startingWeights: weights === WEIGHTS };
}

/**
 * Re-fits the weights from real outcomes: samples [{ x: {feature: value}, y: 0|1 }].
 * Plain logistic regression by gradient descent with a small L2 penalty.
 * For use once the programme has outcomes; nothing calls it in the system yet.
 */
function fitLogistic(samples, { rate = 0.5, steps = 3000, l2 = 0.001 } = {}) {
  const keys = Object.keys(WEIGHTS).filter((k) => k !== "bias");
  const w = Object.fromEntries(keys.map((k) => [k, 0])); w.bias = 0;
  for (let s = 0; s < steps; s++) {
    const g = Object.fromEntries(keys.map((k) => [k, 0])); g.bias = 0;
    for (const { x, y } of samples) {
      const p = sigmoid(w.bias + keys.reduce((t, k) => t + w[k] * (x[k] || 0), 0));
      g.bias += p - y;
      for (const k of keys) g[k] += (p - y) * (x[k] || 0);
    }
    w.bias -= rate * g.bias / samples.length;
    for (const k of keys) w[k] -= rate * (g[k] / samples.length + l2 * w[k]);
  }
  return Object.fromEntries(Object.entries(w).map(([k, v]) => [k, +v.toFixed(3)]));
}

module.exports = { riskScores, fitLogistic, WEIGHTS, BANDS };
