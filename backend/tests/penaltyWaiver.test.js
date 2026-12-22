"use strict";
// R8-A7 · waiving a penalty: only the LGU Admin, with a reason, one entry of its own, shown in the activity log.
// The rule is checkPenaltyWaiver (one copy in the API, a verbatim copy in the page); the money is moved by waive_penalty()
// (migration 029), which is tested against Postgres. Here: the rule, the route, the capability and the wiring.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const DL = require("../src/lib/delinquency");
const { hasDeps, mountLoans, post } = require("./loansHarness");
const routeTest = (name, fn) => test(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const SQL = fs.readFileSync(path.join(__dirname, "..", "migrations", "029_penalty_waivers.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "migrations", "rollback", "029_down.sql"), "utf8");
const LOAN = { penaltyTotal: 1650, penaltyWaived: 0, balance: 11550, status: "Overdue" };
const why = "Flood in the barangay";

test("the waiver rule: a positive amount up to what is still charged and up to the balance, and a reason of 5 to 300 characters", () => {
  const ok = DL.checkPenaltyWaiver({ amount: "650.5", reason: `  ${why}  ` }, LOAN);
  assert.deepStrictEqual(ok, { ok: true, value: { amount: 650.5, reason: why } }, "the amount is read as pesos and the reason is trimmed");
  assert.equal(DL.checkPenaltyWaiver({ amount: 1650, reason: why }, LOAN).ok, true, "all of it can be waived");
  assert.match(DL.checkPenaltyWaiver({ amount: 1650.01, reason: why }, LOAN).error, /^Only ₱1,650\.00 of penalty is still charged/);
  assert.match(DL.checkPenaltyWaiver({ amount: 100, reason: why }, { ...LOAN, penaltyWaived: 1600 }).error, /^Only ₱50\.00 of penalty/, "what was waived before is not charged");
  assert.match(DL.checkPenaltyWaiver({ amount: 1, reason: why }, { ...LOAN, penaltyWaived: 1650 }).error, /already waived/);
  assert.match(DL.checkPenaltyWaiver({ amount: 1, reason: why }, { ...LOAN, penaltyTotal: 0 }).error, /No penalty is charged/);
  assert.match(DL.checkPenaltyWaiver({ amount: 200, reason: why }, { ...LOAN, balance: 100 }).error, /^The loan balance is ₱100\.00 now/);
  for (const amount of [0, -1, "", "abc", null, 100000.01]) assert.match(DL.checkPenaltyWaiver({ amount, reason: why }, LOAN).error, /^Enter the amount to waive/, `amount ${amount}`);
  assert.match(DL.checkPenaltyWaiver({ amount: 10, reason: "no" }, LOAN).error, /^Say why the penalty is waived/);
  assert.match(DL.checkPenaltyWaiver({ amount: 10, reason: "abcd" }, LOAN).error, /^Say why/, "four characters is too short");
  assert.equal(DL.checkPenaltyWaiver({ amount: 10, reason: "abcde" }, LOAN).ok, true, "five is enough");
  assert.equal(DL.checkPenaltyWaiver({ amount: "10.004", reason: why }, LOAN).value.amount, 10, "centavos are the finest unit");
  assert.equal(DL.checkPenaltyWaiver({ amount: "10.006", reason: why }, LOAN).value.amount, 10.01);
  assert.match(DL.checkPenaltyWaiver({ amount: 10, reason: "     " }, LOAN).error, /^Say why/);
  assert.equal(DL.checkPenaltyWaiver({ amount: 10, reason: "x".repeat(300) }, LOAN).ok, true);
  assert.match(DL.checkPenaltyWaiver({ amount: 10, reason: "x".repeat(301) }, LOAN).error, /300 characters/);
  assert.match(DL.checkPenaltyWaiver({ amount: 10, reason: why }, { ...LOAN, status: "Closed" }).error, /paid in full/);
  assert.match(DL.checkPenaltyWaiver({ amount: 10, reason: why }, { ...LOAN, balance: 0 }).error, /paid in full/);
  assert.equal(DL.checkPenaltyWaiver(null, null).ok, false, "no input is a refusal, not a crash");
});

test("the database function and the shared rule refuse in the same words", () => {
  // every refusal sentence of the rule appears, up to its number, in waive_penalty()
  const words = ["Enter the amount to waive, between ₱0.01 and ₱100,000.", "Say why the penalty is waived (at least 5 characters).", "Keep the reason to 300 characters.",
    "This loan is paid in full. There is no penalty to waive.", "No penalty is charged on this loan, or all of it is already waived.",
    "of penalty is still charged on this loan; that is the most that can be waived.", "now; a waiver cannot be more than that."];
  const js = fs.readFileSync(path.join(__dirname, "..", "src/lib/delinquency.js"), "utf8").replace(/\\u20B1/g, "₱");
  for (const w of words) { assert.ok(js.includes(w), `rule: ${w}`); assert.ok(SQL.includes(w), `migration: ${w}`); }
});

test("who may waive: the LGU Admin alone holds payment.waive, and the page and the API agree", () => {
  delete require.cache[require.resolve("../src/middleware/auth")];
  process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://x"; process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "x";
  const caps = fs.readFileSync(path.join(__dirname, "..", "src/middleware/auth.js"), "utf8");
  const block = (src, role) => src.slice(src.indexOf(`${role}: [`), src.indexOf("],", src.indexOf(`${role}: [`)));
  for (const [src, name] of [[caps, "API"], [JSX, "page"]]) {
    assert.ok(block(src, "lgu_admin").includes('"payment.waive"'), `${name}: the LGU Admin can waive`);
    for (const role of ["coop_officer", "city_councilor", "msme_borrower", "super_admin"]) assert.ok(!block(src, role).includes("payment.waive"), `${name}: ${role} cannot`);
  }
});

routeTest("POST /api/loans/:id/waive checks the entry, then hands exactly the checked values to waive_penalty(), and logs it", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "lgu_admin";
    S.tables.repayments = [{ id: 7, ref: "DP-9", balance: 11550, status: "Overdue", penalty_total: 1650, penalty_waived: 0 }];
    S.rpcResult = { data: { id: 7, ref: "DP-9", balance: 10899.5, borrower_id: 4 }, error: null };
    const r = await post(`${url}/7/waive`, { amount: "650.504", reason: `  ${why}  `, extra: "ignored" });
    assert.equal(r.status, 201);
    assert.deepStrictEqual(S.rpcCalls, [{ name: "waive_penalty", args: { p_repayment: 7, p_amount: 650.5, p_reason: why } }], "the checked amount (to the centavo) and the trimmed reason go to the database, not the raw body");
    assert.equal(S.audits.length, 1);
    assert.equal(S.audits[0].module, "Collections"); assert.equal(S.audits[0].record, "DP-9");
    assert.match(S.audits[0].action, /^Waived penalty 650\.5 — Flood in the barangay/);
    assert.equal(S.audits[0].previousValue, "11550"); assert.equal(S.audits[0].updatedValue, "10899.5");
    assert.ok(!(S.updates || []).length, "a loan that is still open is not closed");
  } finally { srv.close(); }
});

routeTest("a waiver that clears the balance closes the application and settles the borrower, as a final payment does", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "lgu_admin";
    S.tables.repayments = [{ id: 7, ref: "DP-9", balance: 330, status: "Active", penalty_total: 330, penalty_waived: 0 }];
    S.rpcResult = { data: { id: 7, ref: "DP-9", balance: 0, status: "Closed", borrower_id: 4 }, error: null };
    const r = await post(`${url}/7/waive`, { amount: 330, reason: "Office error, the penalty should not have been posted" });
    assert.equal(r.status, 201);
    assert.deepStrictEqual(S.updates.map((u) => [u.table, u.values.status]), [["loan_applications", "Closed"], ["borrowers", "Settled"]]);
  } finally { srv.close(); }
});

