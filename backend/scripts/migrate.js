"use strict";
/**
 * Applies migrations in order, once each.
 *
 * Records what has run in a schema_migrations table so re-running is safe. The
 * version is written AFTER the migration succeeds, never before — announcing a
 * migration that then fails leaves the database claiming a state it is not in,
 * and the next run skips the work that was never done.
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const DIR = path.join(__dirname, "..", "migrations");

async function main() {
  const url = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
  if (!url) {
    console.error("DATABASE_URL is required (Supabase → Project Settings → Database → Connection string).");
    process.exit(1);
  }
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();

  await client.query(`
    create table if not exists schema_migrations (
      version text primary key,
      applied_at timestamptz not null default now()
    )`);

  const { rows } = await client.query("select version from schema_migrations");
  const done = new Set(rows.map((r) => r.version));
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

  for (const file of files) {
    if (done.has(file)) { console.log(`  skip  ${file}`); continue; }
    process.stdout.write(`  apply ${file} ... `);
    const sql = fs.readFileSync(path.join(DIR, file), "utf8");
    try {
      await client.query(sql);
      await client.query("insert into schema_migrations (version) values ($1)", [file]);
      console.log("ok");
    } catch (err) {
      console.log("FAILED");
      console.error(`\n${file}: ${err.message}\n`);
      await client.end();
      process.exit(1);
    }
  }
  await client.end();
  console.log("\nmigrations up to date");
}

main().catch((err) => { console.error(err); process.exit(1); });
