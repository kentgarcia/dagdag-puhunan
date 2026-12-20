"use strict";
/** Rate-limit counters shared through the database, with a memory fallback. */
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");
const { limiter, SharedStore } = require("../src/lib/limiterStore");

// Behaves like the SQL functions in migration 023 (checked against a real Postgres separately).
function fakeDb() {
  const rows = new Map(); const calls = [];
  return {
    rows, calls,
    async rpc(name, args) {
      calls.push([name, args]);
      const now = Date.now();
      if (name === "rate_limit_hit") {
        let r = rows.get(args.p_key);
        if (!r || r.reset <= now) r = { hits: 0, reset: now + args.p_window_ms };
        r.hits++; rows.set(args.p_key, r);
        return { data: [{ total_hits: r.hits, window_ends: new Date(r.reset).toISOString() }], error: null };
      }
      if (name === "rate_limit_miss") { const r = rows.get(args.p_key); if (r) r.hits = Math.max(0, r.hits - 1); return { data: null, error: null }; }
      if (name === "rate_limit_clear") { rows.delete(args.p_key); return { data: null, error: null }; }
      return { data: null, error: { message: "unknown function" } };
    },
  };
}
const brokenDb = { async rpc() { return { data: null, error: { message: "function rate_limit_hit does not exist" } }; } };

const serve = (app) => new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
const get = (server, path, headers = {}) => new Promise((resolve, reject) => {
  http.get({ port: server.address().port, path, headers }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, body: b })); }).on("error", reject);
});
const appWith = (mw) => { const a = express(); a.get("/x", mw, (req, res) => res.json({ ok: true })); return a; };

test("counts across separate limiter instances (as if two servers) that share one database", async () => {
  const db = fakeDb();
  const mk = () => limiter("t1", { windowMs: 60_000, max: 3 }, db);
  const a = await serve(appWith(mk())), b = await serve(appWith(mk()));
  try {
    const seen = [];
    for (const s of [a, b, a, b, a]) seen.push((await get(s, "/x")).status);
    assert.deepEqual(seen, [200, 200, 200, 429, 429]);
  } finally { a.close(); b.close(); }
});

test("the stored key is a hash: no address or account name is kept in the clear", async () => {
  const db = fakeDb();
  const s = await serve(appWith(limiter("signin", { windowMs: 60_000, max: 5, keyGenerator: () => "1.2.3.4:maria@example.com" }, db)));
  try { await get(s, "/x"); } finally { s.close(); }
  const [key] = [...db.rows.keys()];
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify([...db.rows.keys()]).includes("maria"));
});

test("two limiters with different bucket names never share a counter", async () => {
  const db = fakeDb();
  const s = await serve((() => { const a = express();
    a.get("/one", limiter("one", { windowMs: 60_000, max: 1, keyGenerator: () => "k" }, db), (q, r) => r.json({}));
    a.get("/two", limiter("two", { windowMs: 60_000, max: 1, keyGenerator: () => "k" }, db), (q, r) => r.json({}));
    return a; })());
  try {
    assert.equal((await get(s, "/one")).status, 200);
    assert.equal((await get(s, "/two")).status, 200);
    assert.equal((await get(s, "/one")).status, 429);
  } finally { s.close(); }
});

test("a successful request is taken back when skipSuccessfulRequests is on", async () => {
  const db = fakeDb();
  const s = await serve(appWith(limiter("t3", { windowMs: 60_000, max: 2, skipSuccessfulRequests: true }, db)));
  try {
    for (let i = 0; i < 6; i++) assert.equal((await get(s, "/x")).status, 200);
    assert.ok(db.calls.some(([n]) => n === "rate_limit_miss"));
  } finally { s.close(); }
});

test("if the database cannot be used, the limit still holds in this server's memory", async () => {
  const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  const s = await serve(appWith(limiter("t4", { windowMs: 60_000, max: 2 }, brokenDb)));
  try {
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push((await get(s, "/x")).status);
    assert.deepEqual(seen, [200, 200, 429, 429]);
    assert.equal(warned, 1, "warns once, not on every request");
  } finally { s.close(); console.warn = warn; }
});

test("the window ends: the counter starts again", async () => {
  const store = new SharedStore("w", fakeDb()); store.init({ windowMs: 40 });
  assert.equal((await store.increment("k")).totalHits, 1);
  assert.equal((await store.increment("k")).totalHits, 2);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await store.increment("k")).totalHits, 1);
});

test("resetKey forgets the counter", async () => {
  const store = new SharedStore("r", fakeDb()); store.init({ windowMs: 60_000 });
  await store.increment("k"); await store.increment("k");
  await store.resetKey("k");
  assert.equal((await store.increment("k")).totalHits, 1);
});
