"use strict";
// R11 · a person's repayment record, worked out from the loans; and who counts as the same person.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { creditHistory, loanRecord, instalmentRecord, hasCleanEarlierLoan, personMatch, earlierLoansFor, chIdentity, CREDIT_LABELS, LOAN_OUTCOMES, CH_LONG_LATE_DAYS } = require("../src/lib/creditHistory");
const { delinquencyOf } = require("../src/lib/delinquency");

const ROOT = path.join(__dirname, "..", "..");
const BLOCK = /\/\/ <credit-history>[\s\S]*?\/\/ <\/credit-history>/;
const TODAY = "2026-12-21";
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

/** A loan of `n` monthly instalments of 1000 from `release`. lateBy[i]: days after the due date it was paid (0 on time, null unpaid). */
function loan(ref, release, lateBy, extra = {}) {
  const schedule = lateBy.map((late, i) => {
    const dueDate = addMonths(release, i + 1);
    return late === null ? { instalment: i + 1, dueDate, amount: 1000, paidAmount: 0, status: "Pending", paidOn: null }
                         : { instalment: i + 1, dueDate, amount: 1000, paidAmount: 1000, status: "Paid", paidOn: addDays(dueDate, late) };
  });
  const open = lateBy.some((x) => x === null);
  const pays = schedule.filter((x) => x.paidOn).map((x) => ({ date: x.paidOn, amount: 1000 }));
  return { ref, loaned: 1000 * lateBy.length, termMonths: lateBy.length, releasedOn: release, status: open ? "Active" : "Closed", balance: open ? 1000 * lateBy.filter((x) => x === null).length : 0, schedule, paymentHistory: pays, ...extra };
}

test("R11 the front end carries the same credit-history code as the API, byte for byte", () => {
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/creditHistory.js"), "utf8").match(BLOCK);
  const ui = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8").match(BLOCK);
  assert.ok(api && ui);
  assert.equal(ui[0], api[0], "edit both copies together");
});

test("R11 a first-time borrower has no record, and a loan with nothing due yet is too early to judge", () => {
  for (const none of [[], null, undefined]) { const h = creditHistory(none, TODAY); assert.equal(h.label, "none"); assert.equal(h.loanCount, 0); assert.equal(h.onTimeRate, null); assert.equal(h.avgDaysLate, null); }
  const fresh = creditHistory([loan("N", addDays(TODAY, -5), [null, null, null, null, null, null])], TODAY);
  assert.equal(fresh.label, "new"); assert.equal(fresh.dueCount, 0); assert.equal(fresh.onTimeRate, null);
});

test("R11 a borrower who always paid on or before the due date is Clean, with the streak to show for it", () => {
  const h = creditHistory([loan("A", "2025-01-10", [0, 0, 0, 0, 0, 0]), loan("B", "2025-09-10", [0, 0, 0, 0, 0, 0])], TODAY);
  assert.equal(h.label, "clean"); assert.equal(h.onTimeRate, 1); assert.equal(h.lateCount, 0); assert.equal(h.dueCount, 12);
  assert.equal(h.onTimeStreak, 12); assert.equal(h.loanCount, 2); assert.equal(h.closedCount, 2); assert.equal(h.borrowed, 12000);
  assert.deepEqual(h.loans.map((l) => l.outcome), ["closed_on_time", "closed_on_time"]);
  assert.equal(h.firstLoanOn, "2025-01-10"); assert.equal(h.lastLoanOn, "2025-09-10");
});

test("R11 paying ON the due date is on time; a day after is late by one day", () => {
  assert.equal(instalmentRecord({ dueDate: "2026-05-10", amount: 1000, paidAmount: 1000, status: "Paid", paidOn: "2026-05-10" }, TODAY).state, "on_time");
  assert.equal(instalmentRecord({ dueDate: "2026-05-10", amount: 1000, paidAmount: 1000, status: "Paid", paidOn: "2026-05-09" }, TODAY).state, "on_time", "early is on time");
  const late = instalmentRecord({ dueDate: "2026-05-10", amount: 1000, paidAmount: 1000, status: "Paid", paidOn: "2026-05-11" }, TODAY);
  assert.equal(late.state, "late"); assert.equal(late.daysLate, 1); assert.equal(late.open, false);
});

