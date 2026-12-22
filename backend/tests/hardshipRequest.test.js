"use strict";
// R8-A6 · "I need help paying": the borrower asks, the Coop Officer or the LGU Admin answers, the borrower reads the answer.
// The rules are checkHardshipRequest and checkHardshipAnswer (one copy in the API, a verbatim copy in the page); who may do what and the
// once-only answer are held by the database (migration 030, tested against Postgres in tests/db). Here: the rules, the routes and who is told.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const DL = require("../src/lib/delinquency");
const { hasDeps, mountLoans, post } = require("./loansHarness");
const routeTest = (name, fn) => test(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);

const ROOT = path.join(__dirname, "..", "..");
const SQL = fs.readFileSync(path.join(__dirname, "..", "migrations", "030_hardship_requests.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "migrations", "rollback", "030_down.sql"), "utf8");
const JS = fs.readFileSync(path.join(__dirname, "..", "src/lib/delinquency.js"), "utf8");

test("the request rule: a known kind of help, a message of at most 500 characters, and a message when it is 'something else'", () => {
  assert.deepStrictEqual(DL.checkHardshipRequest({ help: "more_time", message: "  Flooded stall  " }), { ok: true, value: { help: "more_time", message: "Flooded stall" } });
  assert.deepStrictEqual(DL.checkHardshipRequest({ help: "smaller_payments" }), { ok: true, value: { help: "smaller_payments", message: null } }, "the message is optional");
  assert.deepStrictEqual(DL.checkHardshipRequest({ help: "cannot_pay_now", message: "   " }).value, { help: "cannot_pay_now", message: null }, "blank is none");
  for (const help of ["", "free_money", null, undefined, "MORE_TIME"]) assert.match(DL.checkHardshipRequest({ help, message: "x" }).error, /^Choose the kind of help/, String(help));
  assert.match(DL.checkHardshipRequest({ help: "other" }).error, /^Tell the office what kind of help/);
  assert.match(DL.checkHardshipRequest({ help: "other", message: " ab " }).error, /at least 3 characters/);
  assert.equal(DL.checkHardshipRequest({ help: "other", message: "abc" }).ok, true);
  assert.equal(DL.checkHardshipRequest({ help: "more_time", message: "x".repeat(500) }).ok, true);
  assert.match(DL.checkHardshipRequest({ help: "more_time", message: "x".repeat(501) }).error, /500 characters/);
  assert.equal(DL.checkHardshipRequest(null).ok, false, "nothing is a refusal, not a crash");
  assert.deepStrictEqual(Object.keys(DL.HARDSHIP_HELP), ["more_time", "smaller_payments", "cannot_pay_now", "other"]);
  for (const v of Object.values(DL.HARDSHIP_HELP)) { assert.ok(v.en && v.fil, "each kind is said in English and Filipino"); assert.ok(Object.isFrozen(v)); }
});

test("the answer rule: a known answer and a note of 5 to 500 characters, which the borrower reads", () => {
  assert.deepStrictEqual(DL.checkHardshipAnswer({ response: "agreed", note: "  Come to the office on Monday.  " }), { ok: true, value: { response: "agreed", note: "Come to the office on Monday." } });
  for (const response of ["", "maybe", null, "AGREED"]) assert.match(DL.checkHardshipAnswer({ response, note: "A fine reason" }).error, /^Choose the answer/, String(response));
  assert.match(DL.checkHardshipAnswer({ response: "declined", note: "abcd" }).error, /at least 5 characters/);
  assert.match(DL.checkHardshipAnswer({ response: "declined", note: "      " }).error, /at least 5/);
  assert.equal(DL.checkHardshipAnswer({ response: "declined", note: "abcde" }).ok, true);
  assert.equal(DL.checkHardshipAnswer({ response: "will_contact", note: "x".repeat(500) }).ok, true);
  assert.match(DL.checkHardshipAnswer({ response: "will_contact", note: "x".repeat(501) }).error, /500 characters/);
  assert.deepStrictEqual(Object.keys(DL.HARDSHIP_ANSWERS), ["will_contact", "agreed", "declined"]);
  for (const v of Object.values(DL.HARDSHIP_ANSWERS)) assert.ok(v.en && v.fil);
  assert.doesNotMatch(DL.HARDSHIP_ANSWERS.agreed.en, /new schedule|due date/i, "an answer never promises a schedule the system does not make");
});

test("the database function and the shared rules refuse in the same words, and the kinds match the table's check", () => {
  const words = ["Choose the kind of help you need.", "Keep the message to 500 characters.", "Tell the office what kind of help you need (at least 3 characters).",
    "Choose the answer: we will contact you, agreed, or not approved.", "Write the reason or the next step the borrower will read (at least 5 characters).", "Keep the answer to 500 characters."];
  for (const w of words) { assert.ok(JS.includes(w), `rule: ${w}`); assert.ok(SQL.includes(w), `migration: ${w}`); }
  assert.ok(SQL.includes(`help in ('${Object.keys(DL.HARDSHIP_HELP).join("', '")}')`), "the table and the rule know the same kinds of help");
  assert.ok(SQL.includes(`response in ('${Object.keys(DL.HARDSHIP_ANSWERS).join("', '")}')`), "and the same answers");
});

const OWN = { id: 7, ref: "DP-9" };
routeTest("POST /api/loans/:id/help: the borrower's request is checked, handed to request_hardship() as checked, logged without their words, and the office is told", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "msme_borrower"; S.tables.repayments = [OWN];
    S.rpcResult = { data: { id: 3, repayment_id: 7, help: "smaller_payments", status: "Open" }, error: null };
    const r = await post(`${url}/7/help`, { help: "smaller_payments", message: "  My stall was flooded in November  ", extra: "ignored" });
    assert.equal(r.status, 201);
    assert.deepStrictEqual(S.rpcCalls, [{ name: "request_hardship", args: { p_repayment: 7, p_help: "smaller_payments", p_message: "My stall was flooded in November" } }]);
    assert.equal(S.audits.length, 1); assert.equal(S.audits[0].record, "DP-9"); assert.match(S.audits[0].action, /^Asked for help paying: Smaller payments$/);
    assert.ok(!/flooded/i.test(JSON.stringify(S.audits)), "the borrower's own words stay out of the activity log");
    assert.equal(S.notices.length, 1); assert.deepStrictEqual(S.notices[0].roles, ["coop_officer", "lgu_admin"], "the people who answer are told, not the Councilor");
    assert.match(S.notices[0].message, /DP-9 .* asked for help paying: Smaller payments/);
  } finally { srv.close(); }
});

