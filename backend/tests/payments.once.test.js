"use strict";
// R1 · a payment is saved once: concurrent posts to one loan keep the ledger right, a resent
// request gets the first answer, an OR number is used once, and a notice isn't repeated while unread.
const test0 = require("node:test");
// The route needs the backend's packages (npm install). Without them this file is skipped, not failed.
let hasDeps = true; try { require.resolve("express"); require.resolve("zod"); } catch { hasDeps = false; }
const test = (name, fn) => test0(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);
const assert = require("node:assert");
const path = require("path");

// a small in-memory database that answers a little later, so concurrent posts really overlap
const T = {};
const reset = () => {
  T.repayments = [{ id: 1, ref: "R1", loaned: 3000, paid: 0, balance: 3000, penalty_total: 0, borrower_id: null, due_date: "2026-12-01", status: "Active", borrowers: { full_name: "Test", email: null } }];
  T.payment_schedules = [1, 2, 3].map((i) => ({ repayment_id: 1, instalment: i, due_date: `2026-1${i - 1}-01`.replace("2026-10-01", "2026-10-01"), amount: 1000, paid_amount: 0, status: "Pending" }));
  T.payments = []; T.loan_applications = [{ ref: "R1", borrower_user_id: 5, status: "Released" }]; T.notifications = []; T.users = [{ id: 9, role: "lgu_admin", status: "Active" }]; T.borrowers = [];
};
const later = () => new Promise((r) => setTimeout(r, Math.random() * 6));
function from(table) {
  const q = { f: [], op: "select", row: null, lim: null };
  const rows = () => (T[table] || []).filter((r) => q.f.every(([k, t, v]) => t === "eq" ? String(r[k]) === String(v) : t === "in" ? v.map(String).includes(String(r[k])) : t === "is" ? (r[k] ?? null) === v : true));
  const run = async (one) => {
    await later();
    if (q.op === "insert") { const row = { id: T[table].length + 1, ...q.row }; T[table].push(row); return { data: one ? row : [row], error: null }; }
    if (q.op === "update") { for (const r of rows()) Object.assign(r, q.row); return { data: null, error: null }; }
    let out = rows().map((r) => ({ ...r })); if (q.lim) out = out.slice(0, q.lim);
    return { data: one ? out[0] ?? null : out, error: null };
  };
  const b = {
    select() { return b; }, eq(k, v) { q.f.push([k, "eq", v]); return b; }, in(k, v) { q.f.push([k, "in", v]); return b; }, is(k, v) { q.f.push([k, "is", v]); return b; },
    order() { return b; }, limit(n) { q.lim = n; return b; }, insert(row) { q.op = "insert"; q.row = Array.isArray(row) ? row[0] : row; if (Array.isArray(row) && row.length > 1) { q.many = row; } return b; },
    update(row) { q.op = "update"; q.row = row; return b; },
    single() { return run(true); }, maybeSingle() { return run(true); },
    then(res, rej) { if (q.many) { T[table].push(...q.many.map((r, i) => ({ id: T[table].length + i + 1, ...r }))); return Promise.resolve({ data: q.many, error: null }).then(res, rej); } return run(false).then(res, rej); },
  };
  return b;
}
const fakeDb = { from };
const stub = (rel, exp) => { const id = require.resolve(path.join(__dirname, "..", "src", rel)); require.cache[id] = { id, filename: id, loaded: true, exports: exp }; };
stub("lib/db.js", { admin: () => fakeDb, unwrap: (r) => { if (r.error) throw r.error; return r.data; } });
stub("lib/audit.js", { record: async () => {} });
stub("lib/mail.js", { templates: { paymentReceived: () => ({}) }, send: async () => ({ sent: false }) });
const { postPayment } = hasDeps ? require("../src/routes/payments") : {};
const { idempotent, _reset } = require("../src/lib/once");
const { notify } = hasDeps ? require("../src/lib/notify") : {};
const req = { user: { id: 3, full_name: "Officer" }, log: { error() {} } };

test("R1 two payments to one loan at the same moment: both counted, ledger balanced", async () => {
  reset(); _reset();
  await Promise.all([postPayment({ req, repaymentId: 1, entry: { amount: 1000, paid_on: "2026-11-20", receipt_no: "OR-200001" } }), postPayment({ req, repaymentId: 1, entry: { amount: 500, paid_on: "2026-11-20", receipt_no: "OR-200002" } })]);
  const r = T.repayments[0];
  assert.strictEqual(T.payments.length, 2);
  assert.strictEqual(r.paid, 1500);
  assert.strictEqual(r.balance, 1500);
  const after = T.payments.map((p) => p.balance_after);
  assert.ok(new Set(after).size === 2 && Math.min(...after) === 1500, `each payment starts from the balance the other left (${after})`);
  assert.strictEqual(r.paid + r.balance, r.loaned);
});

test("OR1 a payment without an OR number is refused (422), nothing is saved, no number is made up", async () => {
  reset(); _reset();
  for (const receipt_no of [undefined, "", "   "]) {
    await assert.rejects(postPayment({ req, repaymentId: 1, entry: { amount: 500, paid_on: "2026-11-20", receipt_no } }),
      (e) => e.status === 422 && /Enter the OR number/.test(e.message));
  }
  assert.strictEqual(T.payments.length, 0);
  assert.strictEqual(T.repayments[0].paid, 0);
});

