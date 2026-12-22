"use strict";
// Migration 029 on a real Postgres (opt-in: set DP_TEST_DB_URL, see harness.js; skipped otherwise). Migrations 001 to 029 are
// applied to a throwaway database, so this also shows the whole series loads in order. The people are real sessions: a signed-in
// account is a client session, the API is the service key acting for a named user (migration 013).
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const H = require("./harness");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "rollback", "029_down.sql"), "utf8");
const UP = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "029_penalty_waivers.sql"), "utf8");

describe("029 · waive_penalty()", { skip: !H.enabled && H.skipReason }, () => {
  let T, db, P, loan, loan2, loan3;
  const waive = (who, id, amt, why, keep = false) => H.as(db, who, (q) => q("select * from waive_penalty($1, $2, $3)", [id, amt, why]), keep);
  const state = async (id) => (await db.query("select paid, balance, penalty_total, penalty_waived, status, instalment_due from repayments where id=$1", [id])).rows[0];
  const num = (v) => Number(v);

  before(async () => {
    T = await H.freshDb("029"); db = T.db; P = await H.seedPeople(db);
    loan = await H.seedLoan(db, { ref: "DP-2026-0001", status: "Overdue", borrowerUserId: P.borrower });
    const pen = await H.as(db, P.OFFICER, (q) => q("select * from apply_penalty($1, 1650, 'Missed instalments, per the programme rule')", [loan]), true);
    assert.ok(pen.ok, pen.err);
  });
  after(async () => { if (T) await T.drop(); });

  it("only the LGU Admin can waive: not the Coop Officer, not a borrower, not the service key for either, not an unnamed service key", async () => {
    for (const [name, who] of [["officer", P.OFFICER], ["borrower", P.BORROWER], ["service for officer", { actor: P.officer }], ["service for nobody", {}]]) {
      const r = await waive(who, loan, 100, "Flood in the barangay");
      assert.ok(!r.ok && /Only the LGU Admin/.test(r.err), `${name}: ${r.err}`);
    }
    assert.equal(num((await state(loan)).penalty_waived), 0);
  });

  it("refuses a short or long reason, a zero, negative or oversized amount, and more than is charged, changing nothing", async () => {
    for (const [amt, why, re] of [[100, "no", /Say why/], [100, "abcd", /Say why/], [100, "x".repeat(301), /300/], [0, "Flood in the barangay", /Enter the amount/], [-5, "Flood in the barangay", /Enter the amount/],
      [100000.01, "Flood in the barangay", /Enter the amount/], [1650.01, "Flood in the barangay", /Only ₱1,650\.00/]]) {
      const r = await waive(P.ADMIN, loan, amt, why); assert.ok(!r.ok && re.test(r.err), `${amt} ${why}: ${r.err}`);
    }
    const s = await state(loan); assert.deepStrictEqual([num(s.balance), num(s.penalty_waived)], [11550, 0]);
    assert.ok((await waive(P.ADMIN, loan, 5, "abcde")).ok, "five characters is enough");
  });

  it("a part waiver by the signed-in Admin lowers the balance, keeps the ledger and 'posted', and writes one entry naming the person and role", async () => {
    const r = await waive(P.ADMIN, loan, 650.5, "Flood in the barangay, first half waived", true);
    assert.ok(r.ok, r.err); assert.equal(num(r.out.rows[0].balance), 10899.5);
    const s = await state(loan);
    assert.equal(num(s.paid) + num(s.balance), 9900 + 1650 - 650.5, "paid + balance = loaned + posted - waived");
    assert.equal(num(s.penalty_total), 1650, "penalty_total still means posted, so a waived penalty is not offered to be posted again");
    const w = (await db.query("select * from penalty_waivers where repayment_id=$1", [loan])).rows;
    assert.equal(w.length, 1); assert.equal(w[0].waived_by, "Maria Santos"); assert.equal(w[0].waived_by_role, "lgu_admin"); assert.equal(num(w[0].amount), 650.5); assert.match(w[0].reason, /Flood/);
  });

  it("only what is still charged can be waived next; the API's service key acting for the Admin can waive the rest and the entry names the Admin", async () => {
    const over = await waive({ actor: P.admin }, loan, 1000, "The rest, by decision of the office");
    assert.ok(!over.ok && /₱999\.50/.test(over.err), over.err);
    const r = await waive({ actor: P.admin }, loan, 999.5, "The rest, by decision of the office", true);
    assert.ok(r.ok, r.err); assert.equal(num(r.out.rows[0].penalty_waived), 1650);
    const names = (await db.query("select waived_by, waived_by_role from penalty_waivers where repayment_id=$1 order by id", [loan])).rows;
    assert.deepStrictEqual(names.map((x) => [x.waived_by, x.waived_by_role]), [["Maria Santos", "lgu_admin"], ["Maria Santos", "lgu_admin"]]);
    const again = await waive(P.ADMIN, loan, 1, "Again after everything is waived"); assert.ok(!again.ok && /already waived/.test(again.err), again.err);
    const s = await state(loan); assert.deepStrictEqual([num(s.balance), s.status], [9900, "Overdue"]);
  });

  it("waivers and the waived total cannot be edited or removed by anyone, and the ledger rule refuses an unbalanced edit", async () => {
    let r = await H.as(db, {}, (q) => q("update repayments set penalty_waived = 0 where id=$1", [loan])); assert.ok(!r.ok && /waive_penalty/.test(r.err), r.err);
    r = await H.as(db, {}, (q) => q("update penalty_waivers set reason='edited reason' where repayment_id=$1", [loan])); assert.ok(!r.ok && /history/.test(r.err), r.err);
    r = await H.as(db, {}, (q) => q("delete from penalty_waivers where repayment_id=$1", [loan])); assert.ok(!r.ok && /history/.test(r.err), r.err);
    r = await H.as(db, P.ADMIN, (q) => q("insert into penalty_waivers (repayment_id, amount, reason, waived_by, waived_by_role) values ($1, 5, 'sneaky insert', 'x', 'lgu_admin')", [loan])); assert.ok(!r.ok, "no direct insert");
    r = await H.as(db, {}, (q) => q("update repayments set balance = balance - 100 where id=$1", [loan])); assert.ok(!r.ok && /ledger_balances/.test(r.err), r.err);
    r = await H.as(db, {}, (q) => q("update repayments set penalty_waived = 2000, penalty_total = 1650 where id=$1", [loan])); assert.ok(!r.ok, "waived can never exceed posted");
  });

  it("the borrower reads the waivers on their own loan; the database's activity log recorded them", async () => {
    const r = await H.as(db, P.BORROWER, (q) => q("select count(*) n from penalty_waivers")); assert.ok(r.ok, r.err); assert.equal(num(r.out.rows[0].n), 2);
    const other = await H.as(db, P.OFFICER, (q) => q("select count(*) n from penalty_waivers")); assert.equal(num(other.out.rows[0].n), 2, "staff read them too");
    assert.ok(num((await db.query("select count(*) n from audit_logs where table_name = 'penalty_waivers'")).rows[0].n) >= 2);
  });

  it("waiving the last of the balance closes the loan; a closed loan, or a balance smaller than the waiver, is refused", async () => {
    loan2 = await H.seedLoan(db, { ref: "DP-2026-0002" });
    await H.as(db, P.OFFICER, (q) => q("select * from apply_penalty($1, 330, 'Missed instalment, per the programme rule')", [loan2]), true);
    await db.query("update repayments set paid = 9900, balance = 330 where id=$1", [loan2]);
    const r = await waive(P.ADMIN, loan2, 330, "Office error, penalty should not have been posted", true);
    assert.ok(r.ok, r.err); const s = await state(loan2); assert.deepStrictEqual([s.status, num(s.balance), num(s.instalment_due)], ["Closed", 0, 0]);
    const closed = await waive(P.ADMIN, loan2, 1, "Waive on a closed loan"); assert.ok(!closed.ok && /paid in full/.test(closed.err), closed.err);
    loan3 = await H.seedLoan(db, { ref: "DP-2026-0003" });
    await H.as(db, P.OFFICER, (q) => q("select * from apply_penalty($1, 500, 'Missed instalment, per the programme rule')", [loan3]), true);
    await db.query("update repayments set paid = 10300, balance = 100 where id=$1", [loan3]);
    const big = await waive(P.ADMIN, loan3, 200, "More than the balance still owed"); assert.ok(!big.ok && /balance is ₱100\.00/.test(big.err), big.err);
  });

  it("the rollback refuses while waivers exist and changes nothing", async () => {
    await assert.rejects(db.query(DOWN), /cannot be rolled back: 3 waiver entries/);
    await db.query("rollback");
    assert.equal((await db.query("select count(*) n from information_schema.columns where table_name='repayments' and column_name='penalty_waived'")).rows[0].n, "1");
  });

  it("with no waivers the rollback removes everything and restores 014's ledger rule; it can be run twice, and 029 applies again afterwards", async () => {
    const T2 = await H.freshDb("029");
    try {
      const d = T2.db, q = async (s) => (await d.query(s)).rows;
      await d.query(UP);   // idempotent: a second application changes nothing and does not fail
      await d.query(DOWN);
      assert.equal((await q("select 1 from information_schema.columns where table_name='repayments' and column_name='penalty_waived'")).length, 0);
      assert.equal((await q("select to_regclass('penalty_waivers') t"))[0].t, null);
      assert.equal((await q("select 1 from pg_proc where proname in ('waive_penalty','penalty_waived_guard','penalty_waivers_immutable')")).length, 0);
      assert.match((await q("select pg_get_constraintdef(oid) d from pg_constraint where conname='ledger_balances'"))[0].d.replace(/\s+/g, " "), /paid \+ balance\) = \(loaned \+ penalty_total\)/);
      await d.query(DOWN);   // twice is harmless
      await d.query(UP);     // and it applies again
      assert.equal((await q("select to_regclass('penalty_waivers') t"))[0].t, "penalty_waivers");
    } finally { await T2.drop(); }
  });
});