test("R11 one late payment among many is 'some late payments', with the average and the worst", () => {
  const h = creditHistory([loan("A", "2025-06-10", [0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0])], TODAY);
  assert.equal(h.label, "some_late"); assert.equal(h.lateCount, 1); assert.equal(h.dueCount, 12);
  assert.equal(h.onTimeRate, chRoundTest(11 / 12)); assert.equal(h.avgDaysLate, 5); assert.equal(h.maxDaysLate, 5);
  assert.equal(h.onTimeStreak, 8, "the streak counts back from the latest instalment to the last late one");
  assert.equal(h.loans[0].outcome, "closed_late"); assert.equal(h.lateLoans, 1); assert.equal(h.overdueNow, 0);
});
const chRoundTest = (n) => Math.round(n * 10000) / 10000;

test("R11 two late payments out of three is repeated lateness; one late payment out of two is not", () => {
  assert.equal(creditHistory([loan("R", "2025-10-10", [9, 0, 12])], TODAY).label, "repeated");
  assert.equal(creditHistory([loan("S", "2025-10-10", [6, 0])], TODAY).label, "some_late", "one late payment is too few to call it repeated");
  assert.equal(creditHistory([loan("T", "2025-01-10", [0, 0, 0, 0, 0, 0, 3, 4, 0, 0, 0, 0])], TODAY).label, "some_late", "two in twelve is some, not repeated");
  assert.equal(creditHistory([loan("U", "2025-01-10", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, CH_LONG_LATE_DAYS + 1])], TODAY).label, "repeated", "one very late payment is");
  assert.equal(creditHistory([loan("V", "2025-01-10", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, CH_LONG_LATE_DAYS])], TODAY).label, "some_late", "exactly the limit is not past it");
});

test("R11 a loan closed with a penalty is not Clean, even if the instalments look on time", () => {
  const l = loan("P", "2025-06-10", [0, 0, 0, 0, 0, 0], { penalties: [{ amount: 99, date: "2025-09-01" }], penaltyTotal: 99 });
  const h = creditHistory([l], TODAY);
  assert.notEqual(h.label, "clean"); assert.equal(h.penaltyCount, 1); assert.equal(h.penaltyAmount, 99); assert.equal(h.loans[0].outcome, "closed_late");
  assert.equal(creditHistory([loan("Q", "2025-06-10", [0, 0, 0, 0, 0, 0], { penaltyTotal: 50 })], TODAY).penaltyAmount, 50, "a loan row with only a penalty total counts it too");
});

test("R11 an active loan with an unpaid instalment past due is overdue now, and counts as late by the days so far", () => {
  const l = loan("O", addDays(TODAY, -100), [0, 0, null, null, null, null]);   // due at +1,+2 months paid; +3 months unpaid and past
  const h = creditHistory([l], TODAY);
  const rec = h.loans[0];
  assert.equal(rec.outcome, "overdue"); assert.equal(h.overdueNow, 1); assert.ok(rec.openLate >= 1);
  assert.ok(h.maxDaysLate > 0 && h.lateCount === rec.late);
  assert.equal(LOAN_OUTCOMES[rec.outcome].tone, "red");
  const ok = loanRecord(loan("K", addDays(TODAY, -40), [0, null, null, null, null, null]), TODAY);
  assert.equal(ok.outcome, "active", "next instalments not yet due: being repaid, not overdue");
});

test("R11 instalments with no recorded paid date, waived ones and ones not yet due are left out of the rate, and said so", () => {
  const l = loan("X", "2025-06-10", [0, 0, 0, 0, 0, 0]);
  l.schedule[0].paidOn = null; l.schedule[1].status = "Waived";
  const h = creditHistory([l], TODAY);
  assert.equal(h.dueCount, 4); assert.equal(h.unknownCount, 1); assert.equal(h.onTimeRate, 1);
  const f = creditHistory([loan("F", addDays(TODAY, -35), [0, null, null, null])], TODAY);
  assert.equal(f.dueCount, 1, "only the instalment already due counts");
});