routeTest("a bad waiver never reaches the database; the database's refusals come back as 403 and 409 and are logged", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "lgu_admin";
    S.tables.repayments = [{ id: 7, ref: "DP-9", balance: 11550, status: "Overdue", penalty_total: 1650, penalty_waived: 0 }];
    for (const [body, re] of [[{ amount: 5000, reason: why }, /Only ₱1,650\.00/], [{ amount: 10, reason: "no" }, /Say why/], [{ amount: 0, reason: why }, /Enter the amount/], [{}, /Enter the amount/]]) {
      const r = await post(`${url}/7/waive`, body);
      assert.equal(r.status, 422); assert.match(r.body.error, re);
    }
    assert.equal(S.rpcCalls.length, 0, "none of them reached waive_penalty()");
    S.tables.repayments = [];
    assert.equal((await post(`${url}/99/waive`, { amount: 10, reason: why })).status, 404, "no such loan");
    S.tables.repayments = [{ id: 7, ref: "DP-9", balance: 11550, status: "Overdue", penalty_total: 1650, penalty_waived: 0 }];
    S.rpcResult = { data: null, error: { code: "42501", message: "Only the LGU Admin can waive a penalty." } };
    let r = await post(`${url}/7/waive`, { amount: 10, reason: why });
    assert.equal(r.status, 403); assert.match(r.body.error, /Only the LGU Admin/);
    S.rpcResult = { data: null, error: { code: "23514", message: "This loan is paid in full. There is no penalty to waive." } };
    r = await post(`${url}/7/waive`, { amount: 10, reason: why });
    assert.equal(r.status, 409);
    assert.deepStrictEqual(S.audits.map((a) => a.outcome), ["Refused", "Refused"]);
  } finally { srv.close(); }
});

