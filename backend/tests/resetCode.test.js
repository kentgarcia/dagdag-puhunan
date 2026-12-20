"use strict";
/**
 * Password reset codes: six digits, so only a few tries at each, counted atomically.
 * Runs the real /api/auth/reset route against a small fake of the database.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const http = require("http");
const express = require("express");
const path = require("path");

process.env.CAPTCHA_DISABLED = "1";
process.env.SUPABASE_URL = "http://127.0.0.1:9"; process.env.SUPABASE_ANON_KEY = "x"; process.env.SUPABASE_SERVICE_KEY = "x";

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

// ── the fake database ────────────────────────────────────────────────────────
const state = { tokens: [], passwordsSet: [], audit: [], counterBroken: false };
const user = { id: 7, username: "maria", email: "maria@example.com", auth_uid: "uid-7", role: "lgu_admin", status: "Active" };
function table(name) {
  let rows = name === "users" ? [user] : name === "password_reset_tokens" ? state.tokens : [];
  const q = {
    select() { return q; }, or() { return q; },
    eq(c, v) { rows = rows.filter((r) => r[c] === v); return q; },
    is(c, v) { rows = rows.filter((r) => (r[c] ?? null) === v); return q; },
    maybeSingle: async () => ({ data: rows[0] || null, error: null }),
    delete() { const del = new Set(rows); const f = { eq: () => f, is: () => f, then: (ok) => { state.tokens = state.tokens.filter((t) => !del.has(t)); ok({ error: null }); } }; return f; },
    update(patch) { const f = { eq: () => f, then: (ok) => { rows.forEach((r) => Object.assign(r, patch)); ok({ error: null }); } }; return f; },
  };
  return q;
}
const fakeAdmin = () => ({
  from: table,
  auth: { admin: { updateUserById: async (uid, p) => { state.passwordsSet.push([uid, p.password]); return { error: null }; } } },
  rpc: async (fn, args) => {
    if (fn !== "reset_token_try") return { data: null, error: { message: "unknown" } };
    if (state.counterBroken) return { data: null, error: { message: "function reset_token_try does not exist" } };
    const t = state.tokens.find((x) => x.user_id === args.p_user_id && !x.used_at && new Date(x.expires_at) > new Date());
    if (!t) return { data: null, error: null };
    t.attempts = (t.attempts || 0) + 1; return { data: t.attempts, error: null };
  },
});

// Stub the modules the route reaches for, before it is loaded.
const stub = (rel, exports) => { const p = require.resolve(rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub("../src/lib/db", { admin: fakeAdmin, forUser: () => ({}), unwrap: (r) => r, actorStore: { run: (_, f) => f() } });
stub("../src/lib/settings", { borrowerBlocked: async () => false, get: async () => ({}), invalidate() {}, offMessage: "" });
stub("../src/lib/audit", { record: async (req, e) => { state.audit.push(e.action); }, failed: async (req, e) => { state.audit.push(e.action); } });
stub("../src/lib/mail", { send: async () => {}, templates: {} });
const limiterStore = require("../src/lib/limiterStore");
const noLimit = () => (req, res, next) => next();
limiterStore.limiter = noLimit;       // the limiters are tested in limiterStore.test.js
const authRouter = require("../src/routes/auth");

let server;
test.before(async () => {
  const app = express(); app.use(express.json()); app.use("/api/auth", authRouter);
  await new Promise((r) => { server = app.listen(0, r); });
});
test.after(() => server.close());
test.beforeEach(() => {
  state.passwordsSet = []; state.audit = []; state.counterBroken = false;
  state.tokens = [{ id: 1, user_id: 7, token_hash: sha("123456"), expires_at: new Date(Date.now() + 600000).toISOString(), used_at: null, attempts: 0 }];
});
const reset = (token) => new Promise((resolve) => {
  const body = JSON.stringify({ identifier: "maria", token, new_password: "Brand-New-Pass-1" });
  const req = http.request({ port: server.address().port, path: "/api/auth/reset", method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } },
    (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(b || "{}") })); });
  req.end(body);
});

test("the right code works on a first try", async () => {
  const r = await reset("123456");
  assert.equal(r.status, 200); assert.equal(state.passwordsSet.length, 1);
});

test("the right code still works after a few wrong ones, within the limit", async () => {
  for (let i = 0; i < 4; i++) assert.equal((await reset("000000")).status, 400);
  assert.equal((await reset("123456")).status, 200);
});

test("after five wrong tries the code is dead, even the right one", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await reset("000000")).status, 400);
  const dead = await reset("123456");
  assert.equal(dead.status, 400); assert.match(dead.body.error, /Too many wrong codes/);
  assert.equal(state.passwordsSet.length, 0);
  assert.equal(state.tokens.length, 0, "the code is removed, so a new one must be asked for");
  assert.ok(state.audit.some((a) => /locked/i.test(a)));
});

test("parallel guesses cannot all squeeze in under the limit", async () => {
  const wrongs = await Promise.all(Array.from({ length: 40 }, (_, i) => reset(String(100000 + i))));
  assert.ok(wrongs.every((r) => r.status === 400));
  assert.equal((await reset("123456")).status, 400);
  assert.equal(state.passwordsSet.length, 0);
});

test("if the counter cannot be reached, a reset still works (and warns)", async () => {
  state.counterBroken = true;
  const warn = console.warn; let w = 0; console.warn = () => { w++; };
  try { assert.equal((await reset("123456")).status, 200); } finally { console.warn = warn; }
  assert.equal(w, 1);
});
