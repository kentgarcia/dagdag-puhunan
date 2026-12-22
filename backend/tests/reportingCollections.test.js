"use strict";
// R7 + R8: the Collections and Follow-up report. It counts what the office did about late accounts, from the follow-ups, promises, penalties,
// waivers and requests for help each loan carries. Every figure is worked out from dated records, so a closed month reads the same later.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const R = require("../src/lib/reporting");

const ROOT = path.join(__dirname, "..", "..");
const LIB = fs.readFileSync(path.join(ROOT, "backend/src/lib/reporting.js"), "utf8");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");

const TO = "2026-12-22", PER = { from: "2026-12-01", to: TO }, NOV = { from: "2026-11-01", to: "2026-11-30" };
const sched = (start, n) => Array.from({ length: n }, (_, i) => { const d = new Date(start + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + i + 1); return { dueDate: d.toISOString().slice(0, 10), amount: 1000 }; });
/** A loan of 6 x 1,000; `paid` instalments paid on their due dates; `extra` adds the collection records. */
const loan = (ref, releasedOn, paid, extra = {}) => {
  const schedule = sched(releasedOn, 6);
  return { ref, name: `Borrower ${ref}`, barangay: "Narra", category: "Food", loaned: 6000, releasedOn, schedule,
           payments: schedule.slice(0, paid).map((s) => ({ date: s.dueDate, amount: 1000 })), ...extra };
};
const act = (id, type, date, o = {}) => ({ id, type, date, promisedDate: null, promisedAmount: null, nextActionDate: null, ...o });

const book = () => [
  // 10 days late. A call and a message, then a promise for the 30th; a penalty posted, part of it waived; asked for help and was answered.
  loan("L10", "2026-10-12", 1, {
    actions: [act(1, "call", "2026-12-14"), act(2, "message", "2026-12-18", { nextActionDate: "2026-12-25" }),
              act(3, "promise", "2026-12-20", { promisedDate: "2026-12-30", promisedAmount: 1000, nextActionDate: "2026-12-30" })],
    penalties: [{ date: "2026-12-20", amount: 150 }], waivers: [{ date: "2026-12-21", amount: 50 }],
    hardship: [{ help: "more_time", date: "2026-12-19", answeredOn: "2026-12-21" }],
  }),
  // 45 days late. Visited before the period; a penalty and a waiver last month; asked for help last month and is still waiting.
  loan("L45", "2026-08-07", 2, {
    actions: [act(4, "visit", "2026-11-20")], penalties: [{ date: "2026-11-15", amount: 200 }], waivers: [{ date: "2026-11-30", amount: 25 }],
    hardship: [{ help: "smaller_payments", date: "2026-11-28", answeredOn: null }],
  }),
  // 75 days late, nothing logged; asked for help this month and is waiting.
  loan("L75", "2026-08-08", 1, { hardship: [{ help: "cannot_pay_now", date: "2026-12-10", answeredOn: null }] }),
  // 155 days late. A promise on the 5th for the 12th and nothing paid since: broken. Asked for help in November and was answered in November.
  loan("L120", "2026-06-20", 0, {
    actions: [act(5, "promise", "2026-12-05", { promisedDate: "2026-12-12", promisedAmount: 1000 })],
    hardship: [{ help: "other", date: "2026-11-15", answeredOn: "2026-11-18" }],
  }),
  // Was late; promised on the 8th, paid 1,000 on the 14th: kept, and no longer late on the 22nd.
  { ...loan("KEPT", "2026-10-05", 1, { actions: [act(6, "promise", "2026-12-08", { promisedDate: "2026-12-15", promisedAmount: 1000 })] }),
    payments: [{ date: "2026-11-05", amount: 1000 }, { date: "2026-12-14", amount: 1000 }] },
  loan("CUR", "2026-12-01", 0),                                   // not late, no records
  loan("DONE", "2026-03-01", 6, { actions: [act(7, "note", "2026-12-02")] }),   // repaid; the office still wrote a note on it
  loan("LATER", "2027-01-05", 0, { actions: [act(8, "call", "2026-12-03")] }),  // not released on the report date: not counted
];
const sum = (rep) => Object.fromEntries(rep.summary.map(([k, v]) => [k, v]));
const table = (rep, title) => rep.tables.find((t) => t.title === title);

