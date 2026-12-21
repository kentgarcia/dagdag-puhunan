"use strict";
// R8 · payment reminders raised when staff sign in: what a loan has to say, that each thing is said once,
// and that the route and the database function agree.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { reminderEventsOf, reminderNotice, reminderDigestText, REMINDER_DIGEST, STAGE_NOTICE_DAYS, DELINQUENCY_STAGES } = require("../src/lib/delinquency");
const { planReminders, refsNeedingOwners, buildRun } = require("../src/lib/reminders");
const { hasDeps, mountLoans, post } = require("./loansHarness");

const ROOT = path.join(__dirname, "..", "..");
const BLOCK = /\/\/ <reminders>[\s\S]*?\/\/ <\/reminders>/;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const TODAY = "2026-12-21";
const row = (dueDate, amount = 1650, paidAmount = 0) => ({ dueDate, amount, paidAmount, status: paidAmount >= amount ? "Paid" : paidAmount > 0 ? "Partial" : "Pending" });
const loan = (...rows) => ({ balance: 9999, schedule: rows });
const one = (l, today = TODAY) => reminderEventsOf(l, today);
const routeTest = (name, fn) => test(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);

test("R8 the front end carries the same reminder code as the API, byte for byte", () => {
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/delinquency.js"), "utf8").match(BLOCK);
  const ui = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8").match(BLOCK);
  assert.ok(api && ui);
  assert.equal(ui[0], api[0], "edit both copies together");
});

test("R8 a payment 1 to 3 days away is 'due soon', one today is 'due today', 4 days away says nothing", () => {
  assert.deepEqual(one(loan(row(addDays(TODAY, 4)))), []);
  for (const n of [1, 2, 3]) { const [e] = one(loan(row(addDays(TODAY, n)))); assert.equal(e.kind, "due_soon"); assert.equal(e.daysToDue, n); assert.equal(e.key, addDays(TODAY, n)); assert.equal(e.announce, true); }
  const [t] = one(loan(row(TODAY))); assert.equal(t.kind, "due_today"); assert.equal(t.key, TODAY);
});

test("R8 a late loan says which stage it has reached, keyed by that stage and the first missed due date", () => {
  const first = addDays(TODAY, -20);
  const [e] = one(loan(row(first), row(addDays(TODAY, 10))));
  assert.equal(e.kind, "stage"); assert.equal(e.stage, "overdue"); assert.equal(e.key, `overdue:${first}`); assert.equal(e.daysLate, 20);
  assert.equal(e.bucket, "stage_new");
  assert.equal(one(loan(row(addDays(TODAY, -40))))[0].bucket, "stage_serious");
  assert.equal(one(loan(row(addDays(TODAY, -120))))[0].bucket, "stage_serious");
});

test("R8 a loan says one thing: a late loan with another payment coming up is told by its stage only", () => {
  const events = one(loan(row(addDays(TODAY, -3)), row(addDays(TODAY, 2))));
  assert.equal(events.length, 1); assert.equal(events[0].kind, "stage");
});

test("R8 an up-to-date loan, a paid-off loan and rubbish say nothing", () => {
  assert.deepEqual(one(loan(row(addDays(TODAY, 30)))), []);
  assert.deepEqual(one({ balance: 0, schedule: [row(addDays(TODAY, -5))] }), []);
  assert.deepEqual(one(loan(row(addDays(TODAY, -5), 1650, 1650))), [], "a paid instalment is not late");
  assert.deepEqual(one(null), []); assert.deepEqual(one({}), []);
});

test("R8 a stage reached long ago is recorded but not announced; one reached within two weeks is", () => {
  for (const stage of DELINQUENCY_STAGES) {
    const reachedToday = one(loan(row(addDays(TODAY, -stage.from))))[0];
    assert.equal(reachedToday.stage, stage.id, `day ${stage.from} is ${stage.id}`);
    assert.equal(reachedToday.announce, true, `${stage.id}: reached today`);
    const old = one(loan(row(addDays(TODAY, -stage.from - STAGE_NOTICE_DAYS))))[0];
    if (old.stage === stage.id) assert.equal(old.announce, true, `${stage.id}: exactly ${STAGE_NOTICE_DAYS} days ago still announced`);
    const older = one(loan(row(addDays(TODAY, -stage.from - STAGE_NOTICE_DAYS - 1))))[0];
    if (older.stage === stage.id) assert.equal(older.announce, false, `${stage.id}: a day older is recorded only`);
  }
  assert.equal(one(loan(row(addDays(TODAY, -300))))[0].announce, false, "a loan late for months is not announced");
});

