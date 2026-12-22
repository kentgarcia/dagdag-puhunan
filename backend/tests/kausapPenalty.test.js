"use strict";
// Kausap says the penalty so far on a late loan ("Why is this late?"), worked out by the page's own breakdown (penaltyBreakdown), handed over by
// the data mapping and worded by the engine. The figure is the one the officer's penalty dialog and the borrower's page show.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const K = require("../src/lib/kausap");
const PT = require("../src/lib/programTerms");
const DL = require("../src/lib/delinquency");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const TODAY = "2026-12-22";
let D;
test.before(async () => { D = await import(pathToFileURL(path.join(ROOT, "src/shell/kausapData.js")).href); });
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

// a loan with instalments of 1,650 due 50 and 20 days ago, none paid; penaltyTotal: what has been posted so far
const loan = (ref, name, dueDays, o = {}) => ({
  ref, name, barangay: "Narra", status: "Overdue", balance: 1650 * dueDays.length, due: 1650, dueDate: addDays(TODAY, -Math.max(...dueDays)), loaned: 9900, paid: 0, penaltyTotal: o.posted || 0,
  schedule: dueDays.map((n, i) => ({ instalment: i + 1, dueDate: addDays(TODAY, -n), amount: o.amount || 1650, status: "Pending", paidAmount: 0 })), paymentHistory: [], actions: [],
});
/** The page's penaltyBreakdown, over a schedule, with the real penalty rule. */
const penaltyOf = (r, today) => {
  const rows = r.schedule.map((i) => {
    const unpaid = Math.round((i.amount - i.paidAmount) * 100) / 100, days = Math.round((Date.parse(today) - Date.parse(i.dueDate)) / 86400000);
    const weeks = PT.penaltyWeeks(days);
    return unpaid > 0 && weeks ? { unpaid, weeks, penalty: PT.penaltyAmount(unpaid, days) } : null;
  }).filter(Boolean);
  const total = Math.round(rows.reduce((t, x) => t + x.penalty, 0) * 100) / 100, posted = Number(r.penaltyTotal) || 0;
  return { rows, total, posted, toPost: Math.max(0, Math.round((total - posted) * 100) / 100), weeks: rows.reduce((t, x) => t + x.weeks, 0) };
};
const ctxFor = (loans, withPenalty = true) => ({
  loans: [], apps: [], today: TODAY, barangays: ["Narra"], categories: [], now: "2026-12-22 10:00:00 PHT",
  accounts: loans.map((l) => ({ ref: l.ref, name: l.name, barangay: l.barangay, status: l.status, balance: l.balance, due: l.due, dueDate: l.dueDate })),
  can: () => true, whyZero: () => "x",
  cases: D.kausapCases(loans, TODAY, { caseOf: DL.caseOf, stages: DL.DELINQUENCY_STAGES, ...(withPenalty ? { penaltyOf } : {}) }),
});
const ask = (loans, ref, name, lang = "en", withPenalty = true) => K.answer("Why is this late?", ctxFor(loans, withPenalty), null, { langPref: lang, about: { ref, name } });
const text = (r) => r.lines.join("\n");

test("Kausap hands over the penalty so far with each late loan, and nothing when there is none or no provider", () => {
  const loans = [loan("DP-1", "Ana Cruz", [50, 20]), loan("DP-2", "Ben Reyes", [3]), loan("DP-3", "Cora Diaz", [10], { posted: 33 })];
  const by = Object.fromEntries(ctxFor(loans).cases.map((c) => [c.ref, c]));
  // 50 days late: ceil(50/7) = 8 weeks; 20 days: 3 weeks; 2% of 1,650 = 33 a week
  assert.deepStrictEqual(by["DP-1"].penalty, { total: 33 * 8 + 33 * 3, posted: 0, toPost: 363, weeks: 11, instalments: 2 });
  assert.deepStrictEqual(by["DP-3"].penalty, { total: 66, posted: 33, toPost: 33, weeks: 2, instalments: 1 });
  assert.strictEqual(by["DP-2"].penalty.total, 33, "one day past the due date is already a week (no grace days by default)");
  assert.ok(ctxFor(loans, false).cases.every((c) => c.penalty === null), "no provider, no figure: the mapping still works for callers that do not pass one");
  assert.strictEqual(D.kausapCases([loan("X", "No Penalty", [1])], TODAY, { caseOf: DL.caseOf, stages: DL.DELINQUENCY_STAGES, penaltyOf: () => ({ total: 0, rows: [] }) })[0].penalty, null);
});

