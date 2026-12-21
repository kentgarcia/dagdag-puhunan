"use strict";
// R8 · stages of lateness, derived from the due dates; one rule for every list and for the reminder job.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { DELINQUENCY_STAGES, delinquencyOf, delinquencyStage, stageForDaysLate } = require("../src/lib/delinquency");

const ROOT = path.join(__dirname, "..", "..");
const BLOCK = /\/\/ <delinquency>[\s\S]*?\/\/ <\/delinquency>/;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const TODAY = "2026-12-21";
const row = (dueDate, amount = 1650, paidAmount = 0, status) => ({ dueDate, amount, paidAmount, status: status || (paidAmount >= amount ? "Paid" : paidAmount > 0 ? "Partial" : "Pending") });

test("R8 the front end carries the same delinquency code as the API, byte for byte", () => {
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/delinquency.js"), "utf8").match(BLOCK);
  const ui = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8").match(BLOCK);
  assert.ok(api && ui);
  assert.equal(ui[0], api[0], "edit both copies together");
});

test("R8 every number of days late falls in exactly one stage, at the spec's boundaries", () => {
  for (let d = 1; d <= 400; d++) assert.equal(DELINQUENCY_STAGES.filter((s) => d >= s.from && d <= s.to).length, 1, `day ${d}`);
  const at = (d) => stageForDaysLate(d).id;
  assert.deepEqual([1, 7, 8, 30, 31, 90, 91, 400].map(at), ["late", "late", "overdue", "overdue", "serious", "serious", "review", "review"]);
  assert.equal(stageForDaysLate(0), null);
  // The reports' aging buckets (1-30, 31-60, 61-90, 90+) share the 30-day and 90-day edges.
  assert.notEqual(at(30), at(31)); assert.notEqual(at(90), at(91));
  assert.deepEqual(["late", "overdue", "serious", "review", "due_soon"].map((id) => delinquencyStage(id).id), ["late", "overdue", "serious", "review", "due_soon"]);
  assert.equal(delinquencyStage("nope"), null);
  for (const s of [...DELINQUENCY_STAGES, delinquencyStage("due_soon")]) assert.ok(s.en && s.fil && s.next && ["amber", "red", "blue"].includes(s.tone));
});

test("R8 a loan one day late, and one a long way late, are told apart", () => {
  const oneDay = delinquencyOf({ balance: 3300, schedule: [row(addDays(TODAY, -1)), row(addDays(TODAY, 29))] }, TODAY);
  assert.equal(oneDay.stage, "late"); assert.equal(oneDay.daysLate, 1); assert.equal(oneDay.amountPastDue, 1650); assert.equal(oneDay.missedCount, 1);
  const long = delinquencyOf({ balance: 3300, schedule: [row(addDays(TODAY, -120)), row(addDays(TODAY, -90)), row(addDays(TODAY, 30))] }, TODAY);
  assert.equal(long.stage, "review"); assert.equal(long.daysLate, 120); assert.equal(long.amountPastDue, 3300); assert.equal(long.missedCount, 2);
  assert.equal(long.firstMissedDue, addDays(TODAY, -120)); assert.equal(long.nextDue, addDays(TODAY, 30));
});

test("R8 the amount past due is the unpaid part: a part-paid instalment counts what is left, a paid one nothing", () => {
  const d = delinquencyOf({ balance: 2000, schedule: [row("2026-10-10", 1650, 1650), row("2026-11-10", 1650, 650), row("2026-12-10", 1650, 0), row("2027-01-10", 1650)] }, TODAY);
  assert.equal(d.amountPastDue, 1000 + 1650);
  assert.equal(d.missedCount, 2);
  assert.equal(d.firstMissedDue, "2026-11-10", "the earliest unpaid instalment sets the days late");
  assert.equal(d.daysLate, 41);
});

test("R8 'due soon' starts three days before the due date and includes the due date itself", () => {
  const at = (n) => delinquencyOf({ balance: 1650, schedule: [row(addDays(TODAY, n))] }, TODAY);
  assert.equal(at(4).stage, null);
  assert.equal(at(3).stage, "due_soon");
  assert.equal(at(0).stage, "due_soon"); assert.equal(at(0).daysLate, 0);
  assert.equal(at(-1).stage, "late");
  assert.equal(at(3).daysToDue, 3);
});

test("R8 a loan with nothing owed, or already paid, is not late", () => {
  assert.equal(delinquencyOf({ balance: 0, schedule: [row("2026-01-01")] }, TODAY).stage, null);
  assert.equal(delinquencyOf({ balance: 500, schedule: [row("2026-01-01", 1650, 1650)] }, TODAY).stage, null, "every instalment paid");
  for (const bad of [null, undefined, {}, { balance: "x" }]) assert.equal(delinquencyOf(bad, TODAY).stage, null);
  assert.equal(delinquencyOf({ balance: 100, schedule: [row("2026-01-01")] }, "").stage, null);
});

test("R8 a loan with no schedule uses its next due date and instalment, like firstMissedDue always did", () => {
  const d = delinquencyOf({ balance: 5000, dueDate: addDays(TODAY, -10), due: 1650 }, TODAY);
  assert.equal(d.stage, "overdue"); assert.equal(d.daysLate, 10); assert.equal(d.amountPastDue, 1650);
  assert.equal(delinquencyOf({ balance: 800, dueDate: addDays(TODAY, -10), due: 1650 }, TODAY).amountPastDue, 800, "never more than what is owed");
});

test("R8 days late agrees with the earlier firstMissedDue / daysOverdue on any loan", () => {
  // The earlier rules (decided 16 Nov 2026), as they were in the front end.
  const firstMissedDue = (r, today) => {
    if (!r || !(Number(r.balance) > 0)) return null;
    const rows = (r.schedule || []).filter((x) => x.status !== "Paid" && x.dueDate < today);
    if ((r.schedule || []).length) return rows.length ? rows[0].dueDate : null;
    return r.dueDate && r.dueDate < today ? r.dueDate : null;
  };
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const n = 1 + Math.floor(rnd() * 8), start = -Math.floor(rnd() * 200);
    const paid = Math.floor(rnd() * (n + 1));
    const schedule = Array.from({ length: n }, (_, k) => row(addDays(TODAY, start + 30 * k), 1650, k < paid ? 1650 : (k === paid && rnd() < 0.4 ? 500 : 0)));
    const loan = { balance: 1 + Math.floor(rnd() * 9000), schedule };
    const old = firstMissedDue(loan, TODAY), now = delinquencyOf(loan, TODAY);
    assert.equal(now.firstMissedDue, old, JSON.stringify(schedule));
    assert.equal(now.daysLate, old ? Math.round((Date.parse(TODAY) - Date.parse(old)) / 86400000) : 0);
  }
});