test("R8 the same thing has the same key every day, and a new thing has a new key", () => {
  const first = addDays(TODAY, -9);                                    // overdue from day 8 to day 30
  const keys = new Set(); for (let d = 0; d <= 20; d++) keys.add(one(loan(row(first)), addDays(TODAY, d))[0].key);
  assert.deepEqual([...keys], [`overdue:${first}`], "days 9 to 29 of lateness are one event");
  assert.notEqual(one(loan(row(first)), addDays(TODAY, 22))[0].key, `overdue:${first}`, "day 31 is the next stage");
  // the same loan paid up, then missing a later instalment: a new first-missed date, a new key
  const again = one(loan(row(addDays(TODAY, -60), 1650, 1650), row(addDays(TODAY, -2))))[0];
  assert.equal(again.key, `late:${addDays(TODAY, -2)}`);
  // due soon keeps its key from 3 days out to the day before; the day itself is a different kind
  const ks = [3, 2, 1].map((n) => one(loan(row(addDays(TODAY, 3))), addDays(TODAY, 3 - n))[0]);
  assert.ok(ks.every((e) => e.kind === "due_soon" && e.key === addDays(TODAY, 3)));
  assert.equal(one(loan(row(addDays(TODAY, 3))), addDays(TODAY, 3))[0].kind, "due_today");
});

test("R8 staff signing in on scattered days: each thing is announced once, and a gap gives one notice, not one per missed day", () => {
  // a loan due Dec 24, left unpaid for a month; staff sign in on these days only
  const l = loan(row("2026-12-24"));
  const signIns = ["2026-12-20", "2026-12-21", "2026-12-21", "2026-12-24", "2026-12-26", "2026-12-26", "2027-01-05", "2027-01-30", "2027-02-10", "2027-02-10"];
  const logged = new Set(), announced = [];
  for (const day of signIns) for (const e of one(l, day)) { const id = `${e.kind}|${e.key}`; if (logged.has(id)) continue; logged.add(id); if (e.announce) announced.push(`${day} ${e.kind}`); }
  assert.deepEqual(announced, [
    "2026-12-21 due_soon",      // 3 days ahead (Dec 20 was 4 days ahead: nothing to say)
    "2026-12-24 due_today",
    "2026-12-26 stage",         // late (day 2)
    "2027-01-05 stage",         // overdue (day 12): one notice for the stage, not one per day since
    "2027-01-30 stage",         // seriously overdue (day 37)
  ]);                           // Feb 10 is the same stage as Jan 30: nothing new, however many sign in
});

test("R8 the first sign-in after launch records the backlog silently, and tells staff only what is new", () => {
  const rows = [
    { id: 1, ref: "A", status: "Overdue", balance: 5000, instalment_due: 1000, due_date: addDays(TODAY, -200), payment_schedules: [{ due_date: addDays(TODAY, -200), amount: 1000, paid_amount: 0, status: "Pending" }] },
    { id: 2, ref: "B", status: "Overdue", balance: 5000, instalment_due: 1000, due_date: addDays(TODAY, -90), payment_schedules: [{ due_date: addDays(TODAY, -90), amount: 1000, paid_amount: 0, status: "Pending" }] },
    { id: 3, ref: "C", status: "Overdue", balance: 5000, instalment_due: 1000, due_date: addDays(TODAY, -3), payment_schedules: [{ due_date: addDays(TODAY, -3), amount: 1000, paid_amount: 0, status: "Pending" }] },
    { id: 4, ref: "D", status: "Active", balance: 5000, instalment_due: 1000, due_date: addDays(TODAY, 2), payment_schedules: [{ due_date: addDays(TODAY, 2), amount: 1000, paid_amount: 250, status: "Partial" }] },
  ];
  const plan = planReminders(rows, TODAY);
  assert.equal(plan.length, 4, "every loan with something to say is recorded");
  const said = Object.fromEntries(plan.map((e) => [e.ref, e.announce]));
  assert.deepEqual(said, { A: false, B: false, C: true, D: true }, "200 and 90 days late: reached long ago; 3 days late and due in 2 days: new");
  assert.equal(plan.find((e) => e.ref === "D").amount, 750, "the notice names the unpaid part of the instalment");
});

test("R8 loan rows become events; closed or paid-off loans are left out", () => {
  const base = { id: 9, ref: "Z", balance: 100, instalment_due: 100, due_date: TODAY, payment_schedules: [] };
  assert.equal(planReminders([{ ...base, status: "Active" }], TODAY).length, 1);
  assert.equal(planReminders([{ ...base, status: "Closed" }], TODAY).length, 0);
  assert.equal(planReminders([{ ...base, status: "Active", balance: 0 }], TODAY).length, 0);
  assert.equal(planReminders(null, TODAY).length, 0);
  const [e] = planReminders([{ ...base, status: "Active" }], TODAY);
  assert.equal(e.kind, "due_today"); assert.equal(e.amount, 100, "no schedule: the loan's own instalment");
});