test("OR1 the schemas require an OR number for a payment and for each collection-round line", () => {
  const { schemas } = require("../src/middleware/validate");
  assert.strictEqual(schemas.payment.safeParse({ amount: 100 }).success, false);
  assert.strictEqual(schemas.payment.safeParse({ amount: 100, receipt_no: "  " }).success, false);
  assert.strictEqual(schemas.payment.safeParse({ amount: 100, receipt_no: "OR-1" }).success, true);
  const run = l => schemas.collectionRun.safeParse({ collected_on: "2026-11-20", collector: "Jose Reyes", lines: [l] }).success;
  assert.strictEqual(run({ repayment_id: 1, amount: 100 }), false);
  assert.strictEqual(run({ repayment_id: 1, amount: 100, receipt_no: "OR-77" }), true);
});

test("R1 an OR number already recorded is refused, and nothing is saved", async () => {
  reset(); _reset();
  await postPayment({ req, repaymentId: 1, entry: { amount: 500, paid_on: "2026-11-20", receipt_no: "OR-123456" } });
  await assert.rejects(postPayment({ req, repaymentId: 1, entry: { amount: 500, paid_on: "2026-11-21", receipt_no: "OR-123456" } }), (e) => e.status === 409 && /OR OR-123456 is already recorded/.test(e.message));
  assert.strictEqual(T.payments.length, 1);
  assert.strictEqual(T.repayments[0].paid, 500);
});

test("R1 the same request sent again gets the first answer, not a second payment", async () => {
  reset(); _reset();
  const send = () => idempotent("3:abc-123-key", () => postPayment({ req, repaymentId: 1, entry: { amount: 700, paid_on: "2026-11-20", receipt_no: "OR-200003" } }));
  const [a, b] = await Promise.all([send(), send()]);
  const c = await send();
  assert.strictEqual(T.payments.length, 1);
  assert.strictEqual(T.repayments[0].paid, 700);
  assert.strictEqual([a, b, c].filter((x) => x.replayed).length, 2);
  assert.strictEqual(a.value.payment.payment_ref, c.value.payment.payment_ref);
});

test("R1 a refused request can be sent again (it was not kept)", async () => {
  reset(); _reset();
  T.repayments[0].balance = 0;
  await assert.rejects(idempotent("3:k-refused-1", () => postPayment({ req, repaymentId: 1, entry: { amount: 100 } })));
  T.repayments[0].balance = 3000;
  const r = await idempotent("3:k-refused-1", () => postPayment({ req, repaymentId: 1, entry: { amount: 100, paid_on: "2026-11-20", receipt_no: "OR-200004" } }));
  assert.strictEqual(r.replayed, false); assert.strictEqual(T.payments.length, 1);
});

test("R1 a notice is not repeated to someone who hasn't read the first one about the same record", async () => {
  reset();
  const n1 = await notify(req, { roles: ["lgu_admin"], title: "Payment Recorded", message: "R1 — ₱100", recordLabel: "R1" });
  const n2 = await notify(req, { roles: ["lgu_admin"], title: "Payment Recorded", message: "R1 — ₱200", recordLabel: "R1" });
  assert.strictEqual(n1, 1); assert.strictEqual(n2, 0); assert.strictEqual(T.notifications.length, 1);
  T.notifications[0].read_at = "2026-11-26T01:00:00Z";
  const n3 = await notify(req, { roles: ["lgu_admin"], title: "Payment Recorded", message: "R1 — ₱300", recordLabel: "R1" });
  assert.strictEqual(n3, 1, "after it is read, the next one comes through");
  const n4 = await notify(req, { roles: ["lgu_admin"], title: "Payment Recorded", message: "R2 — ₱300", recordLabel: "R2" });
  assert.strictEqual(n4, 1, "another record is a new notice");
});

test("NOTIF1 paid in full: every Coop Officer, LGU Admin and City Councilor is told, not the officer who recorded it", async () => {
  reset(); _reset();
  T.users = [{ id: 9, role: "lgu_admin", status: "Active" }, { id: 3, role: "coop_officer", status: "Active" }, { id: 4, role: "coop_officer", status: "Active" },
             { id: 7, role: "city_councilor", status: "Active" }, { id: 90, role: "super_admin", status: "Active" }, { id: 11, role: "city_councilor", status: "Inactive" }];
  await postPayment({ req, repaymentId: 1, entry: { amount: 3000, paid_on: "2026-11-20", receipt_no: "OR-300001" } });
  const told = T.notifications.filter((n) => n.title === "Loan Paid in Full").map((n) => n.user_id).sort((a, b) => a - b);
  assert.deepStrictEqual(told, [4, 5, 7, 9], `told: ${told}`);
  assert.ok(T.notifications.every((n) => n.module === "accounts" && n.record_label === "R1"));
});

test("NOTIF1 a part payment still goes to the borrower only", async () => {
  reset(); _reset();
  T.users.push({ id: 7, role: "city_councilor", status: "Active" });
  await postPayment({ req, repaymentId: 1, entry: { amount: 1000, paid_on: "2026-11-20", receipt_no: "OR-300002" } });
  assert.deepStrictEqual(T.notifications.map((n) => n.user_id), [5]);
});
