"use strict";
/**
 * Response times for the ISO/IEC 25010 evaluation (performance efficiency,
 * time behaviour). Kept in memory, last MAX requests only: measuring must not
 * add a database write to every request, and the figures are wanted for an
 * evaluation session, not forever. Restarting the API starts a new sample.
 *
 * Records the method, the route PATTERN (e.g. /api/loans/:id/cashflow, never
 * the ids or query values), the status and the milliseconds. No user, token or
 * body is kept.
 */

const MAX = 5000;
const samples = [];
let since = new Date().toISOString();

function middleware(req, res, next) {
  if (!req.path.startsWith("/api/")) return next();
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : `${req.baseUrl || ""}(unmatched)`;
    samples.push({ method: req.method, route, status: res.statusCode, ms: Math.round(ms * 10) / 10 });
    if (samples.length > MAX) samples.splice(0, samples.length - MAX);
  });
  next();
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : null);

/** p50, p95 and max per route, and overall, with the share answered within 1 s and 3 s. */
function summary() {
  const groups = {};
  for (const s of samples) (groups[`${s.method} ${s.route}`] = groups[`${s.method} ${s.route}`] || []).push(s.ms);
  const stat = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    return { count: sorted.length, p50: pct(sorted, 50), p95: pct(sorted, 95), max: sorted.length ? sorted[sorted.length - 1] : null,
             within1s: sorted.length ? Math.round((sorted.filter((v) => v <= 1000).length / sorted.length) * 1000) / 10 : null,
             within3s: sorted.length ? Math.round((sorted.filter((v) => v <= 3000).length / sorted.length) * 1000) / 10 : null };
  };
  return {
    since, sampleSize: samples.length, maxKept: MAX,
    overall: stat(samples.map((s) => s.ms)),
    routes: Object.entries(groups).map(([key, list]) => ({ route: key, ...stat(list) })).sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0)),
  };
}

function reset() { samples.length = 0; since = new Date().toISOString(); }
function record(sample) { samples.push(sample); }   // tests only

module.exports = { middleware, summary, reset, record };