test("R8 a borrower's notice is attached only to an announced payment reminder for a borrower with an account", () => {
  const plan = [
    { repayment_id: 1, ref: "A", kind: "due_soon", key: "2026-12-24", announce: true, bucket: "due_soon", dueDate: "2026-12-24", daysToDue: 3, amount: 1650 },
    { repayment_id: 2, ref: "B", kind: "due_today", key: TODAY, announce: true, bucket: "due_today", dueDate: TODAY, daysToDue: 0, amount: 850 },
    { repayment_id: 3, ref: "C", kind: "stage", key: "late:x", announce: true, bucket: "stage_new" },
    { repayment_id: 4, ref: "D", kind: "due_soon", key: "k", announce: true, bucket: "due_soon", dueDate: "2026-12-23", daysToDue: 2, amount: 100 },
    { repayment_id: 5, ref: "E", kind: "stage", key: "review:y", announce: false, bucket: "stage_serious" },
  ];
  assert.deepEqual(refsNeedingOwners(plan), ["A", "B", "D"]);
  const { events, digest } = buildRun(plan, { A: 11, B: 12 });
  assert.equal(digest, REMINDER_DIGEST);
  const by = Object.fromEntries(events.map((e) => [e.ref, e]));
  assert.equal(by.A.borrower_user_id, 11); assert.equal(by.A.title, "Payment due soon"); assert.match(by.A.message, /A .*₱1,650.*Dec 24, 2026.*in 3 days/);
  assert.equal(by.B.borrower_user_id, 12); assert.match(by.B.message, /due today/);
  for (const r of ["C", "D", "E"]) assert.equal(by[r].borrower_user_id, undefined, `${r}: no borrower notice`);
  assert.equal(events.length, 5, "events without a notice are still recorded");
  assert.equal(by.E.announce, false);
});

test("R8 borrower wording is plain, and says 'in 1 day' not 'in 1 days'", () => {
  const n = (daysToDue) => reminderNotice({ kind: "due_soon", dueDate: "2026-12-22", daysToDue }, { ref: "DP-1", amount: 1650.5 });
  assert.match(n(1).message, /in 1 day\./); assert.match(n(2).message, /in 2 days\./);
  assert.match(n(1).message, /₱1,650\.5/);
  assert.equal(reminderNotice({ kind: "stage" }, { ref: "x", amount: 1 }), null);
});

test("R8 the staff summary reads in order, counts correctly and says nothing when nothing happened", () => {
  assert.equal(reminderDigestText({}), null); assert.equal(reminderDigestText(null), null); assert.equal(reminderDigestText({ due_today: 0 }), null);
  assert.equal(reminderDigestText({ due_today: 1 }), "1 instalment is due today.");
  assert.equal(reminderDigestText({ due_soon: 1 }), "1 payment falls due in the next 3 days.", "reads right with nothing before it");
  assert.equal(reminderDigestText({ stage_new: 2, due_soon: 3, due_today: 1, stage_serious: 4 }),
    "1 instalment is due today; 3 payments fall due in the next 3 days; 4 loans are now seriously overdue or for review; 2 loans have just become late or overdue.");
  // every bucket an event can carry has wording, with a place for the number
  const buckets = new Set(["due_today", "due_soon", "stage_new", "stage_serious"]);
  assert.deepEqual([...REMINDER_DIGEST.order].sort(), [...buckets].sort());
  for (const b of buckets) assert.ok(REMINDER_DIGEST.lines[b][1].includes("{n}"));
});

