"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { proposePlan, seasonalIndex, LIMITS } = require("../src/lib/cashflow");
const { buildSchedule } = require("../src/lib/loan");

const TODAY = "2026-11-23";
const logs = (pairs) => pairs.map(([m, s]) => ({ period_month: m, sales: s }));
const sched = (principal, term, start = "2026-11-01") => buildSchedule({ principal, termMonths: term, startDate: start });

// A sari-sari store: busy in December (holidays) and June (school opening), lean in Jan–Feb.
const STORE = logs([["2026-01-01", 18000], ["2026-02-01", 17000], ["2026-03-01", 24000], ["2026-04-01", 25000],
  ["2026-05-01", 27000], ["2026-06-01", 36000], ["2026-07-01", 26000], ["2026-08-01", 25000],
  ["2026-09-01", 24000], ["2026-10-01", 26000], ["2026-11-01", 30000], ["2025-12-01", 42000]]);

test("seasonal index: a month's sales over the average month", () => {
  const idx = seasonalIndex(logs([["2026-01-01", 10000], ["2026-02-01", 20000], ["2026-03-01", 30000]]));
  assert.equal(idx.mean, 20000);
  assert.deepEqual(idx.byMonth, { 1: 0.5, 2: 1, 3: 1.5 });
});

test("lean months ask for less, peak months for more, same total", () => {
  const plan = proposePlan({ schedule: sched(20000, 6), logs: STORE, today: TODAY });
  const by = Object.fromEntries(plan.rows.map((r) => [r.due_date.slice(5, 7), r.new_amount]));
  assert.ok(by["12"] > by["01"], "December (peak) is above January (lean)");
  assert.ok(by["02"] < plan.rows[0].old_amount, "February is below the old instalment");
  assert.equal(plan.rows.reduce((t, r) => t + r.new_amount, 0), plan.total);
  assert.equal(plan.basis.monthsUsed, 12);
});

test("refuses with fewer than 3 months of sales", () => {
  assert.throws(() => proposePlan({ schedule: sched(10000, 6), logs: STORE.slice(0, 2), today: TODAY }), /at least 3 months/);
});

test("refuses when fewer than 2 future instalments are left", () => {
  const s = sched(6000, 6, "2026-04-01");
  assert.throws(() => proposePlan({ schedule: s, logs: STORE, today: TODAY }), /At least 2 unpaid/);
});

test("paid, partial and past instalments are never touched", () => {
  const s = sched(12000, 6, "2026-09-01");
  s[0].status = "Paid"; s[0].paid_amount = s[0].amount;      // due Oct, paid
  s[2].status = "Partial"; s[2].paid_amount = 100;            // due Dec, partly paid
  const plan = proposePlan({ schedule: s, logs: STORE, today: TODAY });
  const nums = plan.rows.map((r) => r.instalment);
  assert.ok(!nums.includes(1) && !nums.includes(3));
  assert.ok(plan.rows.every((r) => r.due_date >= TODAY));
});

test("flat sales leave the schedule as it is", () => {
  const flat = logs([["2026-01-01", 20000], ["2026-02-01", 20000], ["2026-03-01", 20000], ["2026-12-01", 20000], ["2026-06-01", 20000]]);
  const plan = proposePlan({ schedule: sched(12000, 6), logs: flat, today: TODAY });
  assert.equal(plan.changed, false);
});

test("an instalment above 15% of that month's expected sales is flagged", () => {
  const small = logs([["2026-01-01", 3000], ["2026-02-01", 3000], ["2026-03-01", 3000]]);
  const plan = proposePlan({ schedule: sched(30000, 6), logs: small, today: TODAY });
  assert.ok(plan.flags.length > 0);
  assert.match(plan.flags[0].message, /more than 15%/);
});

test("property: 1,000 random loans and sales series keep the total exactly and stay in bounds", () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < 1000; k++) {
    const term = 3 + Math.floor(rand() * 10);
    const principal = 5000 + Math.floor(rand() * 95) * 1000 + Math.floor(rand() * 4) * 25;
    const s = sched(principal, term, `2026-${String(1 + Math.floor(rand() * 11)).padStart(2, "0")}-15`);
    const paid = Math.floor(rand() * 2);
    for (let i = 0; i < paid; i++) { s[i].status = "Paid"; s[i].paid_amount = s[i].amount; }
    const nMonths = 3 + Math.floor(rand() * 10);
    const ls = [];
    for (let m = 0; m < nMonths; m++) {
      ls.push({ period_month: `2026-${String(m + 1).padStart(2, "0")}-01`, sales: Math.floor(rand() * 60000) });
    }
    if (ls.every((l) => l.sales === 0)) ls[0].sales = 1000;
    let plan;
    try { plan = proposePlan({ schedule: s, logs: ls, today: "2026-01-01" }); }
    catch (e) { assert.match(e.message, /At least 2 unpaid|zero/); continue; }
    const sum = Math.round(plan.rows.reduce((t, r) => t + r.new_amount, 0) * 100);
    assert.equal(sum, Math.round(plan.total * 100), `loan ${k}: total kept`);
    for (const r of plan.rows) {
      assert.ok(r.new_amount > 0, `loan ${k}: instalment ${r.instalment} above zero`);
      // The last row may carry a sub-step rounding remainder beyond the band (as buildSchedule's last row does).
      const slack = LIMITS.step;
      assert.ok(r.new_amount >= r.old_amount * LIMITS.minFactor - slack, `loan ${k}: instalment ${r.instalment} not below the band`);
      assert.ok(r.new_amount <= r.old_amount * LIMITS.maxFactor + slack, `loan ${k}: instalment ${r.instalment} not above the band`);
    }
  }
});
