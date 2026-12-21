"use strict";
// R9 · the co-maker / trusted contact routes. The real applications router is mounted with a stand-in database:
// the test sees what the route validates, which database function it calls with what, and how it answers.
// Who may write and at which stage is the database's job and is tested against Postgres (migration 028).
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
let hasDeps = true; try { require.resolve("express"); } catch { hasDeps = false; }
const routeTest = (name, fn) => test(name, { skip: !hasDeps && "backend packages not installed (npm install)" }, fn);

function mount() {
  const stub = (rel, exp) => { const id = require.resolve(path.join(__dirname, "..", "src", rel)); require.cache[id] = { id, filename: id, loaded: true, exports: exp }; };
  const S = { rpc: [], audits: [], role: "coop_officer", rpcResult: null, tables: {}, reads: [] };
  const db = {
    rpc: async (name, args) => { S.rpc.push({ name, args }); return S.rpcResult || { data: dbRow(name, args), error: null }; },
    from: (table) => {
      S.reads.push(table);
      const b = { select() { return b; }, order() { return b; }, eq() { return b; }, in() { return b; },
                  maybeSingle: async () => ({ data: (S.tables[table] || [])[0] || null, error: null }),
                  then(res, rej) { return Promise.resolve({ data: S.tables[table] || [], error: null }).then(res, rej); } };
      return b;
    },
  };
  function dbRow(name, a) {
    if (name === "remove_application_contact") return null;
    if (name === "record_contact_check") return { contact_id: 4, attempts: a.p_check.attempts, knows_borrower: a.p_check.knows_borrower, willing: a.p_check.willing,
      capacity_seen: a.p_check.capacity_seen, conflict: a.p_check.conflict, standing: a.p_check.standing, consent_confirmed: a.p_check.consent_confirmed,
      effect: a.p_check.effect, effect_note: a.p_check.effect_note, suggested_effect: a.p_check.suggested_effect, checked_by: "Officer", checked_at: "2026-12-21T01:00:00Z" };
    return { id: 4, application_ref: a.p_ref, role: a.p_role, full_name: a.p_data.full_name, relationship: a.p_data.relationship, phone: a.p_data.phone, barangay: a.p_data.barangay,
      address: a.p_data.address, occupation: a.p_data.occupation, monthly_income: a.p_data.monthly_income, consent_on: a.p_data.consent_on, consent_how: a.p_data.consent_how,
      consent_recorded_by: "Officer", created_at: "2026-12-21T01:00:00Z" };
  }
  stub("lib/db.js", { admin: () => db, unwrap: (r) => { if (r.error) throw r.error; return r.data; }, forUser: () => db, actorStore: { run: (_s, next) => next() } });
  stub("lib/audit.js", { record: async (_req, e) => { S.audits.push(e); }, refused: async (_req, e) => { S.audits.push({ ...e, outcome: "Refused" }); } });
  stub("lib/settings.js", { get: async () => ({}) });
  stub("lib/notify.js", { notify: async () => {}, PROGRAMME_STAFF: [] });
  stub("lib/mail.js", {});
  delete require.cache[require.resolve("../src/middleware/auth")];
  const realAuth = require("../src/middleware/auth");
  stub("middleware/auth.js", { ...realAuth, authenticate: (req, _res, next) => { req.user = { id: 3, full_name: "Officer", role: S.role }; req.db = db; next(); } });
  delete require.cache[require.resolve("../src/routes/applications")];
  const express = require("express");
  const app = express(); app.use(express.json()); app.use("/api/applications", require("../src/routes/applications"));
  app.use((err, _req, res, _next) => res.status(500).json({ error: String(err && err.message) }));
  return new Promise((resolve) => { const srv = app.listen(0, "127.0.0.1", () => resolve({ S, srv, url: `http://127.0.0.1:${srv.address().port}/api/applications` })); });
}
const call = (method, url, body) => fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

const person = (o = {}) => ({ role: "comaker", name: "Rosa Reyes", relationship: "Kapitbahay", phone: "0917 123 4567", barangay: "Calendola", address: "12 Mabini St.",
  occupation: "Teacher", monthlyIncome: "18,000", consent: true, consentHow: "signed_paper", consentOn: "2026-12-20", ...o });
