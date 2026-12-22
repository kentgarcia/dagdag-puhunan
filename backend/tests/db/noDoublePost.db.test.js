"use strict";
// Migration 031 on a real Postgres (opt-in: set DP_TEST_DB_URL, see harness.js; skipped otherwise): a penalty is not posted twice.
// The race is real: separate connections ask to post the same week's penalty at the same moment.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const H = require("./harness");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "rollback", "031_down.sql"), "utf8");
const UP = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "031_penalty_no_double_post.sql"), "utf8");
const WHY = "Missed instalments, per the programme rule";

describe("031 · apply_penalty() will not post the same penalty twice", { skip: !H.enabled && H.skipReason }, () => {
  let T, db, P, loan, n = 0;
  const newLoan = async () => H.seedLoan(db, { ref: `DP-2026-${String(++n).padStart(4, "0")}`, status: "Overdue" });
  const post = (who, id, amt, seen, keep = false) => H.as(db, who, (q) => q("select * from apply_penalty($1, $2, $3, $4)", [id, amt, WHY, seen]), keep);
  const state = async (id) => (await db.query("select balance, penalty_total from repayments where id=$1", [id])).rows[0];
  const entries = async (id) => Number((await db.query("select count(*) n from penalties where repayment_id=$1", [id])).rows[0].n);

  before(async () => { T = await H.freshDb("031"); db = T.db; P = await H.seedPeople(db); loan = await newLoan(); });
  after(async () => { if (T) await T.drop(); });

  it("posting with the figure you saw works once; the same request again is refused, in words, and changes nothing", async () => {
    const first = await post(P.OFFICER, loan, 330, 0, true); assert.ok(first.ok, first.err);
    assert.deepStrictEqual([Number(first.out.rows[0].penalty_total), Number(first.out.rows[0].balance)], [330, 10230]);
    const again = await post(P.OFFICER, loan, 330, 0);
    assert.ok(!again.ok && /changed after you opened this window \(₱330\.00 is posted now\)/.test(again.err), again.err);
    assert.equal(again.code, "23514", "a check violation, which the API answers as 409");
    assert.equal(await entries(loan), 1); assert.equal(Number((await state(loan)).penalty_total), 330);
    const next = await post(P.ADMIN, loan, 33, 330, true); assert.ok(next.ok, "with the figure now on screen it posts"); assert.equal(Number(next.out.rows[0].penalty_total), 363);
  });

  it("a figure with centavos is compared to the centavo", async () => {
    const l = await newLoan();
    assert.ok((await post(P.OFFICER, l, 33.5, 0, true)).ok);
    assert.ok((await post(P.OFFICER, l, 10, 33.49)).ok === false, "33.49 is not 33.50");
    assert.ok((await post(P.OFFICER, l, 10, 33.5, true)).ok);
  });

  it("two sessions racing: the one that waits for the lock loses", async () => {
    const l = await newLoan(), a = await T.connect(), b = await T.connect();
    try {
      await a.query("begin"); await b.query("begin");
      await a.query("select * from apply_penalty($1, 330, $2, 0)", [l, WHY]);               // holds the loan's lock until it commits
      const second = b.query("select * from apply_penalty($1, 330, $2, 0)", [l, WHY]).then((r) => ({ ok: true, r }), (e) => ({ ok: false, err: e.message }));
      for (let i = 0; i < 100; i++) {                                                          // wait until b is really waiting on the lock
        if ((await db.query("select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = $1", [T.name])).rowCount) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await a.query("commit");
      const res = await second; await b.query("rollback");
      assert.ok(!res.ok && /changed after you opened this window \(₱330\.00 is posted now\)/.test(res.err), res.err);
      assert.equal(await entries(l), 1); assert.equal(Number((await state(l)).penalty_total), 330);
    } finally { await a.end(); await b.end(); }
  });

  it("ten sessions at once, all holding the same figure: exactly one posts", async () => {
    const l = await newLoan(), conns = await Promise.all(Array.from({ length: 10 }, () => T.connect()));
    try {
      const results = await Promise.all(conns.map(async (c) => {
        try { await c.query("select * from apply_penalty($1, 330, $2, 0)", [l, WHY]); return "posted"; }
        catch (e) { return /changed after you opened/.test(e.message) ? "refused" : `error: ${e.message}`; }
      }));
      assert.equal(results.filter((x) => x === "posted").length, 1, results.join(", "));
      assert.equal(results.filter((x) => x === "refused").length, 9, results.join(", "));
      assert.equal(await entries(l), 1); const s = await state(l); assert.deepStrictEqual([Number(s.penalty_total), Number(s.balance)], [330, 10230]);
    } finally { await Promise.all(conns.map((c) => c.end())); }
  });

  it("without a figure the old behaviour is kept (a request from an older page still works), and the other rules are unchanged", async () => {
    const l = await newLoan();
    assert.ok((await H.as(db, P.OFFICER, (q) => q("select * from apply_penalty($1, 100, $2)", [l, WHY]), true)).ok, "three arguments still resolve");
    assert.ok((await post(P.OFFICER, l, 100, null, true)).ok, "null skips the check");
    assert.equal(await entries(l), 2);
    for (const [who, amt, why, re] of [[P.BORROWER, 10, WHY, /Only the Coop Officer or the LGU Admin/], [P.OFFICER, 0, WHY, /between ₱1 and ₱100,000/], [P.OFFICER, 10, "no", /at least 5 characters/]]) {
      const r = await H.as(db, who, (q) => q("select * from apply_penalty($1, $2, $3, null)", [l, amt, why])); assert.ok(!r.ok && re.test(r.err), r.err);
    }
    await db.query("update repayments set paid = 9900 + 200, balance = 0, status = 'Closed' where id=$1", [l]);
    const closed = await post(P.OFFICER, l, 10, 200); assert.ok(!closed.ok && /paid in full/.test(closed.err), closed.err);
  });

  it("the rollback restores 014's three-argument function; 031 applies again", async () => {
    const T2 = await H.freshDb("031");
    try {
      const d = T2.db, P2 = await H.seedPeople(d), l = await H.seedLoan(d, { ref: "DP-2026-0001", status: "Overdue" });
      await d.query(DOWN);
      assert.equal(Number((await d.query("select count(*) n from pg_proc where proname = 'apply_penalty'")).rows[0].n), 1, "one apply_penalty is left");
      assert.equal((await d.query("select pronargs from pg_proc where proname = 'apply_penalty'")).rows[0].pronargs, 3);
      assert.ok((await H.as(d, P2.OFFICER, (q) => q("select * from apply_penalty($1, 330, $2)", [l, WHY]))).ok, "the old function works");
      await d.query(UP);
      assert.equal((await d.query("select pronargs from pg_proc where proname = 'apply_penalty'")).rows[0].pronargs, 4);
    } finally { await T2.drop(); }
  });
});