test("Kausap says the penalty so far, in English and Filipino, with centavos only when there are some", () => {
  const loans = [loan("DP-1", "Ana Cruz", [50, 20]), loan("DP-3", "Cora Diaz", [10], { posted: 33 }), loan("DP-4", "Dan Evans", [10], { amount: 1655.5 })];
  const en = text(ask(loans, "DP-1", "Ana Cruz"));
  assert.match(en, /Penalty so far, by the programme's rule: ₱363 \(11 weeks on 2 instalments\)\. None of it has been posted to the loan yet; ₱363 is not yet posted\./);
  assert.match(en, /The cap and grace days are the system's defaults until the City confirms them\./);
  assert.match(text(ask(loans, "DP-3", "Cora Diaz")), /₱66 \(2 weeks on 1 instalment\)\. ₱33 has been posted to the loan; ₱33 is not yet posted\./);
  assert.match(text(ask(loans, "DP-4", "Dan Evans")), /₱66\.22 \(2 weeks on 1 instalment\)/, "a figure with centavos keeps them");
  const fil = text(ask(loans, "DP-1", "Ana Cruz", "fil"));
  assert.match(fil, /Multa hanggang ngayon, ayon sa patakaran ng programa: ₱363 \(11 linggo sa 2 hulog\)\. Wala pang naipost sa loan; ₱363 ang hindi pa naipost\./);
  assert.match(fil, /Ang limitasyon at palugit ay default ng sistema hanggang makumpirma ng Lungsod\./);
  assert.doesNotMatch(en + fil, /liab|guarant|must pay/i);
});

test("a single week says 'week', and a penalty ending in .50 keeps both decimals", () => {
  const loans = [loan("DP-6", "Gina Haro", [3], { amount: 1675 })];   // 3 days late = one week; 2% of 1,675 = 33.50
  assert.match(text(ask(loans, "DP-6", "Gina Haro")), /₱33\.50 \(1 week on 1 instalment\)/);
  assert.match(text(ask(loans, "DP-6", "Gina Haro", "fil")), /₱33\.50 \(1 linggo sa 1 hulog\)/);
});

test("Kausap says nothing of a penalty when the loan is not late, or no penalty has been worked out", () => {
  const fine = { ...loan("DP-5", "Eve Flores", [0]), status: "Active" };
  assert.doesNotMatch(text(ask([fine], "DP-5", "Eve Flores")), /Penalty/);
  assert.doesNotMatch(text(ask([loan("DP-1", "Ana Cruz", [50, 20])], "DP-1", "Ana Cruz", "en", false)), /Penalty so far/, "without the provider the answer is as before");
});

test("the page hands Kausap its own penalty breakdown, and the engine in the page says the same words", () => {
  assert.match(JSX, /kausapCases\(repayments\.map\(r => \(\{ \.\.\.r, barangay: barangayOf\(r\) \}\)\), today, \{ caseOf, stages: DELINQUENCY_STAGES, penaltyOf: penaltyBreakdown \}\)/);
  for (const needle of ["const pesoc = (n) => (Number.isInteger(Number(n)) ? peso(n)", "Penalty so far, by the programme's rule: ${pesoc(p.total)}", "Multa hanggang ngayon, ayon sa patakaran ng programa: ${pesoc(p.total)}",
    "The cap and grace days are the system's defaults until the City confirms them."]) {
    assert.ok(JSX.includes(needle), `the page's Kausap: ${needle}`);
    assert.ok(fs.readFileSync(path.join(ROOT, "backend/src/lib/kausap.js"), "utf8").includes(needle), `the API's Kausap: ${needle}`);
  }
});
