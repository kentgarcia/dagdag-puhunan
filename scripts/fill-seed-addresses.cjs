#!/usr/bin/env node
"use strict";
/**
 * ADDR1 · Put back the house number, street and subdivision of the sample records.
 *
 *   npm run fill-addresses            preview only: lists what would change, changes nothing
 *   npm run fill-addresses -- --apply makes the changes
 *
 * The database builds each address from house_no, street, subdivision, barangay,
 * city, province and postal code. The sample file (backend/data/dagdagpuhunan-mock-data.json)
 * holds each address as one line only, so the seed left house_no, street and
 * subdivision empty and the addresses read "Brgy. San Antonio, City of San Pedro, …".
 *
 * Careful by design:
 *   - only the sample records (same ref, name and barangay as in the sample file)
 *   - only where house number and street are both still empty; a subdivision only where none is set
 *   - a line that cannot be split safely, or that disagrees with the record, is listed and left alone
 *   - nothing else is touched: no pin, status, amount or account field
 * Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env. With --apply it CHANGES your Supabase data.
 */
require("dotenv").config();
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const { planAddressFill } = require(path.join(__dirname, "..", "backend", "src", "lib", "seedAddress.js"));
const SEED = require(path.join(__dirname, "..", "backend", "data", "dagdagpuhunan-mock-data.json")).applications || [];
const APPLY = process.argv.includes("--apply");

(async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env."); process.exit(1);
  }
  const db = createClient(process.env.SUPABASE_URL.trim(), process.env.SUPABASE_SERVICE_KEY.trim(), { auth: { persistSession: false } });
  const read = async (table, cols) => {
    const { data, error } = await db.from(table).select(cols).order("id").limit(5000);
    if (error) { console.error(`Could not read ${table}: ${error.message}`); process.exit(1); }
    return data || [];
  };
  const apps = await read("loan_applications", "id, ref, full_name, barangay, house_no, street, subdivision, address");
  const borrowers = await read("borrowers", "id, created_from, full_name, barangay, house_no, street, subdivision, address");
  const A = planAddressFill(apps, SEED);
  const B = planAddressFill(borrowers, SEED, (r) => r.created_from);

  console.log(`Sample records in the file: ${SEED.length}. Applications read: ${apps.length}. Borrower records read: ${borrowers.length}.\n`);
  const show = (title, list) => {
    if (!list.length) return;
    console.log(`${title} (${list.length}):`);
    for (const c of list) console.log(`  ${c.label}\n      now:   ${c.before || "(empty)"}\n      after: ${c.after}`);
    console.log("");
  };
  show("Applications", A.changes);
  show("Borrower records", B.changes);
  const skipped = [...A.skipped, ...B.skipped.map((s) => `borrower record of ${s}`)];
  if (skipped.length) console.log(`Left alone:\n  ${skipped.join("\n  ")}\n`);
  const total = A.changes.length + B.changes.length;
  if (!total) { console.log("Nothing to fill: every sample record already has its house number and street."); return; }
  if (!APPLY) {
    console.log(`Preview only. Nothing was changed. To fill these ${total} addresses, run:  npm.cmd run fill-addresses -- --apply`);
    return;
  }
  let done = 0;
  const write = async (table, list, rows) => {
    for (const c of list) {
      const was = rows.find((r) => r.id === c.id);
      let q = db.from(table).update(c.set).eq("id", c.id);
      // only if nobody filled it in meanwhile
      q = was.house_no == null ? q.is("house_no", null) : q.eq("house_no", was.house_no);
      q = was.street == null ? q.is("street", null) : q.eq("street", was.street);
      const { data, error } = await q.select("id, address");
      if (error) { console.error(`  ${c.label}: ${error.message}`); continue; }
      if (!data || !data.length) { console.log(`  ${c.label}: changed by someone meanwhile, left alone`); continue; }
      done++;
    }
  };
  await write("loan_applications", A.changes, apps);
  await write("borrowers", B.changes, borrowers);
  console.log(`\nDone. ${done} of ${total} addresses filled. Reload the site to see them.`);
})();
