"use strict";
/**
 * Rate-limit counters kept in the database, so every server instance shares them
 * (docs/SPEC.md SEC-05). express-rate-limit's own store lives in one process's memory;
 * on Vercel each instance has its own, and each restarts often, so a guesser was
 * barely slowed down.
 *
 *   const { limiter } = require("../lib/limiterStore");
 *   const signIn = limiter("signin", { windowMs, max, keyGenerator, ... });
 *
 * `limiter` is express-rate-limit with this store plugged in. The key is hashed before it
 * is stored, so no email address or IP address sits in the table in the clear.
 *
 * If the database cannot be reached (or migration 023 has not been applied), the counter
 * falls back to this process's memory and a warning is logged once a minute. That keeps
 * sign-in working through a database blip, and no worse than before this change.
 * `npm run check:deploy` reports an unapplied migration.
 */
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");

let adminFn = null;
// Loaded on first use, so requiring this file never needs the database settings.
const admin = () => (adminFn ||= require("./db").admin)();

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

let lastWarn = 0;
const warn = (err) => {
  const now = Date.now();
  if (now - lastWarn < 60_000) return;
  lastWarn = now;
  console.warn(`[rate-limit] shared counters unavailable, using this server's memory instead: ${err?.message || err}`);
};

class SharedStore {
  /** @param {string} bucket  names the limiter, so two limiters never share a counter */
  constructor(bucket, client) {
    this.bucket = bucket;
    this.client = client || null;          // a database client; tests pass a fake
    this.local = new Map();                // key -> { hits, resetAt }, the fallback
  }
  init(options) { this.windowMs = options.windowMs; }
  db() { return this.client || admin(); }
  k(key) { return sha(`${this.bucket}:${key}`); }

  localHit(key) {
    const now = Date.now();
    let e = this.local.get(key);
    if (!e || e.resetAt <= now) e = { hits: 0, resetAt: now + this.windowMs };
    e.hits++; this.local.set(key, e);
    if (this.local.size > 5000) for (const [k, v] of this.local) if (v.resetAt <= now) this.local.delete(k);
    return { totalHits: e.hits, resetTime: new Date(e.resetAt) };
  }

  async increment(key) {
    const hk = this.k(key);
    try {
      const { data, error } = await this.db().rpc("rate_limit_hit", { p_key: hk, p_window_ms: this.windowMs });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error("no row returned");
      return { totalHits: Number(row.total_hits), resetTime: new Date(row.window_ends) };
    } catch (err) { warn(err); return this.localHit(hk); }
  }
  async decrement(key) {
    const hk = this.k(key);
    const e = this.local.get(hk); if (e && e.hits > 0) e.hits--;
    try { const { error } = await this.db().rpc("rate_limit_miss", { p_key: hk }); if (error) throw error; }
    catch (err) { warn(err); }
  }
  async resetKey(key) {
    const hk = this.k(key);
    this.local.delete(hk);
    try { const { error } = await this.db().rpc("rate_limit_clear", { p_key: hk }); if (error) throw error; }
    catch (err) { warn(err); }
  }
}

/** express-rate-limit with the shared store. `bucket` must be unique per limiter. */
const limiter = (bucket, options, client) =>
  rateLimit({ standardHeaders: true, legacyHeaders: false, ...options, store: new SharedStore(bucket, client) });

module.exports = { limiter, SharedStore };