const check = (o = {}) => ({ attempts: [{ on: "2026-12-19", how: "call", reached: true, note: "spoke" }], knowsBorrower: true, willing: true, capacitySeen: true,
  conflict: "none", standing: "", consentConfirmed: true, effect: "strengthens", suggested: "strengthens", effectNote: "", ...o });
const SAVED = { id: 4, application_ref: "DP-1", role: "comaker", full_name: "Rosa Reyes", relationship: "x", phone: "09171234567", consent_how: "signed_paper", consent_on: "2026-12-20" };

routeTest("R9 adding a person: validated with the shared rules, saved by the database function, audited without personal details", async () => {
  const { S, srv, url } = await mount();
  try {
    const r = await call("POST", `${url}/DP-1/contacts`, person());
    assert.equal(r.status, 201);
    assert.deepEqual(S.rpc.map((x) => x.name), ["save_application_contact"]);
    const a = S.rpc[0].args;
    assert.equal(a.p_ref, "DP-1"); assert.equal(a.p_role, "comaker");
    assert.equal(a.p_data.phone, "09171234567", "the phone is stored in one form");
    assert.equal(a.p_data.monthly_income, 18000);
    assert.equal(a.p_data.consent_given, true);
    assert.equal(r.body.data.name, "Rosa Reyes"); assert.equal(r.body.data.monthlyIncome, 18000);
    const entry = S.audits[0];
    assert.equal(entry.module, "Co-maker and trusted contact"); assert.equal(entry.record, "DP-1");
    assert.ok(!/Rosa|0917|Mabini/.test(JSON.stringify(entry)), "the audit entry carries no name, phone or address");
  } finally { srv.close(); }
});

routeTest("R9 a person without consent, or with a bad number, never reaches the database", async () => {
  const { S, srv, url } = await mount();
  try {
    for (const bad of [{ consent: false }, { consent: undefined }, { phone: "12345" }, { name: "Al" }, { role: "guarantor" }, { monthlyIncome: "lots" }, { consentOn: "2999-01-01" }, { role: "trusted_contact", monthlyIncome: "5000" }]) {
      const r = await call("POST", `${url}/DP-1/contacts`, person(bad));
      assert.equal(r.status, 422, JSON.stringify(bad));
      assert.ok(r.body.error);
    }
    assert.equal(S.rpc.length, 0);
  } finally { srv.close(); }
});

routeTest("R9 the database's refusals come back as 403, 404 and 409, and are audited as refused", async () => {
  const { S, srv, url } = await mount();
  try {
    for (const [code, status] of [["42501", 403], ["P0002", 404], ["23514", 409], ["23505", 409]]) {
      S.rpcResult = { data: null, error: { code, message: "refused: " + code } };
      const r = await call("POST", `${url}/DP-1/contacts`, person());
      assert.equal(r.status, status, code);
      assert.equal(r.body.error, "refused: " + code);
    }
    assert.ok(S.audits.length === 4 && S.audits.every((e) => e.outcome === "Refused"));
  } finally { srv.close(); }
});

routeTest("R9 a borrower may add a person to their file; a role without the capability may not", async () => {
  const { S, srv, url } = await mount();
  try {
    S.role = "msme_borrower";
    assert.equal((await call("POST", `${url}/DP-1/contacts`, person({ role: "trusted_contact", monthlyIncome: "", consentHow: "declared_by_borrower" }))).status, 201);
    S.rpc.length = 0;
    for (const role of ["lgu_admin", "city_councilor"]) {
      S.role = role;
      const r = await call("POST", `${url}/DP-1/contacts`, person());
      assert.equal(r.status, 403, role);
    }
    assert.equal(S.rpc.length, 0);
    S.role = "msme_borrower";
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check())).status, 403, "a borrower never checks");
  } finally { srv.close(); }
});

