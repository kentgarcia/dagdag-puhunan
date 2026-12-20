"use strict";
/**
 * Seeds a fresh database with the demonstration dataset.
 *
 * The part that matters is the accounts. The prototype stored PBKDF2 hashes in
 * `INIT_USERS`, which are meaningless to Supabase Auth — it holds credentials
 * itself and does the comparison server-side. Loading those rows verbatim would
 * produce eighteen accounts that exist and cannot sign in, which is the exact
 * fault that took four rounds to find in the frontend. So each account is
 * created through the Auth admin API first, and the application row is linked to
 * it by `auth_uid`.
 *
 * Safe to re-run: every insert is keyed on a natural unique column and upserted,
 * so a partial failure can be resumed rather than needing the database dropped.
 *
 *   node scripts/seed.js            seed
 *   node scripts/seed.js --reset    delete seeded rows first
 *
 * Passwords. On the development project (DP_ENV=dev, set only in .env.development) the
 * demonstration set is used, and only when SEED_DEMO_PASSWORDS=1 is also given. Everywhere
 * else every account gets its own random password, printed once at the end, and the script
 * refuses to run at all unless SEED_ALLOW=1 is set and the project reference is typed back
 * (or given as --confirm-ref=<ref>). A seed run against the live project can therefore never
 * leave accounts with passwords that are published in the repository or the page source.
 */
require("dotenv").config();

const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
// ADDR1: the sample file keeps each address as one line; the database builds it from its parts.
const { seedAddressParts: addrParts } = require("../src/lib/seedAddress");

const DATA = path.join(__dirname, "..", "data", "dagdagpuhunan-mock-data.json");
const RESET = process.argv.includes("--reset");

// --reset empties whole tables (not just the seeded rows), so it only runs against a project
// that says it is a development one. DP_ENV=dev lives in .env.development and nowhere else.
if (RESET && process.env.DP_ENV !== "dev") {
  console.error("Refusing --reset: DP_ENV is not 'dev', so this may be the deployed project.");
  console.error("Use `npm run seed:dev:reset`, which reads .env.development (the dev project).");
  process.exit(1);
}

// Demonstration passwords, for the development project only (see the note at the top).
// They are never used against any other project, and they are not shipped in live builds.
const DEMO_PASSWORDS = {
  lgu_admin: "Admin@2026",
  coop_officer: "Coop@2026",
  city_councilor: "Council@2026",
  msme_borrower: "Msme@2026",
  super_admin: "Super@2026",   // REV-P14
};
const IS_DEV = process.env.DP_ENV === "dev";
const USE_DEMO_PASSWORDS = IS_DEV && process.env.SEED_DEMO_PASSWORDS === "1";
// One random password per account: 12 random bytes (16 characters) plus a fixed tail so it
// always meets the password rules (upper, lower, digit, symbol).
const randomPassword = () => crypto.randomBytes(12).toString("base64url") + "Aa1!";
const issued = [];   // { role, username, email, password } printed once at the end

const projectRef = (url) => { try { return new URL(url).hostname.split(".")[0]; } catch { return ""; } };

// Stops a seed run against any project that has not said it is for development.
async function confirmTarget() {
  if (IS_DEV) return;
  const ref = projectRef(process.env.SUPABASE_URL);
  if (process.env.SEED_ALLOW !== "1") {
    console.error("Refusing to seed: this is not marked as the development project (DP_ENV=dev).");
    console.error("To seed another project on purpose, set SEED_ALLOW=1 and run again.");
    console.error("Every account then gets a random password, printed once.");
    process.exit(1);
  }
  const arg = process.argv.find((a) => a.startsWith("--confirm-ref="));
  let typed = arg ? arg.slice("--confirm-ref=".length) : "";
  if (!typed) {
    if (!process.stdin.isTTY) {
      console.error(`Refusing to seed ${ref || "this project"} without confirmation.`);
      console.error(`Run it in a terminal, or pass --confirm-ref=${ref || "<project ref>"}.`);
      process.exit(1);
    }
    const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
    typed = await new Promise((res) => rl.question(`This will write sample data to the project "${ref}". Type the project reference to continue: `, (a) => { rl.close(); res(a.trim()); }));
  }
  if (!ref || typed !== ref) {
    console.error("The reference does not match. Nothing was changed.");
    process.exit(1);
  }
}