test("R8 migration 026, the API and the route agree: the same kinds, the same buckets, the same function arguments", () => {
  const sql = fs.readFileSync(path.join(ROOT, "backend/migrations/026_reminder_events.sql"), "utf8");
  for (const k of ["due_soon", "due_today", "stage"]) assert.ok(sql.includes(`'${k}'`), k);
  assert.match(sql, /kind in \('due_soon', 'due_today', 'stage'\)/);
  // every event the code can make fits the table's check
  for (const l of [loan(row(addDays(TODAY, 2))), loan(row(TODAY)), loan(row(addDays(TODAY, -4)))]) for (const e of one(l)) assert.ok(["due_soon", "due_today", "stage"].includes(e.kind) && e.key.length <= 40);
  const route = fs.readFileSync(path.join(ROOT, "backend/src/routes/loans.js"), "utf8");
  const args = /create or replace function run_reminders\(([\s\S]*?)\)\s*returns/.exec(sql)[1].match(/p_\w+/g);
  const called = /rpc\("run_reminders", \{([\s\S]*?)\}\)/.exec(route)[1].match(/p_\w+/g);
  assert.deepEqual([...called].sort(), [...args].sort());
  // the SQL reads exactly the fields buildRun() writes
  const sample = buildRun([{ repayment_id: 1, ref: "A", kind: "due_soon", key: "k", announce: true, bucket: "due_soon", dueDate: "2026-12-24", daysToDue: 3, amount: 1 }], { A: 5 }).events[0];
  for (const f of ["repayment_id", "kind", "key", "announce", "bucket", "borrower_user_id", "title", "message", "ref"]) { assert.ok(f in sample, f); assert.ok(sql.includes(`'${f}'`), `${f} is read by run_reminders()`); }
});

// ─── the route, with a stand-in for the database ─────────────────────────────
// The route counts from the Philippine date, so the fixture does too (the UTC date is a day behind from 16:00 to midnight UTC).
const open = (id, ref, dueOffset, extra = {}) => ({ id, ref, status: "Active", balance: 5000, instalment_due: 1000, due_date: addDays(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10), dueOffset), payment_schedules: [], ...extra });

routeTest("R8 POST /api/loans/reminders reads the open loans, finds the borrowers' accounts, and hands the events to the database function", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.tables.repayments = [open(1, "DP-1", 2), open(2, "DP-2", 0), open(3, "DP-3", -40), open(4, "DP-4", 30)];
    S.tables.loan_applications = [{ ref: "DP-1", borrower_user_id: 21 }, { ref: "DP-2", borrower_user_id: null }];
    S.rpcResult = { data: { recorded: 3, announced: 3, borrowers: 1, staff: 2 }, error: null };
    const r = await post(`${url}/reminders`);
    assert.equal(r.status, 200); assert.equal(r.body.data.announced, 3); assert.equal(r.body.data.staff, 2); assert.match(r.body.data.today, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(S.rpcCalls.length, 1); assert.equal(S.rpcCalls[0].name, "run_reminders");
    const { p_events: ev, p_digest: dg } = S.rpcCalls[0].args;
    assert.equal(dg.title, "Payment reminders");
    assert.equal(ev.length, 3, "DP-4 is a month from due: nothing to say");
    const by = Object.fromEntries(ev.map((e) => [e.ref, e]));
    assert.equal(by["DP-1"].kind, "due_soon"); assert.equal(by["DP-1"].borrower_user_id, 21); assert.match(by["DP-1"].message, /₱1,000/);
    assert.equal(by["DP-2"].kind, "due_today"); assert.equal(by["DP-2"].borrower_user_id, undefined, "no online account: recorded, no notice");
    assert.equal(by["DP-3"].kind, "stage"); assert.equal(by["DP-3"].bucket, "stage_serious");
    assert.deepEqual(S.queried, ["repayments", "loan_applications"]);
  } finally { srv.close(); }
});

routeTest("R8 nothing to say means no call to the database function at all", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.tables.repayments = [open(1, "DP-1", 30), open(2, "DP-2", 45)];
    const r = await post(`${url}/reminders`);
    assert.equal(r.status, 200); assert.equal(r.body.data.recorded, 0); assert.equal(r.body.data.announced, 0);
    assert.equal(S.rpcCalls.length, 0); assert.deepEqual(S.queried, ["repayments"], "no borrower lookup either");
  } finally { srv.close(); }
});

routeTest("R8 only the Coop Officer or LGU Admin can raise reminders; the database's refusal is passed on and logged", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.tables.repayments = [open(1, "DP-1", 1)];
    for (const role of ["msme_borrower", "city_councilor", "super_admin"]) { S.role = role; const r = await post(`${url}/reminders`); assert.equal(r.status, 403, role); }
    assert.equal(S.rpcCalls.length, 0); assert.equal(S.queried.length, 0);
    for (const role of ["coop_officer", "lgu_admin"]) { S.role = role; S.rpcResult = null; assert.equal((await post(`${url}/reminders`)).status, 200, role); }
    S.role = "coop_officer"; S.rpcResult = { data: null, error: { code: "42501", message: "Only the Coop Officer or the LGU Admin can raise payment reminders." } };
    const r = await post(`${url}/reminders`); assert.equal(r.status, 403); assert.match(S.audits.at(-1).action, /reminders refused/i);
    S.rpcResult = { data: null, error: { code: "23514", message: "bad" } }; assert.equal((await post(`${url}/reminders`)).status, 409);
  } finally { srv.close(); }
});
