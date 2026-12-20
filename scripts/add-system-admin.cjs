#!/usr/bin/env node
"use strict";
/**
 * Add the System Administrator account (role super_admin) to your Supabase project.
 *
 *   npm run add-system-admin
 *
 * The app does not let anyone create a System Administrator from User Management
 * (migration 004 allows it only as a setup step), so the first one is added here,
 * the same way `npm run seed` adds accounts: a Supabase Auth sign-in first, then the
 * account row linked to it. Defaults to the demo's System Administrator, Ramon T.
 * Castillo (ramon.castillo.demo@example.com); pass another email to use that instead.
 *
 * You choose the password: typed twice, never shown or printed. Safe to run again:
 * an existing sign-in or account row is reused and only its password is set.
 * Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env. CHANGES your Supabase data.
 */
require("dotenv").config();
const readline = require("readline");
const { createClient } = require("@supabase/supabase-js");

const DEFAULT = { name: "Ramon T. Castillo", username: "ramonc", email: "ramon.castillo.demo@example.com",
                  office: "City Hall - System Administration" };

// At a keyboard: one hidden prompt per question (as in set-password). With piped input
// (no keyboard): read the lines directly and print nothing back.
function askHiddenTTY(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };   // hide typing
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}
let piped = null;
async function askHidden(question) {
  if (process.stdin.isTTY) return askHiddenTTY(question);
  if (!piped) piped = new Promise((resolve) => { let b = ""; process.stdin.on("data", (c) => (b += c)); process.stdin.on("end", () => resolve(b.split(/\r?\n/))); });
  const lines = await piped; return lines.shift() ?? "";
}
const doneAsking = () => {};

(async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) { console.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env."); process.exit(1); }
  const email = String(process.argv[2] || DEFAULT.email).trim().toLowerCase();
  const who = email === DEFAULT.email ? DEFAULT : { name: "System Administrator", username: email.split("@")[0].replace(/[^a-z0-9._-]/g, ""), email, office: DEFAULT.office };
  const db = createClient(process.env.SUPABASE_URL.trim(), process.env.SUPABASE_SERVICE_KEY.trim(), { auth: { persistSession: false } });

  const { data: rowByEmail, error: e0 } = await db.from("users").select("id, username, role, status, auth_uid").eq("email", email).maybeSingle();
  if (e0) { console.error(`Could not read users: ${e0.message}`); process.exit(1); }
  if (rowByEmail && rowByEmail.role !== "super_admin") { console.error(`${email} already belongs to a ${rowByEmail.role} account. Nothing was changed.`); process.exit(1); }

  console.log(`System Administrator: ${who.name} <${email}>`);
  const pw = await askHidden("Password for this account: ");
  const again = await askHidden("Type it again: ");
  doneAsking();
  if (pw !== again) { console.error("The two entries differ. Nothing was changed."); process.exit(1); }
  if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) { console.error("Use at least 10 characters with letters and numbers. Nothing was changed."); process.exit(1); }

  // 1. The sign-in (Supabase Auth): create it, or reuse the one an earlier seed left.
  let authUid = rowByEmail?.auth_uid || null;
  if (!authUid) {
    const { data: made, error } = await db.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { full_name: who.name, role: "super_admin" } });
    if (made?.user) authUid = made.user.id;
    else if (error && /already|registered|exists/i.test(error.message)) {
      for (let page = 1; page <= 20 && !authUid; page++) {
        const { data: list, error: le } = await db.auth.admin.listUsers({ page, perPage: 200 });
        if (le) { console.error(`Could not list sign-ins: ${le.message}`); process.exit(1); }
        authUid = (list?.users || []).find((u) => String(u.email).toLowerCase() === email)?.id || null;
        if (!list?.users?.length) break;
      }
      if (!authUid) { console.error("A sign-in with that email exists but could not be found. Nothing was changed."); process.exit(1); }
    } else { console.error(`Supabase refused the sign-in: ${error?.message}. Nothing was changed.`); process.exit(1); }
  }
  const { error: pe } = await db.auth.admin.updateUserById(authUid, { password: pw, email_confirm: true });
  if (pe) { console.error(`Could not set the password: ${pe.message}`); process.exit(1); }

  // 2. The account row, linked to the sign-in.
  const row = { full_name: who.name, username: rowByEmail?.username || who.username, email, role: "super_admin", status: "Active",
                office: who.office, auth_uid: authUid, password_hash: "managed-by-supabase-auth", password_salt: "managed-by-supabase-auth",
                must_change_password: false, created_by: "setup (add-system-admin)" };
  const { error: ue } = rowByEmail
    ? await db.from("users").update({ status: "Active", auth_uid: authUid, must_change_password: false }).eq("id", rowByEmail.id)
    : await db.from("users").insert(row);
  if (ue) { console.error(`Could not save the account: ${ue.message}`); process.exit(1); }

  console.log(`Done. ${who.name} can sign in as ${email}; a 6-digit PIN is set at the first sign-in.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