routeTest("a bad request never reaches the database; the database's refusals come back as 403 and 409 and are logged; staff cannot ask", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "msme_borrower"; S.tables.repayments = [OWN];
    for (const [body, re] of [[{ help: "free_money" }, /Choose the kind/], [{}, /Choose the kind/], [{ help: "other" }, /Tell the office/], [{ help: "more_time", message: "x".repeat(501) }, /500/]]) {
      const r = await post(`${url}/7/help`, body); assert.equal(r.status, 422, JSON.stringify(body)); assert.match(r.body.error, re);
    }
    assert.equal((await post(`${url}/abc/help`, { help: "more_time" })).status, 404);
    assert.equal(S.rpcCalls.length, 0, "none of them reached request_hardship()");
    S.rpcResult = { data: null, error: { code: "42501", message: "Only the borrower can ask for help with their own loan." } };
    assert.equal((await post(`${url}/7/help`, { help: "more_time" })).status, 403);
    S.rpcResult = { data: null, error: { code: "23514", message: "You already have a request waiting for the office. The answer will appear here." } };
    assert.equal((await post(`${url}/7/help`, { help: "more_time" })).status, 409);
    assert.deepStrictEqual(S.audits.map((a) => a.outcome), ["Refused", "Refused"]);
    S.rpcCalls.length = 0;
    for (const role of ["coop_officer", "lgu_admin", "city_councilor", "super_admin"]) { S.role = role; assert.equal((await post(`${url}/7/help`, { help: "more_time" })).status, 403, role); }
    assert.equal(S.rpcCalls.length, 0);
  } finally { srv.close(); }
});