test("R11 a part-paid instalment past its due date is late and still open; the record agrees with the overdue rule, loan by loan", () => {
  const rec = instalmentRecord({ dueDate: addDays(TODAY, -10), amount: 1000, paidAmount: 400, status: "Partial", paidOn: null }, TODAY);
  assert.deepEqual([rec.state, rec.daysLate, rec.open], ["late", 10, true]);
  // property: for open loans, "overdue now" in the record is exactly "daysLate > 0" in the R8 stage rule, with the same number of days
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 300; i++) {
    const n = 2 + Math.floor(rnd() * 10), release = addDays(TODAY, -Math.floor(rnd() * 400));
    const lateBy = Array.from({ length: n }, (_, k) => (rnd() < 0.35 ? null : rnd() < 0.5 ? 0 : Math.floor(rnd() * 20)));
    const l = loan("Z" + i, release, lateBy);
    if (l.status === "Closed") continue;
    const rec2 = loanRecord(l, TODAY), d = delinquencyOf({ balance: l.balance, schedule: l.schedule.map((s) => ({ dueDate: s.dueDate, amount: s.amount, paidAmount: s.paidAmount, status: s.status })) }, TODAY);
    assert.equal(rec2.openLate > 0, d.daysLate > 0, JSON.stringify(lateBy));
    if (d.daysLate > 0) assert.equal(Math.max(...rec2.instalments.filter((x) => x.open).map((x) => x.daysLate)), d.daysLate);
    const h = creditHistory([l], TODAY);
    assert.equal(h.onTimeCount + h.lateCount, h.dueCount); assert.ok(h.onTimeRate === null || (h.onTimeRate >= 0 && h.onTimeRate <= 1));
  }
});

test("R11 'clean earlier loan' (Bantay-Bayad) means a loan repaid in full, nothing late, no penalty", () => {
  const good = loan("G", "2025-01-10", [0, 0, 0, 0, 0, 0]), slow = loan("S", "2025-01-10", [0, 0, 0, 4, 0, 0]), pen = loan("P", "2025-01-10", [0, 0, 0, 0, 0, 0], { penaltyTotal: 10 });
  const openOne = loan("O", addDays(TODAY, -30), [0, null, null, null]);
  assert.equal(hasCleanEarlierLoan([good], TODAY), true);
  assert.equal(hasCleanEarlierLoan([slow], TODAY), false); assert.equal(hasCleanEarlierLoan([pen], TODAY), false);
  assert.equal(hasCleanEarlierLoan([openOne], TODAY), false, "an open loan is not an earlier loan repaid");
  assert.equal(hasCleanEarlierLoan([good, openOne], TODAY), true);
  assert.equal(hasCleanEarlierLoan([good, slow], TODAY), false, "one slow earlier loan spoils it, as the history label would");
  assert.equal(hasCleanEarlierLoan([], TODAY), false); assert.equal(hasCleanEarlierLoan(null, TODAY), false);
  // it agrees with the label shown for the same loans
  for (const set of [[good], [slow], [pen], [good, slow]]) assert.equal(hasCleanEarlierLoan(set, TODAY), creditHistory(set, TODAY).label === "clean");
});

test("R11 every label has wording in both languages and a tone", () => {
  for (const v of [...Object.values(CREDIT_LABELS), ...Object.values(LOAN_OUTCOMES)]) assert.ok(v.en && v.fil && ["green", "amber", "red", "blue", "grey"].includes(v.tone));
  assert.deepEqual(Object.keys(CREDIT_LABELS), ["none", "new", "clean", "some_late", "repeated"]);
});

// ── who is the same person ──
const P = (o) => ({ name: "", contact: "", email: "", birthDate: "", barangay: "", borrowerId: null, borrowerUserId: null, ...o });

test("R11 two people with the same name are never joined on the name alone", () => {
  const a = P({ name: "Maria Santos", barangay: "Landayan" }), b = P({ name: "Maria Santos", barangay: "Nueva" });
  assert.equal(personMatch(a, b), null, "same name in different barangays: nothing to go on");
  const c = personMatch(P({ name: "Maria Santos", barangay: "Landayan" }), P({ name: "Maria Santos", barangay: "Landayan" }));
  assert.equal(c.level, "possible", "same name and barangay: a question for the officer, not a link");
  assert.ok(!["strong", "confirmed"].includes(c.level));
});

test("R11 different birth dates mean different people, whatever else agrees", () => {
  const a = P({ name: "Maria Santos", contact: "09171234567", birthDate: "1980-01-01", barangay: "Landayan" });
  const b = P({ name: "Maria Santos", contact: "09171234567", birthDate: "1985-02-02", barangay: "Landayan" });
  assert.equal(personMatch(a, b), null);
});

