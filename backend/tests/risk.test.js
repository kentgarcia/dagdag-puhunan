"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { riskScores, fitLogistic, WEIGHTS } = require("../src/lib/risk");

const S = (dueDate, status = "Pending", amount = 1000, paidOn = null) => ({ dueDate, amount, paidAmount: status === "Paid" ? amount : 0, status, paidOn });
const base = { ref: "A", barangay: "Narra", status: "Active", loaned: 6000, balance: 4000, due: 1000, dueDate: "2026-12-05" };

test("a loan paid on time scores Low; one behind scores High, with reasons in words", () => {
  const good = { ...base, ref: "G", schedule: [S("2026-09-05", "Paid", 1000, "2026-09-04"), S("2026-10-05", "Paid", 1000, "2026-10-01"), S("2026-11-05", "Paid", 1000, "2026-11-05"), S("2026-12-05")] };
  const bad = { ...base, ref: "B", status: "Overdue", schedule: [S("2026-09-05", "Paid", 1000, "2026-09-20"), S("2026-10-05"), S("2026-11-05"), S("2026-12-05")], penalties: 1 };
  const r = riskScores({ today: "2026-11-23", loans: [good, bad] });
  const g = r.loans.find(x => x.ref === "G"), b = r.loans.find(x => x.ref === "B");
  assert.strictEqual(g.band, "Low");
  assert.strictEqual(b.band, "High");
  assert.ok(b.score > g.score);
  assert.strictEqual(r.loans[0].ref, "B", "highest first");
  assert.deepStrictEqual(b.reasons.map(x => x.text), ["3 of 3 instalments due so far missed or paid late", "Earliest unpaid instalment is 49 days past due", "₱2,000 behind schedule"]);
});

test("missing data is said, and counts as neutral", () => {
  const r = riskScores({ today: "2026-11-23", loans: [{ ...base, schedule: [] }] });
  assert.ok(r.loans[0].notes.some(n => /No business income/.test(n)) && r.loans[0].notes.some(n => /No sales recorded/.test(n)));
  assert.strictEqual(r.loans[0].score, Math.round(100 / (1 + Math.exp(2.2))));
});

test("falling Kuwaderno sales and a heavy instalment raise the score", () => {
  const sales = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m, i) => ({ month: m, sales: [20000, 20000, 20000, 9000, 9000][i] }));
  const r = riskScores({ today: "2026-11-23", loans: [{ ...base, sales, income: 4000, costs: 1000 }] });
  const t = r.loans[0].reasons.map(x => x.text).join(" | ");
  assert.match(t, /sales fell 55%/); assert.match(t, /33% of net monthly business income/);
});

test("the barangay rate uses other loans only, and only with at least 3 of them", () => {
  const mk = (ref, status) => ({ ...base, ref, status });
  const few = riskScores({ today: "2026-11-23", loans: [mk("A", "Active"), mk("B", "Overdue"), mk("C", "Overdue")] });
  assert.ok(!few.loans.find(x => x.ref === "A").reasons.some(x => x.factor === "areaRate"));
  const many = riskScores({ today: "2026-11-23", loans: [mk("A", "Active"), mk("B", "Overdue"), mk("C", "Overdue"), mk("D", "Overdue")] });
  assert.ok(many.loans.find(x => x.ref === "A").reasons.some(x => x.text === "In this barangay, 3 of 3 other loans are overdue"));
});

test("closed loans are not scored", () => {
  const r = riskScores({ today: "2026-11-23", loans: [{ ...base, status: "Closed", balance: 0 }] });
  assert.strictEqual(r.loans.length, 0);
});

test("fitLogistic recovers the direction of known weights", () => {
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const truth = { bias: -1, lateShare: 3, arrears: 2, cleanHistory: -1.5 };
  const samples = Array.from({ length: 600 }, () => {
    const x = { lateShare: rnd(), arrears: rnd() * 0.5, cleanHistory: rnd() < 0.3 ? 1 : 0 };
    const p = 1 / (1 + Math.exp(-(truth.bias + truth.lateShare * x.lateShare + truth.arrears * x.arrears + truth.cleanHistory * x.cleanHistory)));
    return { x, y: rnd() < p ? 1 : 0 };
  });
  const w = fitLogistic(samples);
  assert.ok(w.lateShare > 1.5 && w.arrears > 0 && w.cleanHistory < -0.5, JSON.stringify(w));
  assert.ok(Object.keys(WEIGHTS).every(k => k in w));
});
