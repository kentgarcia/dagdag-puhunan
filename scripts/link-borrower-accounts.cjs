#!/usr/bin/env node
"use strict";
/**
 * LINK1 · Connect borrower accounts to their applications.
 *
 *   npm run link-borrowers            preview only: lists what would be linked, changes nothing
 *   npm run link-borrowers -- --apply makes the links
 *
 * On the live server a borrower sees only the applications stamped with their
 * account (loan_applications.borrower_user_id) and only the borrower record whose
 * user_id is theirs; the database rules check the same columns. The seed loads
 * borrower accounts and applications separately, so the sample borrowers sign in
 * to an empty dashboard. This fills those links by exact name.
 *
 * Careful by design:
 *   - only empty links are filled; a link that is already set is never changed
 *   - a name shared by two or more borrower accounts is skipped and listed
 *   - nothing else is touched: no status, amount, password or account field
 * Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env. With --apply it CHANGES your Supabase data.
 */
require("dotenv").config();
const { createClient } = require("@supabase/supabase-js");

const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
const APPLY = process.argv.includes("--apply");

(async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env."); process.exit(1);
  }
  const db = createClient(process.env.SUPABASE_URL.trim(), process.env.SUPABASE_SERVICE_KEY.trim(), { auth: { persistSession: false } });
  const read = async (table, cols, filter) => {
    let q = db.from(table).select(cols).order("id").limit(5000);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) { console.error(`Could not read ${table}: ${error.message}`); process.exit(1); }
    return data || [];
  };

  const users = await read("users", "id, full_name, username", (q) => q.eq("role", "msme_borrower"));
  const apps = await read("loan_applications", "id, ref, full_name, status, borrower_user_id");
  const borrowers = await read("borrowers", "id, full_name, user_id");

  const byName = new Map();
  for (const u of users) { const k = norm(u.full_name); byName.set(k, [...(byName.get(k) || []), u]); }
  const userById = new Map(users.map((u) => [u.id, u]));
  const shared = [...byName.entries()].filter(([, list]) => list.length > 1);

  const appLinks = [], borrowerLinks = [], alreadyLinked = [];
  for (const a of apps) {
    const list = byName.get(norm(a.full_name));
    if (!list || list.length !== 1) continue;
    if (a.borrower_user_id == null) appLinks.push({ a, u: list[0] });
    else alreadyLinked.push(`${a.ref} → ${userById.get(a.borrower_user_id)?.username ?? `account #${a.borrower_user_id}`}`);
  }
  for (const b of borrowers) {
    const list = byName.get(norm(b.full_name));
    if (list && list.length === 1 && b.user_id == null) borrowerLinks.push({ b, u: list[0] });
  }

  console.log(`Borrower accounts: ${users.length}. Applications: ${apps.length}. Borrower records: ${borrowers.length}.\n`);
  if (!appLinks.length && !borrowerLinks.length) console.log("Nothing to link: every matching application and borrower record is already linked.");
  for (const { a, u } of appLinks) console.log(`  application ${a.ref} (${a.status}) → ${u.username} (${u.full_name})`);
  for (const { b, u } of borrowerLinks) console.log(`  borrower record #${b.id} → ${u.username} (${u.full_name})`);
  if (alreadyLinked.length) console.log(`\nAlready linked, left as is: ${alreadyLinked.join(", ")}`);
  if (shared.length) console.log(`\nSkipped, name used by more than one borrower account: ${shared.map(([, l]) => l.map((u) => u.username).join(" / ")).join("; ")}`);
  const noApp = users.filter((u) => !apps.some((a) => norm(a.full_name) === norm(u.full_name)));
  if (noApp.length) console.log(`\nNo application with the same name (nothing to link): ${noApp.map((u) => u.username).join(", ")}`);

  if (!appLinks.length && !borrowerLinks.length) return;
  if (!APPLY) {
    console.log(`\nPreview only. Nothing was changed. To make these ${appLinks.length + borrowerLinks.length} links, run:  npm.cmd run link-borrowers -- --apply`);
    return;
  }
  let done = 0;
  for (const { a, u } of appLinks) {
    const { error } = await db.from("loan_applications").update({ borrower_user_id: u.id }).eq("id", a.id).is("borrower_user_id", null);
    if (error) { console.error(`  ${a.ref}: ${error.message}`); continue; }
    done++;
  }
  for (const { b, u } of borrowerLinks) {
    const { error } = await db.from("borrowers").update({ user_id: u.id }).eq("id", b.id).is("user_id", null);
    if (error) { console.error(`  borrower record #${b.id}: ${error.message}`); continue; }
    done++;
  }
  console.log(`\nDone. ${done} of ${appLinks.length + borrowerLinks.length} links made. The borrowers can sign in and see their loans now.`);
})();
