#!/usr/bin/env node
"use strict";
/**
 * Pre-deployment check for Dagdag Puhunan (read only: it changes nothing).
 *
 *   npm run check:deploy
 *
 * Reads .env (or the shell's environment) and reports:
 *   1. which settings are present (names only; no value is ever printed),
 *   2. whether Supabase answers, and which migrations' tables exist (001-021),
 *   3. whether the private document bucket "evidence" exists,
 *   4. with DATABASE_URL, which migrations schema_migrations lists as applied.
 * Exit code 0 = ready, 1 = something to fix (each line says what).
 */
require("dotenv").config();
const { createClient } = require("@supabase/supabase-js");

const REQUIRED = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_KEY", "CAPTCHA_HMAC_KEY"];
const RECOMMENDED = ["CORS_ORIGIN", "UPLOAD_MAX_MB", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"];
const OPTIONAL = ["DATABASE_URL", "GOOGLE_APPLICATION_CREDENTIALS", "TRUST_PROXY_HOPS", "MAX_LOGIN_ATTEMPTS", "RESET_TOKEN_TTL_MINUTES", "RETENTION_YEARS"];
// One table each migration creates, to tell whether it was applied.
const TABLES = [
  ["001", "users"], ["003", "borrowers"], ["005", "application_forms"], ["008", "system_settings"],
  ["009", "barangays"], ["011", "edit_requests"], ["014", "penalties"], ["015", "repayment_plans"],
  ["016", "eval_responses"], ["018", "case_findings"], ["019", "kausap_events"],
  ["020", "user_pins"], ["021", "pin_reset_codes"],
];

let problems = 0;
const ok = (m) => console.log(`  OK    ${m}`);
const bad = (m) => { problems++; console.log(`  FIX   ${m}`); };
const note = (m) => console.log(`  NOTE  ${m}`);

(async () => {
  console.log("\n1. Settings (names only)\n");
  for (const k of REQUIRED) (process.env[k] ? ok : bad)(`${k}${process.env[k] ? " is set" : " is missing (required)"}`);
  for (const k of RECOMMENDED) process.env[k] ? ok(`${k} is set`) : note(`${k} is not set (see DEPLOY.md)`);
  for (const k of OPTIONAL) if (process.env[k]) ok(`${k} is set`);
  if (process.env.CAPTCHA_HMAC_KEY && process.env.CAPTCHA_HMAC_KEY.trim().length < 16) bad("CAPTCHA_HMAC_KEY is shorter than 16 characters: use a long random value (openssl rand -hex 32)");
  if (process.env.CAPTCHA_DISABLED === "1") bad("CAPTCHA_DISABLED=1: the human check is OFF. Remove it before going live.");
  if (process.env.UPLOAD_MAX_MB && Number(process.env.UPLOAD_MAX_MB) > 4) bad("UPLOAD_MAX_MB is above 4: Vercel refuses request bodies over 4.5 MB");
  if (process.env.SUPABASE_URL && !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(process.env.SUPABASE_URL.trim()))
    note("SUPABASE_URL does not look like https://<project>.supabase.co (fine for a custom domain)");
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) { finish(); return; }

  console.log("\n2. Supabase tables (one per migration)\n");
  const db = createClient(process.env.SUPABASE_URL.trim(), process.env.SUPABASE_SERVICE_KEY.trim(), { auth: { persistSession: false } });
  for (const [mig, table] of TABLES) {
    // A real read (GET), not a HEAD request: for HEAD, Supabase answers a missing table with an
    // empty 404 that the client reports as success, so every table looked present.
    const { error } = await db.from(table).select("*").limit(1);
    if (!error) ok(`${mig}  ${table}`);
    else if (/does not exist|relation|schema cache|Could not find/i.test(error.message || "")) bad(`${mig}  ${table} is missing: migration ${mig} is not applied`);
    else bad(`${mig}  ${table}: ${error.message}`);
  }

  console.log("\n3. Document storage\n");
  const { data: bucket, error: bErr } = await db.storage.getBucket("evidence");
  if (bErr || !bucket) bad("bucket \"evidence\" not found (created by migration 002)");
  else (bucket.public ? bad("bucket \"evidence\" is PUBLIC: documents must be private") : ok("bucket \"evidence\" exists and is private"));

  console.log("\n4. Applied migrations\n");
  if (!process.env.DATABASE_URL) { note("DATABASE_URL not set: skipped (the table check above covers it)"); finish(); return; }
  try {
    const { Client } = require("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL.trim(), ssl: { rejectUnauthorized: false } });
    await c.connect();
    const { rows } = await c.query("select version from schema_migrations order by version");
    await c.end();
    const have = new Set(rows.map((r) => String(r.version)));
    const fs = require("fs"), path = require("path");
    const files = fs.readdirSync(path.join(__dirname, "../backend/migrations")).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    const missing = files.filter((f) => !have.has(f) && !have.has(f.replace(/\.sql$/, "")) && !have.has(f.slice(0, 3)));
    missing.length ? bad(`not applied: ${missing.join(", ")} (run: npm run migrate)`) : ok(`all ${files.length} migrations applied`);
  } catch (e) { note(`could not read schema_migrations (${e.code || "error"}); the table check above still applies`); }
  finish();
})().catch((e) => { console.error(`\n  FIX   check failed: ${e.message}`); process.exit(1); });

function finish() {
  console.log(problems ? `\n${problems} thing(s) to fix before deploying in live mode.\n` : "\nReady for live mode.\n");
  process.exit(problems ? 1 : 0);
}