routeTest("POST /api/loans/hardship/:id/answer: the Coop Officer or the LGU Admin answers; the checked answer goes to answer_hardship(); the borrower is told and it is logged", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.tables.repayments = [OWN]; S.tables.loan_applications = [{ borrower_user_id: 55 }];
    for (const role of ["coop_officer", "lgu_admin"]) {
      S.role = role; S.rpcCalls.length = 0; S.audits.length = 0; S.notices = [];
      S.rpcResult = { data: { id: 3, repayment_id: 7, status: "Answered", response: "agreed" }, error: null };
      const r = await post(`${url}/hardship/3/answer`, { response: "agreed", note: "  Come to the office on Monday.  ", extra: 1 });
      assert.equal(r.status, 200, role);
      assert.deepStrictEqual(S.rpcCalls, [{ name: "answer_hardship", args: { p_id: 3, p_response: "agreed", p_note: "Come to the office on Monday." } }]);
      assert.match(S.audits[0].action, /^Answered a request for help: Agreed: the office will arrange new payments with you — Come to the office on Monday\.$/); assert.equal(S.audits[0].record, "DP-9");
      assert.equal(S.notices.length, 1); assert.equal(S.notices[0].userId, 55, "the borrower the loan belongs to is told");
      assert.match(S.notices[0].message, /Come to the office on Monday\./, "with the note they will read");
    }
  } finally { srv.close(); }
});

routeTest("a bad answer never reaches the database; refusals map to 403, 404 and 409; the borrower and the Councilor cannot answer", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "coop_officer"; S.tables.repayments = [OWN];
    for (const [body, re] of [[{ response: "maybe", note: "A fine reason" }, /Choose the answer/], [{ response: "agreed", note: "abcd" }, /at least 5/], [{}, /Choose the answer/]]) {
      const r = await post(`${url}/hardship/3/answer`, body); assert.equal(r.status, 422); assert.match(r.body.error, re);
    }
    assert.equal((await post(`${url}/hardship/0/answer`, { response: "agreed", note: "A fine reason" })).status, 404);
    assert.equal(S.rpcCalls.length, 0);
    const ok = { response: "declined", note: "The instalments stay; please see the office." };
    for (const [code, status] of [["42501", 403], ["P0002", 404], ["23514", 409]]) {
      S.rpcResult = { data: null, error: { code, message: "refused" } }; assert.equal((await post(`${url}/hardship/3/answer`, ok)).status, status, code);
    }
    assert.equal(S.audits.filter((a) => a.outcome === "Refused").length, 3);
    S.rpcCalls.length = 0;
    for (const role of ["msme_borrower", "city_councilor", "super_admin"]) { S.role = role; assert.equal((await post(`${url}/hardship/3/answer`, ok)).status, 403, role); }
    assert.equal(S.rpcCalls.length, 0);
  } finally { srv.close(); }
});

test("the loans list carries the requests; migration 030 is additive and its rollback refuses once a request is recorded", () => {
  assert.match(fs.readFileSync(path.join(__dirname, "..", "src/routes/loans.js"), "utf8"), /hardship_requests\(\*\)/);
  assert.match(SQL, /create table if not exists hardship_requests/);
  assert.match(SQL, /create unique index if not exists hardship_one_open on hardship_requests \(repayment_id\) where status = 'Open'/);
  assert.match(SQL, /me\.role::text <> 'msme_borrower'/); assert.match(SQL, /me\.role::text not in \('coop_officer', 'lgu_admin'\)/);
  assert.match(SQL, /a\.borrower_user_id = me\.id/, "the borrower must own the loan");
  assert.ok(!/payment_schedules|penalty_total|penalties/i.test(SQL.replace(/--.*$/gm, "")), "it touches neither the schedule nor the penalty");
  assert.match(DOWN, /cannot be rolled back: % requests for help are recorded/);
  assert.ok(!/\bdrop (table|function)\b(?! if exists)/i.test(SQL + DOWN), "every drop is guarded");
});

// ── the page ─────────────────────────────────────────────────────────────────
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const section = (from, to) => { const i = JSX.indexOf(from), j = JSX.indexOf(to, i); assert.ok(i > 0 && j > i, `${from} … ${to}`); return JSX.slice(i, j); };

