"use strict";
// R8 · the follow-up log: what an entry must say, whether a promise was kept, and which loans need work today.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { checkCollectionAction, promiseStatusOf, caseOf, collectionMessage, ACTION_TYPES, ACTION_OUTCOMES, CASE_GROUPS } = require("../src/lib/delinquency");

const ROOT = path.join(__dirname, "..", "..");
const BLOCK = /\/\/ <collection-cases>[\s\S]*?\/\/ <\/collection-cases>/;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const TODAY = "2026-12-21";
const ok = (raw) => { const r = checkCollectionAction(raw, TODAY); assert.ok(r.ok, r.error); return r.value; };
const bad = (raw, re) => { const r = checkCollectionAction(raw, TODAY); assert.equal(r.ok, false, JSON.stringify(raw)); if (re) assert.match(r.error, re); return r.error; };

test("R8 the front end carries the same follow-up code as the API, byte for byte", () => {
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/delinquency.js"), "utf8").match(BLOCK);
  const ui = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8").match(BLOCK);
  assert.ok(api && ui);
  assert.equal(ui[0], api[0], "edit both copies together");
});

test("R8 a call, visit or message must say what happened; a refusal or 'other' must say what was said", () => {
  for (const type of ["call", "visit", "message"]) {
    bad({ type }, /what happened/i);
    bad({ type, outcome: "nope" }, /what happened/i);
    assert.equal(ok({ type, outcome: "no_answer" }).outcome, "no_answer");
    bad({ type, outcome: "refused" }, /note/i);
    bad({ type, outcome: "other", note: "  " }, /note/i);
    assert.equal(ok({ type, outcome: "refused", note: "Says the payment was made to a collector" }).note, "Says the payment was made to a collector");
  }
});

test("R8 a note needs its text, and nothing is longer than 500 characters", () => {
  bad({ type: "note" }, /note/i);
  bad({ type: "note", note: "ok" }, /3 characters/);
  bad({ type: "note", note: "x".repeat(501) }, /500/);
  assert.equal(ok({ type: "note", note: "x".repeat(500) }).note.length, 500);
  assert.equal(ok({ type: "call", outcome: "reached", note: "   " }).note, null, "a blank note is no note");
});

test("R8 a promise needs a date (today to 90 days ahead) and an amount (up to ₱100,000)", () => {
  const base = { type: "promise", promisedDate: addDays(TODAY, 5), promisedAmount: 1650 };
  assert.equal(ok(base).promisedAmount, 1650);
  assert.equal(ok({ ...base, promisedDate: TODAY }).promisedDate, TODAY, "today is allowed");
  bad({ ...base, promisedDate: addDays(TODAY, -1) }, /past/);
  bad({ ...base, promisedDate: addDays(TODAY, 91) }, /90 days/);
  assert.ok(ok({ ...base, promisedDate: addDays(TODAY, 90) }));
  bad({ ...base, promisedDate: "" }, /date/); bad({ ...base, promisedDate: "next Friday" }, /date/); bad({ ...base, promisedDate: "2026-02-30" }, /date/);
  bad({ ...base, promisedAmount: 0 }, /amount/); bad({ ...base, promisedAmount: -5 }, /amount/); bad({ ...base, promisedAmount: "abc" }, /amount/);
  bad({ ...base, promisedAmount: 100000.01 }, /amount/); assert.ok(ok({ ...base, promisedAmount: 100000 }));
  assert.equal(ok({ ...base, promisedAmount: "1650.456" }).promisedAmount, 1650.46, "pesos are rounded to the centavo");
  assert.equal(ok({ ...base, outcome: "reached" }).outcome, null, "a promise carries no outcome");
});

test("R8 only a promise carries a date and amount; a call that comes with one has them dropped, not kept", () => {
  const v = ok({ type: "call", outcome: "reached", promisedDate: addDays(TODAY, 5), promisedAmount: 500 });
  assert.equal(v.promisedDate, null); assert.equal(v.promisedAmount, null);
});

