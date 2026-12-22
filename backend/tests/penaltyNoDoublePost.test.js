"use strict";
// R8-A4 · a penalty is not posted twice. The guarantee is the database's (migration 031, tested against Postgres with real concurrent
// sessions in tests/db/noDoublePost.db.test.js). Here: the route passes the figure the officer saw, the page sends it, and a refusal reloads.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { hasDeps, mountLoans, post } = require("./loansHarness");
const routeTest = (name, fn) => test(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);
const JSX = fs.readFileSync(path.join(__dirname, "..", "..", "src/dagdagpuhunan-system.jsx"), "utf8");
const SQL = fs.readFileSync(path.join(__dirname, "..", "migrations", "031_penalty_no_double_post.sql"), "utf8");
const DOWN = fs.readFileSync(path.join(__dirname, "..", "migrations", "rollback", "031_down.sql"), "utf8");
const WHY = "Missed instalments, per the programme rule";

routeTest("POST /api/loans/:id/penalty passes the posted total the officer saw to apply_penalty(), as a number, and null when it is not given", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "coop_officer"; S.rpcResult = { data: { id: 7, ref: "DP-9", balance: 10230 }, error: null };
    let r = await post(`${url}/7/penalty`, { amount: "330", reason: WHY, seenTotal: "0" });
    assert.equal(r.status, 201);
    assert.deepStrictEqual(S.rpcCalls.at(-1), { name: "apply_penalty", args: { p_repayment: 7, p_amount: 330, p_reason: WHY, p_seen_total: 0 } }, "zero is a figure, not 'none'");
    r = await post(`${url}/7/penalty`, { amount: 33, reason: WHY, seenTotal: 330.5 });
    assert.equal(S.rpcCalls.at(-1).args.p_seen_total, 330.5);
    r = await post(`${url}/7/penalty`, { amount: 33, reason: WHY });
    assert.equal(r.status, 201); assert.strictEqual(S.rpcCalls.at(-1).args.p_seen_total, null, "an older page that sends no figure still posts (the database skips the check)");
    r = await post(`${url}/7/penalty`, { amount: 33, reason: WHY, seenTotal: null });
    assert.strictEqual(S.rpcCalls.at(-1).args.p_seen_total, null);
  } finally { srv.close(); }
});

routeTest("a figure that is not a number never reaches the database; the database's refusal (someone posted first) comes back as 409 and is logged", async () => {
  const { S, srv, url } = await mountLoans();
  try {
    S.role = "lgu_admin";
    for (const seenTotal of ["abc", "", "  ", -1, 1e9, {}, [], [5], true]) { const r = await post(`${url}/7/penalty`, { amount: 33, reason: WHY, seenTotal }); assert.equal(r.status, 422, JSON.stringify(seenTotal)); }
    assert.equal(S.rpcCalls.length, 0);
    S.rpcResult = { data: null, error: { code: "23514", message: "The penalty on this loan changed after you opened this window (₱330.00 is posted now). Close the window and open it again to see the current figure." } };
    const r = await post(`${url}/7/penalty`, { amount: 330, reason: WHY, seenTotal: 0 });
    assert.equal(r.status, 409); assert.match(r.body.error, /changed after you opened this window/);
    assert.equal(S.audits.at(-1).outcome, "Refused"); assert.equal(S.audits.at(-1).action, "Penalty refused");
  } finally { srv.close(); }
});

test("the page sends the posted total it worked from, and a refusal reloads so reopening shows the current figure", () => {
  const i = JSX.indexOf("const applyPenalty = "), fn = JSX.slice(i, JSX.indexOf("const waivePenalty = ", i));
  assert.match(fn, /\{ amount, reason: why, seenTotal: Number\(r\.penaltyTotal\) \|\| 0 \}/);
  assert.match(fn, /if \(res\.status === 409\) scheduleReload\(\); throw new Error\(res\.error\)/);
});

test("migration 031 replaces the function without changing data, and its rollback is 014's function again", () => {
  assert.match(SQL, /drop function if exists apply_penalty\(bigint, numeric, text\);/, "the old signature goes, so a three-argument call is not ambiguous");
  assert.match(SQL, /p_seen_total numeric default null/);
  assert.match(SQL, /select \* into r from repayments where id = p_repayment for update;[\s\S]*?p_seen_total is not null and round\(p_seen_total, 2\) <> r\.penalty_total/, "checked after the loan is locked");
  assert.ok(!/\b(insert into|update|delete from|alter table|create table)\b(?![\s\S]*\$\$;)/i.test(SQL.replace(/create or replace function[\s\S]*?\$\$;/, "").replace(/--.*$/gm, "")), "outside the function it changes no data and no table");
  const old = fs.readFileSync(path.join(__dirname, "..", "migrations", "014_penalties.sql"), "utf8");
  const body = (t) => t.slice(t.indexOf("create or replace function apply_penalty"), t.indexOf("grant execute on function apply_penalty")).trim();
  assert.equal(body(DOWN), body(old), "the rollback restores 014's function exactly");
});