routeTest("the Coop Officer, the Councilor and a borrower are turned away before anything is read", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.tables.repayments = [{ id: 7, ref: "DP-9", balance: 11550, status: "Overdue", penalty_total: 1650, penalty_waived: 0 }];
    for (const role of ["coop_officer", "city_councilor", "msme_borrower", "super_admin"]) {
      S.role = role;
      const r = await post(`${url}/7/waive`, { amount: 10, reason: why });
      assert.equal(r.status, 403, role);
    }
    assert.equal(S.rpcCalls.length, 0); assert.ok(!S.queried.includes("repayments"), "no read either");
  } finally { srv.close(); }
});

test("the loans list carries the waivers, and a payment's ledger sum is net of what was waived", () => {
  const loans = fs.readFileSync(path.join(__dirname, "..", "src/routes/loans.js"), "utf8");
  assert.match(loans, /penalty_waivers\(\*\)/);
  const pay = fs.readFileSync(path.join(__dirname, "..", "src/routes/payments.js"), "utf8");
  assert.match(pay, /penalties: Number\(r\.penalty_total \|\| 0\) - Number\(r\.penalty_waived \|\| 0\)/);
  const { settle } = require("../src/lib/loan");
  // 9,900 loaned, 1,650 penalty posted, 650.50 waived: the loan owes 10,899.50 in all; 1,000 paid leaves 9,899.50
  const s = settle({ loaned: 9900, paid: 1000, balance: 9899.5, requested: 899.5, penalties: 1650 - 650.5 });
  assert.equal(s.newBalance, 9000); assert.equal(s.newPaid, 1899.5);
  assert.throws(() => settle({ loaned: 9900, paid: 1000, balance: 9899.5, requested: 100, penalties: 1650 }), /out of balance/, "the gross figure alone would be refused");
});

test("migration 029 is additive, and its rollback refuses once a waiver is recorded", () => {
  assert.match(SQL, /create table if not exists penalty_waivers/);
  assert.match(SQL, /paid \+ balance = loaned \+ penalty_total - penalty_waived/);
  assert.match(SQL, /me\.role::text <> 'lgu_admin'/, "the person the session names must be the LGU Admin, for the service key too");
  assert.match(SQL, /before update or delete on penalty_waivers/);
  assert.match(DOWN, /cannot be rolled back: % waiver entries are recorded/);
  assert.match(DOWN, /ledger_balances check \(paid \+ balance = loaned \+ penalty_total\)/);
  assert.ok(!/\bdrop (table|column)\b(?! if exists)/i.test(SQL + DOWN), "every drop is guarded");
});

// ── the page ─────────────────────────────────────────────────────────────────
const PT = require("../src/lib/programTerms");
/** The source of one top-level function of the page, found by its name and closed at its matching brace. */
function fnSource(name) {
  const i = JSX.indexOf(`function ${name}(`); assert.ok(i > 0, `${name} is in the page`);
  let depth = 0, k = JSX.indexOf("{", i);
  for (let j = k; j < JSX.length; j++) { if (JSX[j] === "{") depth++; else if (JSX[j] === "}" && --depth === 0) return JSX.slice(i, j + 1); }
  throw new Error(`no end for ${name}`);
}
const breakdownFn = () => new Function("deriveSchedule", "penaltyWeeks", "penaltyAmount", "todayISO",
  `const cfRound2 = (n) => Math.round(n * 100) / 100; ${fnSource("penaltyBreakdown")}; return penaltyBreakdown;`)((r) => r.schedule, PT.penaltyWeeks, PT.penaltyAmount, () => "2026-12-22");
