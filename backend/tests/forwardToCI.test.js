"use strict";
/**
 * Forwarding an application to Credit Investigation. The database allows
 * Pending -> Under Verification -> Under CI and nothing shorter, so the API makes the first
 * hop itself (docs/SPEC.md WF-01, T2.1). Runs the real PATCH /:ref/status route against a fake
 * database that applies the same transition table as the trigger in migration 001.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");

process.env.SUPABASE_URL = "http://127.0.0.1:9"; process.env.SUPABASE_ANON_KEY = "x"; process.env.SUPABASE_SERVICE_KEY = "x";

const ALLOWED = {
  "Pending": ["Under Verification", "Rejected"], "Under Verification": ["Under CI", "Rejected"],
  "Under CI": ["Approved", "Rejected"], "Approved": ["Released", "Rejected"],
};
const st = { app: null, updates: [], audit: [], incompleteAtCI: false };
function fakeDb() {
  return { from(table) {
    assert.equal(table, "loan_applications");
    let patch = null;
    const q = {
      select() { return q; }, eq() { return q; },
      update(p) { patch = p; return q; },
      single: async () => {
        if (!patch) return { data: { ...st.app }, error: null };
        const to = patch.status;
        // migration 006: a Pending file must hold its forms, consent and terms before Under Verification
        if (to === "Under Verification" && st.missingForms) return { data: null, error: { message: "Requirements incomplete for Under Verification: data privacy consent; loan terms acknowledged" } };
        if (!(ALLOWED[st.app.status] || []).includes(to)) return { data: null, error: { message: `Invalid status transition: ${st.app.status} -> ${to}` } };
        // the decision rule of migration 012: a file that is not complete cannot start CI
        if (to === "Under CI" && st.incompleteAtCI) return { data: null, error: { message: "Complete the credit investigation requirements first." } };
        st.updates.push([st.app.status, to]); st.app = { ...st.app, status: to };
        return { data: { ...st.app }, error: null };
      },
    };
    return q;
  } };
}
const stub = (rel, exports) => { const p = require.resolve(rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub("../src/lib/db", { admin: () => ({}), unwrap: (r) => { if (r.error) throw new Error(r.error.message); return r.data; }, forUser: () => ({}), actorStore: { run: (_, f) => f() } });
stub("../src/middleware/auth", {
  authenticate: (req, res, next) => { req.user = { id: 3, role: "coop_officer", full_name: "Jose Reyes" }; req.db = fakeDb(); next(); },
  require: () => (req, res, next) => next(), can: () => true, ownRecordOnly: () => (q, r, n) => n(), CAPABILITIES: {},
});
stub("../src/lib/audit", { record: async (req, e) => { st.audit.push(e.action); }, refused: async (req, e) => { st.audit.push("REFUSED " + e.action); }, failed: async () => {} });
stub("../src/lib/mail", { send: async () => {}, templates: {} });
stub("../src/lib/notify", { notify: async () => {}, PROGRAMME_STAFF: [] });
const router = require("../src/routes/applications");

let server;
test.before(async () => { const app = express(); app.use(express.json()); app.use("/api/applications", router); await new Promise((r) => { server = app.listen(0, r); }); });
test.after(() => server.close());
test.beforeEach(() => { st.app = { ref: "DP-1", status: "Pending", full_name: "Ana" }; st.updates = []; st.audit = []; st.incompleteAtCI = false; st.missingForms = false; });
const patch = (status) => new Promise((resolve) => {
  const body = JSON.stringify({ status });
  const req = http.request({ port: server.address().port, path: "/api/applications/DP-1/status", method: "PATCH", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } },
    (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(b || "{}") })); });
  req.end(body);
});

test("a Pending application goes to Under CI in two logged steps", async () => {
  const r = await patch("Under CI");
  assert.equal(r.status, 200);
  assert.deepEqual(st.updates, [["Pending", "Under Verification"], ["Under Verification", "Under CI"]]);
  assert.equal(r.body.data.status, "Under CI");
  assert.deepEqual(st.audit.filter((a) => /Changed status/.test(a)), ["Changed status to Under Verification", "Changed status to Under CI"]);
});

test("an application already Under Verification takes just the one step", async () => {
  st.app.status = "Under Verification";
  const r = await patch("Under CI");
  assert.equal(r.status, 200); assert.deepEqual(st.updates, [["Under Verification", "Under CI"]]);
});

test("if the file is not complete, it stays Under Verification and the reason is passed on", async () => {
  st.incompleteAtCI = true;
  const r = await patch("Under CI");
  assert.equal(r.status, 409); assert.match(r.body.error, /credit investigation/i);
  assert.equal(st.app.status, "Under Verification");
  assert.ok(st.audit.some((a) => /Invalid transition Under Verification to Under CI/.test(a)));
});

test("a Pending file missing its forms is told what is missing, not just 'cannot go'", async () => {
  st.missingForms = true;
  const r = await patch("Under CI");
  assert.equal(r.status, 409); assert.match(r.body.error, /Requirements incomplete.*consent/);
  assert.equal(st.app.status, "Pending"); assert.deepEqual(st.updates, []);
});

test("Under Verification can be set directly, and the first hop is not repeated", async () => {
  const r = await patch("Under Verification");
  assert.equal(r.status, 200); assert.deepEqual(st.updates, [["Pending", "Under Verification"]]);
});

test("other shortcuts are still refused by the database rule", async () => {
  const r = await patch("Approved");
  assert.equal(r.status, 409); assert.deepEqual(st.updates, []);
});