test("R8 every entry says when the case comes back, and that is never in the past", () => {
  assert.equal(ok({ type: "call", outcome: "no_answer" }).nextActionDate, addDays(TODAY, 3));
  assert.equal(ok({ type: "note", note: "Left word with the neighbour" }).nextActionDate, addDays(TODAY, 3));
  assert.equal(ok({ type: "promise", promisedDate: addDays(TODAY, 10), promisedAmount: 800 }).nextActionDate, addDays(TODAY, 11), "the day after the promised date");
  assert.equal(ok({ type: "call", outcome: "reached", nextActionDate: addDays(TODAY, 7) }).nextActionDate, addDays(TODAY, 7));
  bad({ type: "call", outcome: "reached", nextActionDate: addDays(TODAY, -1) }, /past/);
  bad({ type: "call", outcome: "reached", nextActionDate: addDays(TODAY, 181) }, /nearer/);
  bad({ type: "call", outcome: "reached", nextActionDate: "soon" }, /date/);
});

test("R8 unknown or missing types, and garbage input, are refused rather than thrown on", () => {
  for (const raw of [null, undefined, {}, { type: "dance" }, { type: "" }, "call", 5, { type: ["call"] }]) bad(raw);
  assert.equal(checkCollectionAction({ type: "call", outcome: "reached" }, TODAY).ok, true);
});

test("R8 a promise is kept by payments made since it was logged, enough to cover the amount", () => {
  const promise = { date: "2026-12-18", promisedDate: "2026-12-24", promisedAmount: 1000 };
  assert.equal(promiseStatusOf(promise, [], "2026-12-21"), "open");
  assert.equal(promiseStatusOf(promise, [], "2026-12-24"), "open", "the promised date itself is still open");
  assert.equal(promiseStatusOf(promise, [], "2026-12-25"), "broken");
  assert.equal(promiseStatusOf(promise, [{ date: "2026-12-20", amount: 1000 }], "2026-12-25"), "kept");
  assert.equal(promiseStatusOf(promise, [{ date: "2026-12-20", amount: 400 }, { date: "2026-12-23", amount: 600 }], "2026-12-25"), "kept", "two payments add up");
  assert.equal(promiseStatusOf(promise, [{ date: "2026-12-20", amount: 999 }], "2026-12-25"), "broken", "₱1 short is not kept");
  assert.equal(promiseStatusOf(promise, [{ date: "2026-12-10", amount: 5000 }], "2026-12-21"), "open", "a payment made before the promise does not count");
  assert.equal(promiseStatusOf(promise, [{ date: "2026-12-18", amount: 1000 }], "2026-12-25"), "kept", "paid the day it was logged counts");
  assert.equal(promiseStatusOf(promise, null, "2026-12-21"), "open");
});

// A loan one instalment late, with the entries given.
const late = (actions = [], paymentHistory = [], extra = {}) => ({
  balance: 3300, schedule: [{ dueDate: addDays(TODAY, -10), amount: 1650, paidAmount: 0, status: "Pending" }, { dueDate: addDays(TODAY, 20), amount: 1650, paidAmount: 0, status: "Pending" }],
  actions, paymentHistory, ...extra,
});
const act = (id, type, date, more = {}) => ({ id, type, date, at: date + "T09:00:00Z", nextActionDate: addDays(date, 3), ...more });

test("R8 a late loan nobody has contacted is a follow-up; one up to date is not on the list at all", () => {
  assert.equal(caseOf(late(), TODAY).group, "follow_up");
  assert.equal(caseOf({ balance: 3300, schedule: [{ dueDate: addDays(TODAY, 20), amount: 1650, paidAmount: 0, status: "Pending" }], actions: [] }, TODAY).group, null);
  assert.equal(caseOf({ balance: 0, schedule: [], actions: [] }, TODAY).group, null);
});

