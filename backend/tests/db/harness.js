"use strict";
// Not a test file. An opt-in way to run the real migrations on a real Postgres, for the tests that need one (they are skipped
// unless DP_TEST_DB_URL is set, so `npm test` needs no database).
//
//   podman run -d --name dp-pg -p 127.0.0.1:54329:5432 -e POSTGRES_PASSWORD=x -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine
//   DP_TEST_DB_URL=postgres://postgres@127.0.0.1:54329/postgres npm test
//
// DP_TEST_DB_URL must be a server you may create databases on. Each test file makes its own throwaway database, applies the
// stand-ins for what Supabase provides (stub.sql: the three roles, auth.uid(), the storage tables) and migrations 001 onward,
// and drops the database at the end. Nothing in the server you name is touched except that.
const fs = require("fs");
const path = require("path");

const URL_ = process.env.DP_TEST_DB_URL || "";
let pg = null; try { pg = require("pg"); } catch { /* backend packages not installed */ }
const enabled = !!(URL_ && pg);
const skipReason = !pg ? "backend packages not installed (npm install)" : "set DP_TEST_DB_URL to a Postgres server to run the database tests (see tests/db/harness.js)";

const MIGRATIONS = path.join(__dirname, "..", "..", "migrations");
const withDb = (name) => { const u = new URL(URL_); u.pathname = `/${name}`; return u.toString(); };

/** Makes a database, applies the stand-ins and the migrations up to and including `upTo` (a prefix like "029"), returns { db, drop }. */
async function freshDb(upTo = "999") {
  const name = `dp_test_${process.pid}_${Date.now().toString(36)}`;
  const admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  await admin.query(`create database ${name}`);
  const db = new pg.Client({ connectionString: withDb(name) }); await db.connect();
  await db.query(fs.readFileSync(path.join(__dirname, "stub.sql"), "utf8"));
  for (const f of fs.readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort().filter((x) => x.slice(0, 3) <= upTo)) {
    try { await db.query(fs.readFileSync(path.join(MIGRATIONS, f), "utf8")); }
    catch (e) { await db.end(); await admin.query(`drop database if exists ${name} with (force)`); await admin.end(); throw new Error(`${f}: ${e.message}`); }
  }
  const drop = async () => { await db.end(); await admin.query(`drop database if exists ${name} with (force)`); await admin.end(); };
  /** Another connection to the same throwaway database (for tests that need two sessions at once). */
  const connect = async () => { const c = new pg.Client({ connectionString: withDb(name) }); await c.connect(); return c; };
  return { db, drop, connect, name };
}

/** Runs fn(q) in a transaction as a signed-in account { uid } (a client session) or as the API's service key acting for { actor: userId }; rolls back unless keep. */
async function as(db, who, fn, keep = false) {
  await db.query("begin");
  try {
    if (who.uid) { await db.query("set local role authenticated"); await db.query("select set_config('request.jwt.claim.sub', $1, true)", [who.uid]); }
    else if (who.actor) await db.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-dp-actor": String(who.actor) })]);
    const out = await fn((s, p) => db.query(s, p));
    await db.query(keep ? "commit" : "rollback"); return { ok: true, out };
  } catch (e) { await db.query("rollback"); return { ok: false, err: e.message, code: e.code }; }
}

/** Three signed-in people (LGU Admin, Coop Officer, borrower) and their ids. */
async function seedPeople(db) {
  const ids = {};
  for (const [key, name, role, uid] of [["admin", "Maria Santos", "lgu_admin", "00000000-0000-0000-0000-0000000000a1"], ["officer", "Jose Reyes", "coop_officer", "00000000-0000-0000-0000-0000000000b2"], ["borrower", "Imelda Vergara", "msme_borrower", "00000000-0000-0000-0000-0000000000c3"]]) {
    const login = name.toLowerCase().replace(/\W/g, "");
    ids[key] = (await db.query("insert into users (full_name, username, email, role, password_hash, password_salt, auth_uid) values ($1, $2, $3, $4, 'x', 'x', $5) returning id", [name, login, `${login}@example.com`, role, uid])).rows[0].id;
  }
  return { ...ids, ADMIN: { uid: "00000000-0000-0000-0000-0000000000a1" }, OFFICER: { uid: "00000000-0000-0000-0000-0000000000b2" }, BORROWER: { uid: "00000000-0000-0000-0000-0000000000c3" } };
}
let n = 100;
/** A loan of its own (each needs its own borrower and application): returns the repayment id. */
async function seedLoan(db, { ref, loaned = 9900, status = "Active", borrowerUserId = null } = {}) {
  n++;
  const owner = borrowerUserId || (await db.query("insert into users (full_name, username, email, role, password_hash, password_salt, auth_uid) values ($1, $2, $3, 'msme_borrower', 'x', 'x', gen_random_uuid()) returning id", [`Borrower ${n}`, `borrower.${n}`, `borrower.${n}@example.com`])).rows[0].id;
  const app = (await db.query("insert into loan_applications (full_name, business, barangay, amount, term_months, borrower_user_id) values ($1, 'Sari-sari', 'Narra', $2, 6, $3) returning id", [`Borrower ${n}`, loaned, owner])).rows[0].id;
  return (await db.query("insert into repayments (application_id, ref, loaned, balance, status) values ($1, $2, $3, $3, $4) returning id", [app, ref, loaned, status])).rows[0].id;
}

/** One more borrower account with a known sign-in id: returns { id, uid, who } (who is what `as` takes). */
async function seedBorrower(db, k) {
  const uid = `00000000-0000-0000-0000-00000000d${String(k).padStart(3, "0")}`;
  const id = (await db.query("insert into users (full_name, username, email, role, password_hash, password_salt, auth_uid) values ($1, $2, $3, 'msme_borrower', 'x', 'x', $4) returning id", [`Borrower ${k}`, `borrower.k${k}`, `borrower.k${k}@example.com`, uid])).rows[0].id;
  return { id, uid, who: { uid } };
}

module.exports = { enabled, skipReason, freshDb, as, seedPeople, seedLoan, seedBorrower };