test("R11 one person spelled two ways is linked when a second thing agrees", () => {
  const a = P({ name: "Maria Dela Cruz", contact: "0917 123 4567", barangay: "Landayan" });
  const b = P({ name: "Maria Delacruz", contact: "+63 917 123 4567", barangay: "Nueva" });
  const m = personMatch(a, b); assert.equal(m.level, "strong"); assert.ok(m.reasons.includes("same contact number"));
  assert.equal(personMatch(P({ name: "Jose Reyes", birthDate: "1990-04-04" }), P({ name: "Josè Reyes", birthDate: "1990-04-04" })).level, "strong", "birth date and accents");
  assert.equal(personMatch(P({ name: "Ana Lim", email: "Ana@Example.com" }), P({ name: "Ana  Lim", email: "ana@example.com " })).level, "strong", "email");
});

test("R11 a shared phone number between different names is not a match; a borrower record or an account is", () => {
  assert.equal(personMatch(P({ name: "Maria Santos", contact: "09171234567" }), P({ name: "Pedro Reyes", contact: "09171234567" })), null);
  assert.equal(personMatch(P({ name: "Maria Santos", borrowerId: 12 }), P({ name: "M. Santos-Cruz", borrowerId: 12 })).level, "confirmed");
  assert.equal(personMatch(P({ name: "Maria Santos", borrowerUserId: 5 }), P({ name: "Someone Else", borrowerUserId: 5 })).level, "confirmed");
  assert.equal(personMatch(P({ name: "Maria Santos", borrowerId: 12 }), P({ name: "Maria Santos", borrowerId: 13 })), null, "different records: the name alone does not join them");
  assert.equal(personMatch(null, P({ name: "x" })), null);
});

// ── who counts as the person's earlier loans ────────────────────────────────────────────────────
const A = (ref, o = {}) => ({ ref, name: "Maria Santos", contact: "", email: "", barangay: "Landayan", ...o });
const refsOf = (list) => list.map((x) => x.loan.ref).sort();

test("R11 an applicant's earlier loans are found by evidence, a name alone is only a question", () => {
  const apps = [
    A("NEW", { contact: "09171234567", forms: { assessment: { birthDate: "1980-01-01" } } }),
    A("SAME", { name: "Maria  Santos", contact: "0917 123 4567" }),                          // same phone: counted
    A("DIFF", { name: "Maria Santos", contact: "09998887777", forms: { assessment: { birthDate: "1991-09-09" } } }), // other birth date: a different person
    A("NAMEONLY", { name: "Maria Santos", barangay: "Landayan", contact: "09220000000" }),   // same name and barangay, nothing else: possible
    A("ELSE", { name: "Pedro Reyes", contact: "09171234567" }),                              // shared phone, other name: nothing
  ];
  const loans = ["SAME", "DIFF", "NAMEONLY", "ELSE", "NEW"].map((ref) => ({ ref }));
  const r = earlierLoansFor(apps[0], apps, loans, []);
  assert.deepEqual(refsOf(r.counted), ["SAME"]);
  assert.deepEqual(refsOf(r.possible), ["NAMEONLY"]);
  assert.ok(r.counted[0].reasons.includes("same contact number"));
});

test("R11 an officer's answer settles a pair, in either direction, and survives a changed name", () => {
  const apps = [A("NEW", { name: "Maria Santos" }), A("OLD", { name: "Ma. Teresa Santos-Cruz", barangay: "Nueva" }), A("OLD2", { name: "Maria Santos" })];
  const loans = [{ ref: "OLD" }, { ref: "OLD2" }];
  assert.deepEqual(refsOf(earlierLoansFor(apps[0], apps, loans, []).counted), [], "no evidence yet");
  const same = earlierLoansFor(apps[0], apps, loans, [{ applicationRef: "NEW", otherRef: "OLD", decision: "same" }]);
  assert.deepEqual(refsOf(same.counted), ["OLD"]); assert.equal(same.counted[0].level, "confirmed");
  assert.deepEqual(refsOf(earlierLoansFor(apps[0], apps, loans, [{ applicationRef: "OLD", otherRef: "NEW", decision: "same" }]).counted), ["OLD"], "recorded the other way round");
  const diff = earlierLoansFor(apps[0], apps, loans, [{ applicationRef: "NEW", otherRef: "OLD2", decision: "different" }]);
  assert.deepEqual(refsOf(diff.possible), [], "answered: not asked again");
  assert.deepEqual(refsOf(diff.counted), []);
});