test("R8 after a contact the case waits until the date to come back, then returns", () => {
  const called = (date, next) => late([act(1, "call", date, { nextActionDate: next })]);
  assert.equal(caseOf(called(TODAY, addDays(TODAY, 3)), TODAY).group, null, "called today, back in three days");
  assert.equal(caseOf(called(addDays(TODAY, -3), TODAY), TODAY).group, "follow_up", "the day to come back has arrived");
  assert.equal(caseOf(called(addDays(TODAY, -5), addDays(TODAY, -2)), TODAY).group, "follow_up", "and stays until someone follows up");
});

test("R8 an open promise waits, one due today is flagged, and a broken one is the first thing to chase", () => {
  const promised = (promisedDate, loggedDate = addDays(TODAY, -2)) => late([act(1, "promise", loggedDate, { promisedDate, promisedAmount: 1650, nextActionDate: addDays(promisedDate, 1) })]);
  assert.equal(caseOf(promised(addDays(TODAY, 2)), TODAY).group, null);
  assert.equal(caseOf(promised(TODAY), TODAY).group, "promised_today");
  const broken = caseOf(promised(addDays(TODAY, -1), addDays(TODAY, -4)), TODAY);
  assert.equal(broken.group, "broken"); assert.equal(broken.promiseStatus, "broken");
  // paid what was promised: kept, and the loan is still late for the rest, so it goes back to the follow-up rule
  const kept = caseOf(late([act(1, "promise", addDays(TODAY, -4), { promisedDate: addDays(TODAY, -1), promisedAmount: 1650, nextActionDate: addDays(TODAY, 0) })], [{ date: addDays(TODAY, -2), amount: 1650 }]), TODAY);
  assert.equal(kept.promiseStatus, "kept"); assert.notEqual(kept.group, "broken");
});

test("R8 once someone follows up after a broken promise, it stops being 'broken' and waits for its new date", () => {
  const promise = act(1, "promise", addDays(TODAY, -6), { promisedDate: addDays(TODAY, -3), promisedAmount: 1650, nextActionDate: addDays(TODAY, -2) });
  assert.equal(caseOf(late([promise]), TODAY).group, "broken");
  const after = caseOf(late([promise, act(2, "call", addDays(TODAY, -1), { outcome: "reached", nextActionDate: addDays(TODAY, 2) })]), TODAY);
  assert.equal(after.promiseStatus, "broken", "the promise stays recorded as broken");
  assert.equal(after.group, null, "but the case is being handled");
  const due = caseOf(late([promise, act(2, "call", addDays(TODAY, -1), { outcome: "reached", nextActionDate: TODAY })]), TODAY);
  assert.equal(due.group, "follow_up");
});

test("R8 the latest entry is last, whatever order they arrive in; ties keep the later id", () => {
  const a = act(1, "call", "2026-12-18"), b = act(3, "note", "2026-12-20"), c = act(2, "visit", "2026-12-20");
  const k = caseOf(late([a, b, c]), TODAY);
  assert.deepEqual(k.actions.map((x) => x.id), [3, 2, 1]);
  assert.equal(k.last.id, 3);
});

test("R8 the names shown for types, outcomes and groups are all in both languages", () => {
  for (const group of [ACTION_TYPES, ACTION_OUTCOMES, CASE_GROUPS]) for (const v of Object.values(group)) assert.ok(v.en && v.fil);
  assert.deepEqual(Object.keys(ACTION_TYPES), ["call", "visit", "message", "promise", "note"]);
});

test("R8 the reminder message names the borrower, amount and date in English and Filipino, and promises no penalty or action", () => {
  const en = collectionMessage("en", { name: "Imelda", amount: "₱1,650", date: "Dec 11, 2026" });
  const fil = collectionMessage("fil", { name: "Imelda", amount: "₱1,650", date: "Dec 11, 2026" });
  for (const m of [en, fil]) { assert.match(m, /Imelda/); assert.match(m, /₱1,650/); assert.match(m, /Dec 11, 2026/); assert.doesNotMatch(m, /penalt|multa|court|korte|kaso|demanda|barangay hall/i); }
  assert.notEqual(en, fil);
});

