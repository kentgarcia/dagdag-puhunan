"use strict";
// The whole migration series on a real Postgres (opt-in: set DP_TEST_DB_URL, see harness.js; skipped otherwise): every migration applies in
// order, and the recent ones (025 onward) roll back in reverse order and apply again. (Whether a rollback can be run twice is checked per migration, in
// its own test, for the ones written to allow it: 029, 030.)
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const H = require("./harness");
const MIG = path.join(__dirname, "..", "..", "migrations");
const read = (f) => fs.readFileSync(path.join(MIG, f), "utf8");
const FIRST_ROLLED_BACK = 25;

describe("the migration series", { skip: !H.enabled && H.skipReason }, () => {
  let T, db;
  const ups = fs.readdirSync(MIG).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
  const downs = (nn) => fs.readdirSync(path.join(MIG, "rollback")).filter((f) => f === `${nn}_down.sql`);
  before(async () => { T = await H.freshDb(); db = T.db; });
  after(async () => { if (T) await T.drop(); });

  it("001 to the latest applied in order (freshDb stopped at the first failure otherwise), each file once, none missing a number", () => {
    const nums = ups.map((f) => Number(f.slice(0, 3)));
    assert.deepStrictEqual(nums, nums.map((_, i) => i + 1), "numbered 001..N with no gap or repeat");
    assert.ok(ups.length >= 31);
  });

  it("025 onward each have a rollback file", () => {
    for (const f of ups.filter((x) => Number(x.slice(0, 3)) >= FIRST_ROLLED_BACK)) assert.equal(downs(f.slice(0, 3)).length, 1, `rollback/${f.slice(0, 3)}_down.sql`);
  });

  it("the recent migrations roll back in reverse order on a database with no recorded data", async () => {
    const recent = ups.filter((x) => Number(x.slice(0, 3)) >= FIRST_ROLLED_BACK).reverse();
    for (const f of recent) await db.query(read(`rollback/${f.slice(0, 3)}_down.sql`));
    assert.equal((await db.query("select to_regclass('hardship_requests') a, to_regclass('penalty_waivers') b, to_regclass('collection_actions') c")).rows[0].a, null);
    assert.equal((await db.query("select count(*) n from pg_proc where proname in ('waive_penalty','request_hardship','answer_hardship','log_collection_action')")).rows[0].n, "0");
    assert.equal((await db.query("select pronargs from pg_proc where proname = 'apply_penalty'")).rows[0].pronargs, 3, "014's function is back");
    assert.match((await db.query("select pg_get_constraintdef(oid) d from pg_constraint where conname='ledger_balances'")).rows[0].d.replace(/\s+/g, " "), /paid \+ balance\) = \(loaned \+ penalty_total\)/);
  });

  it("and they apply again, in order", async () => {
    for (const f of ups.filter((x) => Number(x.slice(0, 3)) >= FIRST_ROLLED_BACK)) await db.query(read(f));
    assert.equal((await db.query("select pronargs from pg_proc where proname = 'apply_penalty'")).rows[0].pronargs, 4);
    assert.notEqual((await db.query("select to_regclass('hardship_requests') t")).rows[0].t, null);
  });
});