test("R11 the same borrower record or online account counts at once; an application is never its own earlier loan", () => {
  const apps = [A("NEW", { name: "Maria S.", borrowerId: "B1" }), A("OLD", { name: "Maria Santos-Reyes", borrowerId: "B1", barangay: "X" }), A("ACC", { name: "Ming", borrowerUserId: 7 })];
  const loans = [{ ref: "NEW" }, { ref: "OLD" }, { ref: "ACC" }, { ref: "NOAPP" }];
  const r = earlierLoansFor(apps[0], apps, loans, []);
  assert.deepEqual(refsOf(r.counted), ["OLD"]);
  const viaAccount = earlierLoansFor({ ...apps[2], ref: "A2", borrowerUserId: 7 }, [...apps, { ...apps[2], ref: "A2" }], loans, []);
  assert.deepEqual(refsOf(viaAccount.counted), ["ACC"]);
  assert.deepEqual(chIdentity({ name: "x", forms: { assessment: { birthDate: "1990-01-01" } } }).birthDate, "1990-01-01");
  assert.deepEqual(earlierLoansFor(apps[0], apps, null, null), { counted: [], possible: [] });
});

// ── Bantay-Bayad reads the same rule (R11-A6) ───────────────────────────────────────────────────
const { hasDeps, mountLoans } = require("./loansHarness");
test("R11 Bantay-Bayad's clean-history credit follows the credit-history label for the same borrower record", { skip: !hasDeps && "backend packages not installed (npm install)" }, async () => {
  const { S, srv, url } = await mountLoans();
  try {
    const sched = (lateDays) => [1, 2, 3].map((i) => ({ instalment: i, due_date: `2026-0${i + 3}-10`, amount: 1000, paid_amount: 1000, status: "Paid", paid_on: `2026-0${i + 3}-${String(10 + (i === 2 ? lateDays : 0)).padStart(2, "0")}` }));
    const base = { instalment_due: 1000, due_date: "2027-01-10", penalty_total: 0, penalties: [], payment_schedules: [] };
    S.tables.repayments = [
      { ...base, id: 1, ref: "E1", borrower_id: 10, loaned: 3000, balance: 0, status: "Closed", due_date: "2026-06-10", payment_schedules: sched(0) },       // repaid, always on time
      { ...base, id: 2, ref: "A1", borrower_id: 10, loaned: 3000, balance: 3000, status: "Active" },
      { ...base, id: 3, ref: "E2", borrower_id: 20, loaned: 3000, balance: 0, status: "Closed", due_date: "2026-06-10", payment_schedules: sched(5) },       // repaid, but one instalment 5 days late
      { ...base, id: 4, ref: "A2", borrower_id: 20, loaned: 3000, balance: 3000, status: "Active" },
      { ...base, id: 5, ref: "E3", borrower_id: 30, loaned: 3000, balance: 0, status: "Closed", due_date: "2026-06-10", payment_schedules: sched(0), penalty_total: 150, penalties: [{ id: 1 }] }, // repaid on time but with a penalty
      { ...base, id: 6, ref: "A3", borrower_id: 30, loaned: 3000, balance: 3000, status: "Active" },
      { ...base, id: 7, ref: "A4", borrower_id: null, loaned: 3000, balance: 3000, status: "Active" },                                                           // no borrower record: nothing to look back on
    ];
    const r = await fetch(`${url}/risk`).then((x) => x.json());
    const helps = Object.fromEntries(r.data.loans.map((l) => [l.ref, l.helps.some((h) => h.factor === "cleanHistory")]));
    assert.deepEqual(helps, { A1: true, A2: false, A3: false, A4: false });
    // the same loans, through the shared function, give the same answers
    const earlier = (id) => S.tables.repayments.filter((o) => o.borrower_id === id && o.status === "Closed").map((o) => ({ ref: o.ref, status: o.status, balance: o.balance, loaned: o.loaned, penaltyTotal: o.penalty_total,
      schedule: o.payment_schedules.map((s) => ({ instalment: s.instalment, dueDate: s.due_date, amount: s.amount, paidAmount: s.paid_amount, status: s.status, paidOn: s.paid_on })) }));
    for (const [ref, id] of [["A1", 10], ["A2", 20], ["A3", 30]]) assert.equal(helps[ref], creditHistory(earlier(id), TODAY).label === "clean", ref);
  } finally { srv.close(); }
});