test("R8 migration 025 and the API stay in step: the same limits, the same function arguments", () => {
  const sql = fs.readFileSync(path.join(ROOT, "backend/migrations/025_collection_actions.sql"), "utf8");
  const lib = fs.readFileSync(path.join(ROOT, "backend/src/lib/delinquency.js"), "utf8");
  const num = (name) => Number(new RegExp(`${name} = (\\d+)`).exec(lib)[1]);
  assert.match(sql, new RegExp(`today \\+ ${num("MAX_PROMISE_AHEAD_DAYS")}\\b`));
  assert.match(sql, new RegExp(`today \\+ ${num("MAX_NEXT_ACTION_AHEAD_DAYS")}\\b`));
  assert.match(sql, new RegExp(`today \\+ ${num("NEXT_CONTACT_DAYS")} end`), "the default follow-up gap");
  assert.match(sql, new RegExp(`promised_amount > 0 and promised_amount <= ${num("MAX_PROMISE_PESOS")}`));
  assert.match(sql, /length\(btrim\(note\)\) between 3 and 500/);
  for (const t of Object.keys(ACTION_TYPES)) assert.ok(sql.includes(`'${t}'`), t);
  for (const o of Object.keys(ACTION_OUTCOMES)) assert.ok(sql.includes(`'${o}'`), o);
  // the route calls the function with exactly the arguments it declares
  const route = fs.readFileSync(path.join(ROOT, "backend/src/routes/loans.js"), "utf8");
  const args = /create or replace function log_collection_action\(([\s\S]*?)\)\s*returns/.exec(sql)[1].match(/p_\w+/g);
  const called = /rpc\("log_collection_action", \{([\s\S]*?)\}\)/.exec(route)[1].match(/p_\w+/g);
  assert.deepEqual([...called].sort(), [...args].sort());
});

// ─── the route, with a stand-in for the database ─────────────────────────────
let hasDeps = true; try { require.resolve("express"); } catch { hasDeps = false; }
const routeTest = (name, fn) => test(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);
function mountLoans() {
  const stub = (rel, exp) => { const id = require.resolve(path.join(__dirname, "..", "src", rel)); require.cache[id] = { id, filename: id, loaded: true, exports: exp }; };
  const S = { rpcCalls: [], rpcResult: null, selects: [], audits: [], role: "coop_officer" };
  const db = {
    rpc: async (name, args) => { S.rpcCalls.push({ name, args }); return S.rpcResult || { data: { id: 7, ref: "DP-X", ...args }, error: null }; },
    from: () => { const b = { select(q) { S.selects.push(q); return b; }, order() { return b; }, then(res) { return Promise.resolve({ data: [], error: null }).then(res); } }; return b; },
  };
  // the real capability table and refusal handling; only the sign-in step is replaced
  stub("lib/db.js", { admin: () => db, unwrap: (r) => { if (r.error) throw r.error; return r.data; }, forUser: () => db, actorStore: { run: (_s, next) => next() } });
  stub("lib/audit.js", { record: async (_req, e) => { S.audits.push(e); }, refused: async (_req, e) => { S.audits.push({ ...e, outcome: "Refused" }); } });
  stub("lib/settings.js", { get: async () => ({}) });
  delete require.cache[require.resolve("../src/middleware/auth")];
  const realAuth = require("../src/middleware/auth");
  stub("middleware/auth.js", { ...realAuth, authenticate: (req, _res, next) => { req.user = { id: 3, full_name: "Officer", role: S.role }; req.db = db; next(); } });
  stub("lib/notify.js", { notify: async () => {} });
  delete require.cache[require.resolve("../src/routes/loans")];
  const express = require("express");
  const app = express(); app.use(express.json()); app.use("/api/loans", require("../src/routes/loans"));
  app.use((err, _req, res, _next) => res.status(500).json({ error: String(err && err.message) }));
  return new Promise((resolve) => { const srv = app.listen(0, "127.0.0.1", () => resolve({ S, srv, url: `http://127.0.0.1:${srv.address().port}/api/loans` })); });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));