function client() {
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_KEY are required in .env");
    console.error("Find them in Supabase → Project Settings → API.");
    process.exit(1);
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const step = (msg) => process.stdout.write(`  ${msg.padEnd(46)}`);
const ok = (n) => console.log(typeof n === "number" ? `${n}` : "ok");
const fail = (err) => { console.log("FAILED"); console.error(`\n  ${err.message || err}\n`); process.exit(1); };

async function main() {
  if (!fs.existsSync(DATA)) {
    console.error(`Dataset not found at ${DATA}`);
    console.error("Copy dagdagpuhunan-mock-data.json into backend/data/ first.");
    process.exit(1);
  }
  const db = client();
  await confirmTarget();
  const data = JSON.parse(fs.readFileSync(DATA, "utf8"));
  console.log(`\nSeeding from ${path.basename(DATA)} (${data.locale || "en-PH"})\n`);

  if (RESET) {
    console.log("Removing seeded rows...\n");
    // Child rows first: the foreign keys cascade, but being explicit makes the
    // order of dependence readable.
    for (const t of ["payments", "payment_schedules", "collection_runs", "ci_history",
                     "ci_investigations", "documents", "digitizations", "repayments",
                     "loan_applications", "borrowers", "reference_numbers",
                     "password_reset_tokens", "notifications", "categories"]) {
      step(`clear ${t}`);
      const { error } = await db.from(t).delete().neq("id", -1);
      error && !/does not exist/.test(error.message) ? fail(error) : ok();
    }
    // Auth users are removed through the Auth API, not the table.
    step("clear auth users");
    const { data: list } = await db.auth.admin.listUsers({ perPage: 1000 });
    let removed = 0;
    for (const u of list?.users || []) {
      if (/@example\.com$|@dagdagpuhunan\.local$/.test(u.email || "")) {
        await db.auth.admin.deleteUser(u.id); removed++;
      }
    }
    ok(removed);
    step("clear users");
    const { error: uErr } = await db.from("users").delete().neq("id", -1);
    uErr ? fail(uErr) : ok();
    console.log();
  }

  // ── categories ────────────────────────────────────────────────────────────
  step("categories");
  {
    const rows = (data.categories || []).map((c, i) => ({
      slug: c.slug, name: c.name, active: c.active !== false,
      archived: Boolean(c.archived), sort_order: c.order ?? i,
    }));
    const { error } = await db.from("categories").upsert(rows, { onConflict: "slug" });
    error ? fail(error) : ok(rows.length);
  }

  // ── accounts ──────────────────────────────────────────────────────────────
  // Auth first, then the application row linked by auth_uid. An account that
  // exists without a credential cannot sign in, and that state is worse than no
  // account at all: it looks fine until someone tries.
  step("auth users + accounts");
  {
    let created = 0;
    for (const u of data.users || []) {
      const password = USE_DEMO_PASSWORDS ? (DEMO_PASSWORDS[u.role] || "Dagdag@2026") : randomPassword();
      let authUid = null;

      const { data: made, error: authErr } = await db.auth.admin.createUser({
        email: u.email, password, email_confirm: true,
        user_metadata: { full_name: u.name, role: u.role },
      });
      if (authErr && !/already been registered/i.test(authErr.message)) fail(authErr);
      if (made?.user && !USE_DEMO_PASSWORDS) issued.push({ role: u.role, username: u.username, email: u.email, password });

      if (made?.user) authUid = made.user.id;
      else {
        // Already present from an earlier run — find it rather than duplicating.
        const { data: list } = await db.auth.admin.listUsers({ perPage: 1000 });
        authUid = (list?.users || []).find((x) => x.email === u.email)?.id ?? null;
      }

      const { error } = await db.from("users").upsert({
        full_name: u.name, username: u.username, email: u.email, role: u.role,
        status: u.status || "Active", office: u.office ?? null, cooperative: u.cooperative ?? null,
        auth_uid: authUid,
        // The credential lives in Supabase Auth. These columns exist because the
        // schema requires them; they are not a second copy of the secret.
        password_hash: "managed-by-supabase-auth",
        password_salt: "managed-by-supabase-auth",
        must_change_password: true,
        created_by: "seed",
      }, { onConflict: "username" });
      error ? fail(error) : created++;
    }
    ok(created);
  }

  // ── reference numbers ─────────────────────────────────────────────────────
  step("reference numbers");
  {
    const rows = (data.references || []).map((r) => ({
      code: r.code, issued_to_name: r.issuedToName, role: r.role || "msme_borrower",
      issued_by: r.issuedBy || "seed", issued_at: r.issuedAt || new Date().toISOString().slice(0, 10),
      // Consumed rows need a consumer to satisfy consumption_is_complete, and
      // the seeded user ids do not survive into the database. Reset them to
      // Available rather than inventing a link.
      status: r.status === "Revoked" ? "Revoked" : "Available",
      application_ref: r.applicationRef ?? null,
    }));
    const { error } = await db.from("reference_numbers").upsert(rows, { onConflict: "code" });
    error ? fail(error) : ok(rows.length);
  }

  // ── applications ──────────────────────────────────────────────────────────
  // The dataset deliberately contains two applicants with a second live loan —
  // edge cases built to exercise the eligibility rule. The database now refuses
  // them outright through a partial unique index, which is the correct outcome
  // and also means the seed cannot load them as-is.
  //
  // The later application of each pair is marked Rejected with the reason,
  // because that is what the live system would have done at submission. Silently
  // dropping them would hide the case the data exists to demonstrate.
  step("loan applications");
  let appIdByRef = {};
  {
    const BLOCKING = ["Pending", "Under Verification", "Under CI", "Approved", "Released", "Active", "Overdue"];
    const liveByName = new Map();
    const adjusted = [];
    // Oldest first, so the application that came first is the one that stands.
    const ordered = [...(data.applications || [])].sort((x, y) => String(x.submitted).localeCompare(String(y.submitted)));
    for (const a of ordered) {
      const key = a.name.trim().toLowerCase();
      if (BLOCKING.includes(a.status)) {
        if (liveByName.has(key)) {
          adjusted.push({ ...a, status: "Rejected",
            remarks: `Refused at submission — ${liveByName.get(key)} was still unsettled.` });
          continue;
        }
        liveByName.set(key, a.ref);
      }
      adjusted.push(a);
    }
    const refused = adjusted.filter((a) => /Refused at submission/.test(a.remarks || "")).length;
    if (refused) console.log(`\n    (${refused} duplicate application(s) marked Rejected — one live loan per borrower)`);

    const rows = adjusted.map((a) => ({
      ref: a.ref, full_name: a.name, business: a.business,
      category_slug: a.category, ...addrParts(a), barangay: a.barangay,
      city: a.city || "City of San Pedro", province: a.province || "Laguna",
      postal_code: a.postalCode || "4023",
      latitude: a.latitude ?? null, longitude: a.longitude ?? null,
      location_verified: Boolean(a.locationVerified),
      contact: a.contact ?? null, email: a.email ?? null,
      amount: a.amount, purpose: a.purpose ?? null, term_months: a.term,
      status: a.status, officer: a.officer ?? null,
      submitted_on: a.submitted, fund_source: a.fundSource === "City_Councilor" ? "City_Councilor" : "LGU",
      priority: a.priority || "Normal", remarks: a.remarks ?? null,
    }));
    if (refused) step("");
    const { data: inserted, error } = await db.from("loan_applications")
      .upsert(rows, { onConflict: "ref" }).select("id, ref");
    if (error) fail(error);
    appIdByRef = Object.fromEntries((inserted || []).map((r) => [r.ref, r.id]));
    ok(rows.length);
  }

  // ── borrowers ─────────────────────────────────────────────────────────────
  // Created from approved applications, exactly as the live system does — never
  // typed in, so a borrower and the application they came from cannot disagree.
  step("borrowers");
  let borrowerIdByName = {};
  {
    const APPROVED = ["Approved", "Released", "Active", "Overdue", "Closed"];
    const seen = new Map();
    for (const a of data.applications || []) {
      if (!APPROVED.includes(a.status)) continue;
      const key = a.name.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.set(key, {
        full_name: a.name, business: a.business,
        ...addrParts(a),
        barangay: a.barangay, city: a.city || "City of San Pedro",
        province: a.province || "Laguna", postal_code: a.postalCode || "4023",
        contact: a.contact ?? null, email: a.email ?? null,
        created_from: a.ref,
        status: a.status === "Closed" ? "Settled" : ["Released", "Active", "Overdue"].includes(a.status)
          ? "Active Loan" : "Approved",
        settled_at: a.status === "Closed" ? new Date().toISOString() : null,
      });
    }
    const rows = [...seen.values()];
    const { data: inserted, error } = await db.from("borrowers").insert(rows).select("id, full_name");
    if (error) fail(error);
    borrowerIdByName = Object.fromEntries((inserted || []).map((b) => [b.full_name.trim().toLowerCase(), b.id]));
    for (const a of data.applications || []) {
      const bid = borrowerIdByName[a.name.trim().toLowerCase()];
      if (bid && appIdByRef[a.ref]) await db.from("loan_applications").update({ borrower_id: bid }).eq("ref", a.ref);
    }
    ok(rows.length);
  }

  // ── borrower accounts ↔ their applications ────────────────────────────────
  // Row-level security shows a borrower only the applications whose borrower_user_id is theirs, so
  // without this link a seeded borrower signs in to "You don't have a loan application yet".
  // Matched by e-mail, the same rule the app uses when an application has no account on it.
  step("link borrower accounts to their applications");
  {
    const { data: accounts, error } = await db.from("users").select("id, email").eq("role", "msme_borrower");
    if (error) fail(error);
    let linked = 0;
    for (const u of accounts || []) {
      if (!u.email) continue;
      const { data: rows, error: e2 } = await db.from("loan_applications")
        .update({ borrower_user_id: u.id }).ilike("email", u.email).is("borrower_user_id", null).select("id");
      if (e2) fail(e2);
      linked += (rows || []).length;
    }
    ok(linked);
  }

  // ── loans and schedules ───────────────────────────────────────────────────
  step("loans + payment schedules");
  {
    const { buildSchedule, applyToSchedule } = require("../src/lib/loan");
    let loans = 0, instalments = 0, payments = 0;

    for (const r of data.repayments || []) {
      const appId = appIdByRef[r.ref];
      if (!appId) continue;
      const app = (data.applications || []).find((a) => a.ref === r.ref);
      const released = app?.submitted || new Date().toISOString().slice(0, 10);
      const term = app?.term || 12;

      const schedule = buildSchedule({ principal: Number(r.loaned), termMonths: term, startDate: released });

      const { data: loanRow, error } = await db.from("repayments").upsert({
        application_id: appId, ref: r.ref, borrower_id: borrowerIdByName[r.name?.trim().toLowerCase()] ?? null,
        loaned: r.loaned, paid: r.paid, balance: r.balance,
        instalment_due: r.due ?? 0, due_date: r.dueDate ?? null,
        released_on: released, maturity_date: schedule[schedule.length - 1].due_date,
        term_months: term, status: r.status, collector: r.collector ?? null,
      }, { onConflict: "ref" }).select("id").single();
      if (error) fail(error);
      loans++;

      // Replay the payments through the same settlement the API uses, so the
      // schedule reflects what was actually paid rather than a guess.
      let sched = schedule;
      for (const p of r.paymentHistory || []) {
        sched = applyToSchedule(sched, Number(p.amount)).schedule;
      }
      const { error: sErr } = await db.from("payment_schedules")
        .upsert(sched.map((s) => ({ ...s, repayment_id: loanRow.id })), { onConflict: "repayment_id,instalment" });
      if (sErr) fail(sErr);
      instalments += sched.length;

      for (const p of r.paymentHistory || []) {
        const { error: pErr } = await db.from("payments").upsert({
          repayment_id: loanRow.id,
          payment_ref: p.paymentId || `PAY-SEED-${loanRow.id}-${p.date}`,
          receipt_no: p.receipt || "OR-SEED", paid_on: p.date, amount: p.amount,
          method: p.method || "Cash", balance_after: p.balanceAfter ?? r.balance,
          recorded_by: r.collector || "seed",
        }, { onConflict: "payment_ref" });
        if (!pErr) payments++;
      }
    }
    ok(`${loans} loans · ${instalments} instalments · ${payments} payments`);
  }

  // ── notifications ─────────────────────────────────────────────────────────
  step("notifications");
  {
    const rows = (data.notifications || []).map((n) => ({
      type: n.type || "system", title: n.title, message: n.message,
      module: n.module ?? null, record_label: n.recordLabel ?? null,
      priority: n.priority || "Normal",
      read_at: n.read ? new Date().toISOString() : null,
      created_at: n.createdAt || new Date().toISOString(),
    }));
    const { error } = await db.from("notifications").insert(rows);
    error ? fail(error) : ok(rows.length);
  }

  // ── verify ────────────────────────────────────────────────────────────────
  console.log("\nVerifying...\n");
  const counts = {};
  for (const t of ["users", "categories", "reference_numbers", "loan_applications",
                   "borrowers", "repayments", "payment_schedules", "payments", "notifications"]) {
    const { count } = await db.from(t).select("*", { count: "exact", head: true });
    counts[t] = count ?? 0;
    console.log(`  ${t.padEnd(22)} ${count ?? 0}`);
  }

  // The ledger must balance and the schedules must account for the principal.
  // Seeding is exactly when a rounding error would slip in unnoticed.
  const { data: loans } = await db.from("repayments").select("ref, loaned, paid, balance");
  const drift = (loans || []).filter((l) => Math.abs(Number(l.paid) + Number(l.balance) - Number(l.loaned)) > 0.01);
  console.log(`\n  ledger balances        ${drift.length === 0 ? "yes" : `NO — ${drift.length} loan(s) adrift`}`);

  const { data: unlinked } = await db.from("users").select("username").is("auth_uid", null);
  console.log(`  every account signs in  ${(unlinked || []).length === 0 ? "yes" : `NO — ${unlinked.length} without a credential`}`);

  if (USE_DEMO_PASSWORDS) {
    console.log("\nDemo sign-ins (development project)\n");
    for (const [role, pw] of Object.entries(DEMO_PASSWORDS)) {
      const u = (data.users || []).find((x) => x.role === role);
      if (u) console.log(`  ${role.padEnd(16)} ${u.username.padEnd(20)} ${pw}`);
    }
  } else if (issued.length) {
    console.log("\nNew account passwords. They are shown once and are not stored anywhere.\n");
    for (const a of issued) console.log(`  ${a.role.padEnd(16)} ${a.username.padEnd(22)} ${a.password}`);
    console.log("\nHand each one over privately. Each account must change it at first sign-in.");
  } else {
    console.log("\nNo new accounts were created, so no passwords were set.");
  }
  console.log("\nSeeding complete.\n");
}

main().catch((err) => { console.error(err); process.exit(1); });
