"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { describe, summarize, interpret, EVAL_ITEMS } = require("../src/lib/evaluation");
const timings = require("../src/lib/timings");

test("mean, sample SD and interpretation", () => {
  const d = describe([5, 4, 4, 3]);
  assert.equal(d.n, 4);
  assert.equal(d.mean, 4);
  assert.equal(d.sd, 0.82);               // sqrt(2/3)
  assert.equal(d.interpretation, "Agree (Very Good)");
  assert.deepEqual(describe([]), { n: 0, mean: null, sd: null, interpretation: null });
});

test("the equal-interval bands", () => {
  assert.equal(interpret(4.21), "Strongly Agree (Excellent)");
  assert.equal(interpret(4.2), "Agree (Very Good)");
  assert.equal(interpret(3.41), "Agree (Very Good)");
  assert.equal(interpret(3.4), "Neutral (Good)");
  assert.equal(interpret(1.81), "Disagree (Fair)");
  assert.equal(interpret(1.8), "Strongly Disagree (Poor)");
});

test("results pool items per characteristic, by role, and count respondents", () => {
  const rows = [
    { user_id: 1, role: "msme_borrower", item_code: "FS1", score: 5 }, { user_id: 1, role: "msme_borrower", item_code: "FS2", score: 4 },
    { user_id: 2, role: "coop_officer", item_code: "FS1", score: 3 }, { user_id: 2, role: "coop_officer", item_code: "SE1", score: 5 },
    { user_id: 3, role: "coop_officer", item_code: "XX9", score: 1 },        // unknown item: ignored
  ];
  const r = summarize(rows);
  assert.equal(r.respondents, 2);
  assert.deepEqual(r.respondentsByRole, { coop_officer: 1, msme_borrower: 1 });
  const fs = r.characteristics.find((c) => c.characteristic === "Functional suitability");
  assert.equal(fs.n, 3); assert.equal(fs.mean, 4);
  assert.equal(fs.byRole.msme_borrower.mean, 4.5);
  assert.equal(r.overall.n, 4); assert.equal(r.overall.mean, 4.25);
  assert.equal(r.items.length, EVAL_ITEMS.length);
});

test("item codes are unique and match what the database accepts", () => {
  const codes = EVAL_ITEMS.map((i) => i.code);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.every((c) => /^[A-Z]{2,4}[0-9]{1,2}$/.test(c)));
});

test("response times: percentiles per route and overall, nothing personal kept", () => {
  timings.reset();
  for (const ms of [100, 200, 300, 400, 5000]) timings.record({ method: "GET", route: "/api/loans", status: 200, ms });
  timings.record({ method: "POST", route: "/api/payments/:id", status: 201, ms: 900 });
  const s = timings.summary();
  assert.equal(s.sampleSize, 6);
  const loans = s.routes.find((r) => r.route === "GET /api/loans");
  assert.equal(loans.p50, 300); assert.equal(loans.p95, 5000); assert.equal(loans.within3s, 80);
  assert.equal(s.overall.count, 6);
  assert.deepEqual(Object.keys(s.routes[0]).sort(), ["count", "max", "p50", "p95", "route", "within1s", "within3s"]);
});