routeTest("R8 POST /api/loans/:id/actions checks the entry, then hands exactly the checked values to the database function", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    let r = await post(`${url}/12/actions`, { type: "promise", promisedDate: addDays(new Date().toISOString().slice(0, 10), 4), promisedAmount: "1650", note: "  Friday  ", nextActionDate: "", extra: "ignored" });
    assert.equal(r.status, 201);
    assert.equal(S.rpcCalls.length, 1);
    const a = S.rpcCalls[0];
    assert.equal(a.name, "log_collection_action");
    assert.equal(a.args.p_repayment, 12); assert.equal(a.args.p_type, "promise"); assert.equal(a.args.p_promised_amount, 1650);
    assert.equal(a.args.p_note, "Friday", "trimmed"); assert.equal(a.args.p_outcome, null);
    assert.ok(a.args.p_next_action_date > a.args.p_promised_date, "the follow-up defaults to the day after the promise");
    assert.equal(S.audits.length, 1); assert.match(S.audits[0].action, /Logged follow-up: Promise to pay/);
  } finally { srv.close(); }
});

routeTest("R8 a bad entry or a bad loan number never reaches the database", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    for (const [id, body, re] of [[12, { type: "call" }, /what happened/i], [12, {}, /Choose what was done/], [12, { type: "promise", promisedDate: "2020-01-01", promisedAmount: 5 }, /past/], ["abc", { type: "note", note: "hello" }, /not found/i], [0, { type: "note", note: "hello" }, /not found/i], [-4, { type: "note", note: "hello" }, /not found/i]]) {
      const r = await post(`${url}/${id}/actions`, body);
      assert.equal(r.status, 422, JSON.stringify(body)); assert.match(r.body.error, re);
    }
    assert.equal(S.rpcCalls.length, 0);
  } finally { srv.close(); }
});

routeTest("R8 the database's refusals come back as 403 (not allowed), 404 (no such loan) or 409 (not now), and are logged", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    for (const [code, status] of [["42501", 403], ["P0002", 404], ["23514", 409]]) {
      S.rpcResult = { data: null, error: { code, message: `db says ${code}` } };
      const r = await post(`${url}/5/actions`, { type: "call", outcome: "reached" });
      assert.equal(r.status, status); assert.equal(r.body.error, `db says ${code}`);
    }
    assert.equal(S.audits.length, 3); assert.ok(S.audits.every((e) => e.outcome === "Refused"));
  } finally { srv.close(); }
});

routeTest("R8 a borrower cannot log a follow-up, and the loans list asks for the follow-up log", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "msme_borrower";
    const r = await post(`${url}/5/actions`, { type: "call", outcome: "reached" });
    assert.equal(r.status, 403); assert.equal(S.rpcCalls.length, 0);
    assert.match(S.audits.at(-1).action, /requiring payment\.record/, "the refusal is logged");
    S.role = "city_councilor";
    assert.equal((await post(`${url}/5/actions`, { type: "call", outcome: "reached" })).status, 403, "the Councilor reads, and does not log");
    S.role = "lgu_admin";
    assert.equal((await post(`${url}/5/actions`, { type: "note", note: "Admin note" })).status, 201);
    S.role = "coop_officer";
    const list = await fetch(url).then((x) => x.json());
    assert.deepEqual(list.data, []);
    assert.match(S.selects[0], /collection_actions\(\*\)/);
  } finally { srv.close(); }
});
