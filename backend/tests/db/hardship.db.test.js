"use strict";
// Migration 030 on a real Postgres (opt-in: set DP_TEST_DB_URL, see harness.js; skipped otherwise): "I need help paying".
// Who may ask, who may answer, one open request per loan, the answer written once, nothing edited or removed, who can read what.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const H = require("./harness");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "rollback", "030_down.sql"), "utf8");
const UP = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "030_hardship_requests.sql"), "utf8");

describe("030 · request_hardship() and answer_hardship()", { skip: !H.enabled && H.skipReason }, () => {
  let T, db, P, loan, loanB, B2, B3, loanClosed, firstId;
  const ask = (who, id, help, msg, keep = false) => H.as(db, who, (q) => q("select * from request_hardship($1, $2, $3)", [id, help, msg]), keep);
  const answer = (who, id, resp, note, keep = false) => H.as(db, who, (q) => q("select * from answer_hardship($1, $2, $3)", [id, resp, note]), keep);

  before(async () => {
    T = await H.freshDb("030"); db = T.db; P = await H.seedPeople(db);
    loan = await H.seedLoan(db, { ref: "DP-2026-0001", status: "Overdue", borrowerUserId: P.borrower });
    B2 = await H.seedBorrower(db, 2);
    loanB = await H.seedLoan(db, { ref: "DP-2026-0002", status: "Overdue", borrowerUserId: B2.id });
    B3 = await H.seedBorrower(db, 3);
    loanClosed = await H.seedLoan(db, { ref: "DP-2026-0003", borrowerUserId: B3.id });
    await db.query("update repayments set paid = 9900, balance = 0, status = 'Closed' where id = $1", [loanClosed]);
  });
  after(async () => { if (T) await T.drop(); });

  it("only the borrower the loan belongs to can ask: not staff, not another borrower, not the service key acting for either", async () => {
    for (const [name, who] of [["officer", P.OFFICER], ["admin", P.ADMIN], ["another borrower", B2.who], ["service for officer", { actor: P.officer }], ["service for another borrower", { actor: B2.id }], ["service for nobody", {}]]) {
      const r = await ask(who, loan, "more_time", "I need a few more weeks"); assert.ok(!r.ok && /Only the borrower/.test(r.err), `${name}: ${r.err}`);
    }
    assert.equal((await db.query("select count(*) n from hardship_requests")).rows[0].n, "0");
  });

  it("refuses an unknown kind of help, 'other' without a message, a message over 500 characters, a loan that does not exist and a paid-off loan", async () => {
    for (const [help, msg, id, re] of [["free_money", "x", loan, /Choose the kind of help/], [null, "x", loan, /Choose the kind of help/], ["other", "", loan, /Tell the office/], ["other", "  ab ", loan, /Tell the office/],
      ["more_time", "x".repeat(501), loan, /500 characters/], ["more_time", null, 99999, /Only the borrower/], ["more_time", null, loanClosed, /paid in full/]]) {
      const r = await ask(id === loanClosed ? B3.who : P.BORROWER, id, help, msg); assert.ok(!r.ok && re.test(r.err), `${help} ${String(msg).slice(0, 8)} ${id}: ${r.err}`);
    }
  });

  it("the borrower asks for help on their own loan; the request is open, names them and is kept", async () => {
    const r = await ask(P.BORROWER, loan, "smaller_payments", "  My stall was flooded in November.  ", true);
    assert.ok(r.ok, r.err); const h = r.out.rows[0]; firstId = h.id;
    assert.deepStrictEqual([h.status, h.help, h.message, h.requested_by, h.response], ["Open", "smaller_payments", "My stall was flooded in November.", "Imelda Vergara", null]);
    assert.ok((await ask({ actor: P.borrower }, loanB, "more_time", null)).ok === false, "the service key acting for the borrower still cannot reach someone else's loan");
  });

  it("only one request waits at a time (said in words, and held by a unique index)", async () => {
    const r = await ask(P.BORROWER, loan, "more_time", null); assert.ok(!r.ok && /already have a request waiting/.test(r.err), r.err);
    const raw = await H.as(db, {}, (q) => q("insert into hardship_requests (repayment_id, help, requested_by) values ($1, 'more_time', 'x')", [loan]));
    assert.ok(!raw.ok && /hardship_one_open|duplicate/.test(raw.err), raw.err);
  });

  it("only the Coop Officer or the LGU Admin can answer: not the borrower, not the service key for the borrower or nobody", async () => {
    for (const [name, who] of [["borrower", P.BORROWER], ["service for borrower", { actor: P.borrower }], ["service for nobody", {}]]) {
      const r = await answer(who, firstId, "agreed", "We agree to arrange new payments."); assert.ok(!r.ok && /Only the Coop Officer or the LGU Admin/.test(r.err), `${name}: ${r.err}`);
    }
  });

  it("an answer needs a known response and a note of 5 to 500 characters, and a missing request is not found", async () => {
    for (const [resp, note, id, re] of [["maybe", "We will see about it", firstId, /Choose the answer/], [null, "We will see about it", firstId, /Choose the answer/], ["agreed", "abcd", firstId, /at least 5/], ["agreed", "   ", firstId, /at least 5/],
      ["agreed", "x".repeat(501), firstId, /500 characters/], ["agreed", "We agree to arrange new payments.", 99999, /not found/]]) {
      const r = await answer(P.OFFICER, id, resp, note); assert.ok(!r.ok && re.test(r.err), `${resp} ${String(note).slice(0, 6)}: ${r.err}`);
    }
  });

  it("the Coop Officer answers; the answer is written once, with who and when, and cannot be changed", async () => {
    const forged = await H.as(db, {}, (q) => q("update hardship_requests set status = 'Answered', response = 'agreed', response_note = 'forged answer', answered_on = current_date, answered_by = 'Nobody' where id = $1", [firstId]));
    assert.ok(!forged.ok && /answered once/.test(forged.err), `an answer cannot be written around answer_hardship(): ${forged.err}`);
    assert.equal((await db.query("select status from hardship_requests where id = $1", [firstId])).rows[0].status, "Open");
    const r = await answer(P.OFFICER, firstId, "will_contact", "An officer will visit on Friday to talk about the payments.", true);
    assert.ok(r.ok, r.err); const h = r.out.rows[0];
    assert.deepStrictEqual([h.status, h.response, h.answered_by], ["Answered", "will_contact", "Jose Reyes"]); assert.ok(h.answered_on);
    const again = await answer(P.ADMIN, firstId, "declined", "Changed my mind about this one."); assert.ok(!again.ok && /already answered/.test(again.err), again.err);
    for (const sql of ["update hardship_requests set response_note = 'edited note here' where id = $1", "update hardship_requests set status = 'Open' where id = $1", "update hardship_requests set help = 'more_time' where id = $1", "delete from hardship_requests where id = $1"]) {
      const e = await H.as(db, {}, (q) => q(sql, [firstId])); assert.ok(!e.ok && /answered once|not removed/.test(e.err), `${sql}: ${e.err}`);
    }
    const bor = await H.as(db, P.BORROWER, (q) => q("update hardship_requests set response = 'agreed' where id = $1", [firstId])); assert.ok(!bor.ok, "a borrower cannot edit their request or the answer");
  });

  it("after an answer a new request can be made, and the LGU Admin (or the service key acting for them) can answer it", async () => {
    const r = await ask(P.BORROWER, loan, "cannot_pay_now", "Still no income this month.", true); assert.ok(r.ok, r.err);
    const a = await answer({ actor: P.admin }, r.out.rows[0].id, "declined", "The instalments stay; please see the office.", true);
    assert.ok(a.ok, a.err); assert.deepStrictEqual([a.out.rows[0].response, a.out.rows[0].answered_by], ["declined", "Maria Santos"]);
  });

  it("a borrower reads only their own requests; staff read all; the activity log recorded them", async () => {
    const other = await ask(B2.who, loanB, "other", "Our shop closed after the fire.", true); assert.ok(other.ok, other.err);
    const mine = await H.as(db, P.BORROWER, (q) => q("select repayment_id from hardship_requests")); assert.deepStrictEqual([...new Set(mine.out.rows.map((x) => x.repayment_id))], [String(loan)]);
    assert.equal(mine.out.rows.length, 2);
    const theirs = await H.as(db, B2.who, (q) => q("select repayment_id from hardship_requests")); assert.deepStrictEqual(theirs.out.rows.map((x) => x.repayment_id), [String(loanB)]);
    const staff = await H.as(db, P.OFFICER, (q) => q("select count(*) n from hardship_requests")); assert.equal(staff.out.rows[0].n, "3");
    assert.ok(Number((await db.query("select count(*) n from audit_logs where table_name = 'hardship_requests'")).rows[0].n) >= 5);
  });

  it("the rollback refuses while requests exist and changes nothing", async () => {
    await assert.rejects(db.query(DOWN), /cannot be rolled back: 3 requests for help/);
    await db.query("rollback");
    assert.notEqual((await db.query("select to_regclass('hardship_requests') t")).rows[0].t, null);
  });

  it("with none, the rollback removes everything, runs twice harmlessly, and 030 applies again", async () => {
    const T2 = await H.freshDb("030");
    try {
      const d = T2.db, q = async (s) => (await d.query(s)).rows;
      await d.query(UP); await d.query(DOWN);
      assert.equal((await q("select to_regclass('hardship_requests') t"))[0].t, null);
      assert.equal((await q("select 1 from pg_proc where proname in ('request_hardship','answer_hardship','hardship_requests_guard')")).length, 0);
      await d.query(DOWN); await d.query(UP);
      assert.equal((await q("select to_regclass('hardship_requests') t"))[0].t, "hardship_requests");
    } finally { await T2.drop(); }
  });
});