test("the page: the borrower's request is checked with the shared rule, owned, once at a time, sent to the server in live mode and tells the office", () => {
  const st = section("const requestHardship = ", "const answerHardship = ");
  assert.match(st, /requireCap\("view\.own", "asking for help paying"\)/);
  assert.match(st, /!r \|\| !ownsLoan\(r\)/, "only the borrower the loan belongs to");
  assert.match(st, /r\.status === "Closed" \|\| r\.balance <= 0/);
  assert.match(st, /checkHardshipRequest\(raw\)/);
  assert.match(st, /\(r\.hardship \|\| \[\]\)\.some\(h => h\.status === "Open"\)/, "one waits at a time");
  assert.match(st, /api\.post\(`\/loans\/\$\{encodeURIComponent\(repayId\)\}\/help`, checked\.value\)/);
  assert.match(st, /addLog\(`Asked for help paying: /);
  assert.match(st, /pushNotif\("Help request"/, "the office is told");
  assert.ok(!/payment_schedules|schedule:|dueDate|penaltyTotal/.test(st), "a request touches neither the schedule nor the penalty");
});

test("the page: the answer needs the right capability and the shared rule, is written once, and tells the borrower", () => {
  const st = section("const answerHardship = ", "const logCollectionAction = ");
  assert.match(st, /requireCap\("payment\.record", "answering a request for help"\)/);
  assert.match(st, /checkHardshipAnswer\(raw\)/);
  assert.match(st, /if \(h\.status !== "Open"\) throw new Error\("This request was already answered\."\)/);
  assert.match(st, /api\.post\(`\/loans\/hardship\/\$\{encodeURIComponent\(requestId\)\}\/answer`, checked\.value\)/);
  assert.match(st, /audience:"borrower"/, "the borrower is the audience of the notice");
  assert.ok(!/dueDate|schedule:|penaltyTotal|penaltyWaived/.test(st), "an answer changes no due date and stops no penalty");
  assert.match(JSX, /requestHardship, answerHardship, logCollectionAction,/);
});

test("the page: the loans list is mapped, the borrower box and the staff section are wired, and each says what an answer does not do", () => {
  assert.match(JSX, /hardship: \(r\.hardship_requests \|\| \[\]\)\.map\(mapHardship\)\.sort\(\(x, y\) => Number\(y\.id\) - Number\(x\.id\)\)/, "newest first");
  assert.match(JSX, /<OverdueHelp repay=\{myRepay\} info=\{lateInfo\} lang=\{lang\} isMobile=\{isMobile\} officer=\{myApp\?\.officer\} store=\{store\} \/>/);
  assert.match(JSX, /<HelpRequestBox repay=\{repay\} lang=\{lang\} store=\{store\} heading=\{h\} \/>/);
  const box = section("function HelpRequestBox(", "// R8: \"12 days late");
  assert.match(box, /disabled=\{busy \|\| !checked\.ok\}/, "nothing is sent until the rule is met");
  assert.match(box, /const pending = latest && latest\.status === "Open"/); assert.match(box, /\{!pending && !open && \(/, "no second request while one waits");
  assert.match(box, /It does not change your due dates or stop the penalty by itself/); assert.match(box, /Hindi nito binabago ang mga petsa ng bayad/, "said in Filipino too");
  assert.match(JSX, /\{\(repay\.hardship \|\| \[\]\)\.length > 0 && <HelpRequestsForStaff repay=\{repay\} store=\{store\} \/>\}/);
  const staff = section("function HelpRequestsForStaff(", "// R3 5.2 / R8: Loans");
  assert.match(staff, /disabled=\{busy \|\| !checked\.ok\}/);
  assert.match(staff, /Answering does not change the schedule or stop the penalty/);
  assert.match(JSX, /const helpFlag = x => \{ const h = \(x\.r\.hardship \|\| \[\]\)\.find\(y => y\.status === "Open"\)/, "an open request is flagged on the case");
  assert.equal((JSX.match(/data-testid="case-help-flag"/g) || []).length, 2, "in the table and on the phone's cards");
});