routeTest("R9 removing: only the two kinds, answered by the database function", async () => {
  const { S, srv, url } = await mount();
  try {
    assert.equal((await call("DELETE", `${url}/DP-1/contacts/guarantor`)).status, 422);
    assert.equal(S.rpc.length, 0);
    const ok = await call("DELETE", `${url}/DP-1/contacts/trusted_contact`);
    assert.equal(ok.status, 200);
    assert.deepEqual(S.rpc[0], { name: "remove_application_contact", args: { p_ref: "DP-1", p_role: "trusted_contact" } });
    S.rpcResult = { data: null, error: { code: "P0002", message: "There is no such reference on this application." } };
    assert.equal((await call("DELETE", `${url}/DP-1/contacts/comaker`)).status, 404);
  } finally { srv.close(); }
});

routeTest("R9 the officer's check: shared rules first, then the database function", async () => {
  const { S, srv, url } = await mount();
  try {
    S.tables.application_contacts = [SAVED];
    const r = await call("PUT", `${url}/DP-1/contacts/comaker/check`, check());
    assert.equal(r.status, 200);
    const a = S.rpc[0].args;
    assert.equal(S.rpc[0].name, "record_contact_check"); assert.equal(a.p_role, "comaker");
    assert.equal(a.p_check.effect, "strengthens"); assert.equal(a.p_check.suggested_effect, "strengthens");
    assert.equal(a.p_check.attempts.length, 1); assert.equal(a.p_check.knows_borrower, true); assert.equal(a.p_check.capacity_seen, true);
    assert.equal(r.body.data.effect, "strengthens"); assert.equal(r.body.data.contactId, 4);
    S.rpc.length = 0;

    const four = Array.from({ length: 4 }, () => ({ on: "2026-12-19", how: "call", reached: false, note: "" }));
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check({ attempts: four }))).status, 422, "a fourth try");
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check({ attempts: [{ on: "2999-01-01", how: "call", reached: true }] }))).status, 422, "a try dated in the future");
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check({ effect: "weakens", suggested: "strengthens" }))).status, 422, "a different rating needs a note");
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check({ attempts: [], effect: "neutral", suggested: "neutral" }))).status, 422, "a rating before the checks are done");
    assert.equal(S.rpc.length, 0, "none of those reached the database");
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check({ effect: "weakens", suggested: "strengthens", effectNote: "Income paper is for last year" }))).status, 200);
    assert.equal((await call("PUT", `${url}/DP-1/contacts/comaker/check`, check({ effect: null, suggested: null, attempts: [] }))).status, 200, "progress can be saved before a rating");
  } finally { srv.close(); }
});

routeTest("R9 a check on a person who is not on the application is a 404", async () => {
  const { S, srv, url } = await mount();
  try {
    S.tables.application_contacts = [];
    const r = await call("PUT", `${url}/DP-1/contacts/trusted_contact/check`, check());
    assert.equal(r.status, 404); assert.equal(S.rpc.length, 0);
    assert.equal((await call("PUT", `${url}/DP-1/contacts/guarantor/check`, check())).status, 422);
  } finally { srv.close(); }
});

routeTest("R9 the list: a borrower never asks for the officer's checks, and /contacts is not read as an application ref", async () => {
  const { S, srv, url } = await mount();
  try {
    S.tables.application_contacts = [SAVED];
    S.tables.contact_checks = [{ contact_id: 4, attempts: [], effect: "weakens", effect_note: "x" }];
    const staff = await call("GET", `${url}/contacts`);
    assert.equal(staff.status, 200);
    assert.equal(staff.body.data.contacts.length, 1); assert.equal(staff.body.data.checks.length, 1);
    assert.equal(staff.body.data.contacts[0].ref, "DP-1"); assert.equal(staff.body.data.checks[0].effect, "weakens");
    assert.ok(S.reads.includes("contact_checks"));
    assert.ok(!S.reads.includes("loan_applications"), "not handled as GET /:ref");
    S.reads.length = 0; S.role = "msme_borrower";
    const own = await call("GET", `${url}/contacts`);
    assert.equal(own.body.data.contacts.length, 1); assert.deepEqual(own.body.data.checks, []);
    assert.ok(!S.reads.includes("contact_checks"));
  } finally { srv.close(); }
});