const late = (extra = {}) => ({ penaltyTotal: 0, penaltyWaived: 0, schedule: [50, 20].map((n, i) => ({ instalment: i + 1, amount: 1650, paidAmount: 0,
  dueDate: new Date(Date.parse("2026-12-22") - n * 86400000).toISOString().slice(0, 10) })), ...extra });

test("the page's penalty breakdown: waived is not owed and is never offered to be posted again", () => {
  const b = breakdownFn();
  const fresh = b(late());
  assert.deepStrictEqual([fresh.total, fresh.posted, fresh.waived, fresh.toPost, fresh.upToDate], [363, 0, 0, 363, 3663]);
  const posted = b(late({ penaltyTotal: 363 }));
  assert.deepStrictEqual([posted.toPost, posted.upToDate], [0, 3663], "all posted: nothing to post");
  const waived = b(late({ penaltyTotal: 363, penaltyWaived: 100 }));
  assert.deepStrictEqual([waived.posted, waived.waived, waived.toPost, waived.upToDate], [363, 100, 0, 3563], "a waiver lowers what brings the loan up to date, and 'to post' stays 0");
  const all = b(late({ penaltyTotal: 363, penaltyWaived: 363 }));
  assert.deepStrictEqual([all.toPost, all.upToDate], [0, 3300], "everything waived: only the missed instalments are left");
  const some = b(late({ penaltyTotal: 100, penaltyWaived: 40 }));
  assert.deepStrictEqual([some.toPost, some.upToDate], [263, 3300 + 363 - 40], "penalty still to post is the rule's total less what was posted, waived or not");
});

test("the page: the store checks with the shared rule, asks the server in live mode, closes a paid-off loan, and the dialog is the LGU Admin's", () => {
  const store = JSX.slice(JSX.indexOf("const waivePenalty = "), JSX.indexOf("const logCollectionAction = "));
  assert.match(store, /requireCap\("payment\.waive", "waiving a penalty"\)/);
  assert.match(store, /checkPenaltyWaiver\(\{ amount, reason \}, r\)/);
  assert.match(store, /api\.post\(`\/loans\/\$\{encodeURIComponent\(repayId\)\}\/waive`, \{ amount: amt, reason: why \}\)/);
  assert.match(store, /penaltyWaived: \+\(\(x\.penaltyWaived \|\| 0\) \+ amt\)\.toFixed\(2\)/);
  assert.match(store, /newBalance <= 0 \? "Closed" : x\.status/);
  assert.match(store, /status:"Settled"/);
  assert.match(store, /addLog\(`Waived penalty/, "it is in the activity log");
  assert.match(JSX, /recordPayment, applyPenalty, waivePenalty, requestHardship, answerHardship, logCollectionAction,/, "the store hands it out");
  assert.match(JSX, /const canWaive = !!\(store\.user && can\(store\.user, "payment\.waive"\) && penRow && stillCharged > 0 && Number\(penRow\.balance\) > 0\)/);
  assert.match(JSX, /\{\(\(penRow\?\.waivers \|\| \[\]\)\.length > 0 \|\| canWaive\) && \(/, "the history is shown to whoever can open the dialog, the form only to the Admin");
  assert.match(JSX, /onClick=\{async \(\)=>\{ const done = await waivePenalty\(penCalc\.repayId, wavCheck\.value\.amount, wavCheck\.value\.reason\);/, "confirmed with the checked values");
  assert.match(JSX, /penaltyWaived: Number\(r\.penalty_waived \|\| 0\)/); assert.match(JSX, /penalty_waivers \|\| \[\]/);
  assert.match(JSX, /- \(r\.penaltyTotal \|\| 0\) \+ \(r\.penaltyWaived \|\| 0\)\) > 0\.01\)/, "a payment's ledger check counts what was waived");
  assert.match(JSX, /data-testid="b-overdue-waived"/, "the borrower is told");
});
