#!/usr/bin/env node
"use strict";
/**
 * Set a new password for one account in your Supabase project (Auth).
 * Use it to replace the published demo passwords before sharing the live address.
 *
 *   npm run set-password -- maria.santos.demo@example.com
 *
 * You type the new password twice; it is never shown or printed. Needs SUPABASE_URL
 * and SUPABASE_SERVICE_KEY in .env. This CHANGES your Supabase data: run it yourself.
 */
require("dotenv").config();
const readline = require("readline");
const { createClient } = require("@supabase/supabase-js");

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };   // hide typing
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

(async () => {
  const email = String(process.argv[2] || "").trim().toLowerCase();
  if (!email.includes("@")) { console.error("Usage: npm run set-password -- someone@example.com"); process.exit(1); }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) { console.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env."); process.exit(1); }
  const db = createClient(process.env.SUPABASE_URL.trim(), process.env.SUPABASE_SERVICE_KEY.trim(), { auth: { persistSession: false } });

  const { data: row, error: e1 } = await db.from("users").select("auth_uid, full_name, role, status").eq("email", email).maybeSingle();
  if (e1) { console.error(`Could not read users: ${e1.message}`); process.exit(1); }
  if (!row || !row.auth_uid) { console.error("No account with that email (or it has no sign-in yet)."); process.exit(1); }

  const pw = await askHidden(`New password for ${row.full_name} (${row.role}): `);
  const again = await askHidden("Type it again: ");
  if (pw !== again) { console.error("The two entries differ. Nothing was changed."); process.exit(1); }
  if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { console.error("Use at least 10 characters with letters and numbers. Nothing was changed."); process.exit(1); }

  const { error: e2 } = await db.auth.admin.updateUserById(row.auth_uid, { password: pw });
  if (e2) { console.error(`Supabase refused: ${e2.message}. Nothing was changed.`); process.exit(1); }
  console.log(`Password changed for ${row.full_name}. Tell them in person, not by chat or email.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
