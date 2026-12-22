"use strict";
// Not a test file. Mounts the real loans router on a local port with a stand-in database, so route tests can
// see what the route reads, asks the database function to do, and answers. The real capability table and
// refusal handling are used; only sign-in, the database and the notification writer are replaced.
const path = require("path");
let hasDeps = true; try { require.resolve("express"); } catch { hasDeps = false; }

function mountLoans() {
  const stub = (rel, exp) => { const id = require.resolve(path.join(__dirname, "..", "src", rel)); require.cache[id] = { id, filename: id, loaded: true, exports: exp }; };
  // S.tables: rows returned for a table whatever the filters; S.rpcResult: what the database function answers
  const S = { rpcCalls: [], rpcResult: null, selects: [], audits: [], role: "coop_officer", tables: {}, queried: [] };
  const db = {
    rpc: async (name, args) => { S.rpcCalls.push({ name, args }); return S.rpcResult || { data: { id: 7, ref: "DP-X", ...args }, error: null }; },
    from: (table) => {
      S.queried.push(table);
      const b = { select(q) { S.selects.push(q); return b; }, order() { return b; }, neq() { return b; }, gt() { return b; }, in() { return b; }, eq() { return b; },
                  update(v) { (S.updates = S.updates || []).push({ table, values: v }); return b; },
                  maybeSingle: async () => ({ data: (S.tables[table] || [])[0] || null, error: null }),
                  then(res, rej) { return Promise.resolve({ data: S.tables[table] || [], error: null }).then(res, rej); } };
      return b;
    },
  };
  stub("lib/db.js", { admin: () => db, unwrap: (r) => { if (r.error) throw r.error; return r.data; }, forUser: () => db, actorStore: { run: (_s, next) => next() } });
  stub("lib/audit.js", { record: async (_req, e) => { S.audits.push(e); }, refused: async (_req, e) => { S.audits.push({ ...e, outcome: "Refused" }); } });
  stub("lib/settings.js", { get: async () => ({}) });
  delete require.cache[require.resolve("../src/middleware/auth")];
  const realAuth = require("../src/middleware/auth");
  stub("middleware/auth.js", { ...realAuth, authenticate: (req, _res, next) => { req.user = { id: 3, full_name: "Officer", role: S.role }; req.db = db; next(); } });
  stub("lib/notify.js", { notify: async (_req, n) => { (S.notices = S.notices || []).push(n); }, PROGRAMME_STAFF: ["coop_officer", "lgu_admin", "city_councilor"] });
  delete require.cache[require.resolve("../src/routes/loans")];
  const express = require("express");
  const app = express(); app.use(express.json()); app.use("/api/loans", require("../src/routes/loans"));
  app.use((err, _req, res, _next) => res.status(500).json({ error: String(err && err.message) }));
  return new Promise((resolve) => { const srv = app.listen(0, "127.0.0.1", () => resolve({ S, srv, url: `http://127.0.0.1:${srv.address().port}/api/loans` })); });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) }).then(async (r) => ({ status: r.status, body: await r.json() }));

module.exports = { hasDeps, mountLoans, post };