test("R7 the collections report counts follow-ups, promises, penalties, waivers and help requests in the period", () => {
  const rep = R.formalReport("collections", { loans: book(), apps: [] }, PER);
  const s = sum(rep);
  assert.strictEqual(rep.title, "Collections and Follow-up Report");
  assert.strictEqual(s["Late accounts on the last day"], 4, "L10, L45, L75 and L120; KEPT paid up on the 14th");
  assert.strictEqual(s["Follow-ups logged in the period"], 6, "three on L10, one each on L120, KEPT and the note on the repaid loan; the visit was last month and the call on the unreleased loan does not count");
  assert.strictEqual(s["Late accounts followed up in the period"], 2, "L10 and L120");
  assert.strictEqual(s["Late accounts with nothing logged yet"], 1, "L75 only: L45 was visited last month");
  assert.strictEqual(s["Promises to pay made in the period"], 3);
  assert.strictEqual(s["Promises kept"], 1);
  assert.strictEqual(s["Promises broken"], 1);
  assert.strictEqual(s["Promises still open"], 1);
  assert.strictEqual(s["Penalties posted in the period"], 150, "the 200 posted in November is last month's");
  assert.strictEqual(s["Penalties waived in the period"], 50, "the 25 waived in November is last month's");
  assert.strictEqual(s["Requests for help received in the period"], 2, "L10 on the 19th and L75 on the 10th");
  assert.strictEqual(s["Requests for help waiting on the last day"], 2, "L75, and L45 from November");
});

test("R7 follow-ups by kind, promises and the late accounts are listed correctly", () => {
  const rep = R.formalReport("collections", { loans: book(), apps: [] }, PER);
  assert.deepStrictEqual(table(rep, "Follow-ups logged, by kind").rows,
    [["Call", 1, 1], ["Message", 1, 1], ["Promise to pay", 3, 3], ["Note", 1, 1]], "only the kinds that were logged");
  assert.strictEqual(table(rep, "Follow-ups logged, by kind").totalRow[1], 6, "the entries add up to what the summary says");
  const promises = table(rep, "Promises to pay made in the period");
  assert.deepStrictEqual(promises.rows.map((r) => [r[0], r[2], r[3], r[4], r[5], r[6]]), [
    ["L120", "2026-12-05", "2026-12-12", 1000, 0, "Broken"],
    ["KEPT", "2026-12-08", "2026-12-15", 1000, 1000, "Kept"],
    ["L10", "2026-12-20", "2026-12-30", 1000, 0, "Still open"]]);
  const late = table(rep, "Late accounts and their last follow-up, least followed first");
  assert.deepStrictEqual(late.rows.map((r) => r[0]), ["L75", "L120", "L45", "L10"], "never followed up first, then the longest late");
  assert.deepStrictEqual(late.rows[0].slice(3), [75, "None yet", "—", 0, "—"]);
  assert.deepStrictEqual(late.rows[3].slice(3), [10, "2026-12-20", "Promise to pay", 3, "2026-12-30"], "the latest entry names the kind and the day to come back");
  assert.deepStrictEqual(late.rows[2].slice(3), [45, "2026-11-20", "Visit", 0, "—"], "a visit before the period is still the last follow-up");
  const pen = table(rep, "Penalties posted and waived in the period");
  assert.deepStrictEqual(pen.rows, [["L10", "Borrower L10", 150, 50]]);
  assert.deepStrictEqual(pen.totalRow.slice(2), [150, 50]);
  const help = table(rep, "Requests for help, received in the period or still waiting");
  assert.deepStrictEqual(help.rows.map((r) => [r[0], r[2], r[3], r[4]]), [
    ["L45", "2026-11-28", "Smaller payments", "Waiting"], ["L75", "2026-12-10", "Cannot pay right now", "Waiting"], ["L10", "2026-12-19", "More time to pay", "2026-12-21"]]);
});

test("R7 the late accounts here are the ones the Overdue report and Portfolio at Risk list", () => {
  const input = { loans: book(), apps: [] };
  const col = R.formalReport("collections", input, PER), od = R.formalReport("overdue", input, PER), par = R.formalReport("par", input, PER);
  const refs = (rep, title) => table(rep, title).rows.map((r) => r[0]).sort();
  assert.deepStrictEqual(refs(col, "Late accounts and their last follow-up, least followed first"), refs(od, "Overdue accounts, longest first"));
  assert.deepStrictEqual(refs(col, "Late accounts and their last follow-up, least followed first"), refs(par, "Loans at risk, longest first"));
  assert.strictEqual(sum(col)["Late accounts on the last day"], sum(od)["Overdue accounts"]);
});

test("R7-A3 a closed month reads the same later: records dated after it change nothing", () => {
  const before = R.formalReport("collections", { loans: book(), apps: [] }, NOV);
  const later = book().map((l) => ({ ...l,
    actions: [...(l.actions || []), act(900, "call", "2026-12-15"), act(901, "promise", "2026-12-16", { promisedDate: "2026-12-20", promisedAmount: 500 })],
    penalties: [...(l.penalties || []), { date: "2026-12-10", amount: 999 }], waivers: [...(l.waivers || []), { date: "2026-12-11", amount: 999 }],
    hardship: [...(l.hardship || []), { help: "other", date: "2026-12-12", answeredOn: null }],
    payments: [...l.payments, { date: "2026-12-18", amount: 700 }] }));
  const after = R.formalReport("collections", { loans: later, apps: [] }, NOV);
  assert.deepStrictEqual(after, before);
  // and a help request answered after the month was still waiting at the end of it
  const withAnswer = book().map((l) => (l.ref === "L45" ? { ...l, hardship: [{ help: "smaller_payments", date: "2026-11-28", answeredOn: "2026-12-05" }] } : l));
  assert.strictEqual(sum(R.formalReport("collections", { loans: withAnswer, apps: [] }, NOV))["Requests for help waiting on the last day"], 1, "L45's request was answered on 5 December, so on 30 November it was still waiting; L75 asked on 10 December and L120 was answered in November");
});

test("R7 the edges: a promise made on the report date is open; paid exactly the amount is kept; a day with nothing is zeros", () => {
  const one = (o) => R.formalReport("collections", { loans: [loan("P", "2026-10-12", 1, { actions: [act(1, "promise", "2026-12-10", o)] })], apps: [] }, PER);
  assert.strictEqual(table(one({ promisedDate: TO, promisedAmount: 1000 }), "Promises to pay made in the period").rows[0][6], "Still open", "the promised day itself is not yet broken");
  assert.strictEqual(table(one({ promisedDate: "2026-12-21", promisedAmount: 1000 }), "Promises to pay made in the period").rows[0][6], "Broken");
  const exact = R.formalReport("collections", { loans: [{ ...loan("P", "2026-10-12", 1, { actions: [act(1, "promise", "2026-12-10", { promisedDate: "2026-12-15", promisedAmount: 1000 })] }),
    payments: [{ date: "2026-11-12", amount: 1000 }, { date: "2026-12-10", amount: 600 }, { date: "2026-12-12", amount: 400 }] }], apps: [] }, PER);
  assert.strictEqual(table(exact, "Promises to pay made in the period").rows[0][6], "Kept", "two payments since the promise add up to the amount");
  assert.strictEqual(table(exact, "Promises to pay made in the period").rows[0][5], 1000);
  // a payment made after the report's last day is not counted towards a promise made inside the period
  const early = R.formalReport("collections", { loans: [{ ...loan("P", "2026-10-12", 1, { actions: [act(1, "promise", "2026-12-08", { promisedDate: "2026-12-15", promisedAmount: 1000 })] }),
    payments: [{ date: "2026-11-12", amount: 1000 }, { date: "2026-12-14", amount: 1000 }] }], apps: [] }, { from: "2026-12-01", to: "2026-12-12" });
  assert.deepStrictEqual(table(early, "Promises to pay made in the period").rows[0].slice(5), [0, "Still open"], "the 14 December payment is after the 12th");
  const none = R.formalReport("collections", { loans: [loan("Q", "2026-12-01", 0)], apps: [] }, PER);
  assert.strictEqual(sum(none)["Follow-ups logged in the period"], 0);
  assert.strictEqual(sum(none)["Penalties posted in the period"], 0);
  assert.match(none.notes[0], /No records match/);
  for (const t of none.tables) for (const row of t.rows) assert.strictEqual(row.length, t.columns.length);
});

test("R7 every row has as many cells as its table has columns, and the notes say what each count means", () => {
  const rep = R.formalReport("collections", { loans: book(), apps: [] }, PER);
  for (const t of rep.tables) for (const row of t.rows) assert.strictEqual(row.length, t.columns.length, t.title);
  const notes = rep.notes.join(" ");
  assert.match(notes, /A waiver is shown in the period it was made/);
  assert.match(notes, /A promise is kept when the payments received from the day it was made reach the amount promised/);
  assert.match(notes, /defaults until the City confirms them/);
  assert.match(notes, /message only: it does not move a due date or stop a penalty/);
  const names = R.DEFINITIONS.map((d) => d[0]);
  assert.ok(names.includes("Promise kept") && names.includes("Follow-up"));
});

test("R7 the page builds the same report: same code, a card, a name for Kausap, and the records passed in", () => {
  assert.ok(JSX.includes('["collections", "Collections and Follow-up Report"') && LIB.includes('["collections", "Collections and Follow-up Report"'));
  assert.ok(JSX.includes('["Promise kept"') && JSX.includes('["Follow-up"'));
  // reportInputs gives each loan the records the report reads
  const a = JSX.indexOf("const reportInputs = "), b = JSX.indexOf("const apps = (store.apps", a);
  const inputs = JSX.slice(a, b);
  for (const field of ["actions: (r.actions", "penalties: (r.penalties", "waivers: (r.waivers", "hardship: (r.hardship"]) assert.ok(inputs.includes(field), field);
  const K = require("../src/lib/kausap");
  const CTX = { today: TO, user: { role: "lgu_admin" }, loans: [], apps: [] };
  const nav = (q) => { const r = K.answer(q, { ...CTX }); return r.actions && r.actions[0] && r.actions[0].nav && r.actions[0].nav[1] && r.actions[0].nav[1].type; };
  assert.strictEqual(nav("make the collections and follow-up report"), "collections");
  assert.strictEqual(nav("make a report on follow-ups"), "collections");
  assert.strictEqual(nav("gumawa ng report sa pangako"), "collections");
  assert.strictEqual(nav("make the collection report"), "collection", "the plain collection report is still the repayment one");
  assert.strictEqual(nav("make the overdue report"), "overdue");
});
