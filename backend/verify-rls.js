// Cross-checks the row-level security policies against ROLE_CAPABILITIES in the
// frontend. The two are written independently, so drift between them is exactly
// the kind of gap that leaves a role able to do something the interface says it
// cannot — or unable to do something it offers.
const fs = require("fs");

const src = fs.readFileSync(__dirname + "/../dagdagpuhunan-system.jsx", "utf8");
// REV-P14: policies are read as they stand after every migration. A policy that
// a later file drops and recreates is taken from the later file only, so the
// report checks what is actually deployed, not the superseded text.
const rlsFiles = fs.readdirSync(__dirname + "/migrations").filter((f) => /^\d+_.*\.sql$/.test(f)).sort()
  .map((f) => fs.readFileSync(__dirname + "/migrations/" + f, "utf8"));
const rls = rlsFiles.reduce((acc, sql) => {
  for (const [, name] of sql.matchAll(/drop policy if exists (\w+)/g)) {
    acc = acc.replace(new RegExp(`create policy ${name}\\b[\\s\\S]*?;`, "g"), "");
  }
  return acc + "\n" + sql;
}, "");
const ddl = fs.readFileSync(__dirname + "/migrations/001_schema.sql", "utf8");

const capsBlock = /const ROLE_CAPABILITIES = \{([\s\S]*?)\n\};/.exec(src)[1];
const roles = {};
// The last role in the block has no newline after its "]," once the closing
// "\n};" is consumed, so it was silently skipped (msme_borrower, and now
// super_admin). A newline is appended so every role is read.
for (const m of (capsBlock + "\n").matchAll(/(\w+):\s*\[([\s\S]*?)\],\n/g)) {
  roles[m[1]] = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

const ROLE_NAMES = ["lgu_admin", "coop_officer", "city_councilor", "msme_borrower", "super_admin"];

// Roles named inside the policies that govern a table/operation.
// Only has_role(...) and is_staff() decide WHO may act. Role names appearing
// elsewhere in a policy — a `role in (...)` clause listing which roles may be
// assigned, for instance — describe the payload, not the caller. Conflating the
// two made this report claim a policy was wider than it is.
function grantedRoles(table, op) {
  const re = new RegExp(`on ${table} for ${op}[\\s\\S]{0,800}?;`, "g");
  const found = new Set();
  for (const hit of rls.match(re) || []) {
    for (const call of hit.match(/has_role\(([^)]*)\)/g) || []) {
      for (const r of ROLE_NAMES) if (call.includes(`'${r}'`)) found.add(r);
    }
    if (/is_staff\(\)/.test(hit)) ["lgu_admin", "coop_officer", "city_councilor"].forEach((r) => found.add(r));
  }
  return [...found];
}

const rolesWith = (cap) => Object.entries(roles).filter(([, c]) => c.includes(cap)).map(([r]) => r);

let failures = 0;
const check = (label, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`);
};

console.log("capability alignment\n");
for (const [cap, table, op] of [
  ["app.ci",         "ci_investigations", "insert"],
  ["payment.record", "payments",          "insert"],
  ["user.manage",    "users",             "insert"],
  ["ocr.digitize",   "digitizations",     "insert"],
]) {
  const fe = rolesWith(cap);
  const be = grantedRoles(table, op);
  const extra = be.filter((r) => !fe.includes(r));
  check(`${cap} -> ${table}.${op}`, extra.length === 0,
        `frontend [${fe}] · policy [${be}]${extra.length ? ` · policy is wider: ${extra}` : ""}`);
}

console.log("\ncouncilor: oversight without participation\n");
check("holds ci.report.view",          roles.city_councilor.includes("ci.report.view"));
check("does not hold app.ci",         !roles.city_councilor.includes("app.ci"));
check("policy lets councilor read CI", /ci_read on ci_investigations for select\s+using \(is_staff\(\)\)/.test(rls));
check("policy blocks councilor write", !/ci_write[\s\S]{0,160}city_councilor/.test(rls));
check("cannot approve/release loans",  !roles.city_councilor.some(c => ["app.approve","app.release"].includes(c)));

console.log("\nappend-only records\n");
check("audit_logs update blocked", /create rule audit_no_update/.test(ddl));
check("audit_logs delete blocked", /create rule audit_no_delete/.test(ddl));
check("audit_logs client insert blocked", /audit_no_client_insert[\s\S]{0,80}with check \(false\)/.test(rls));
check("payments immutable",  /payments_no_update[\s\S]{0,60}using \(false\)/.test(rls));
check("ci_history immutable", /ci_history_immutable_u[\s\S]{0,60}using \(false\)/.test(rls));

console.log("\ndefects fixed in the client, now enforced by the database\n");
check("reference numbers from a sequence", /nextval\('loan_ref_seq'\)/.test(ddl));
check("ledger invariant paid+balance=loaned", /constraint ledger_balances check \(paid \+ balance = loaned\)/.test(ddl));
check("one active loan per borrower", /one_active_loan_per_borrower/.test(ddl));
check("status transitions guarded", /check_app_transition/.test(ddl));
check("weighted score verified", /weighted_total_matches/.test(ddl));
check("CI override needs justification", /override_justified/.test(ddl));
check("account cannot exist without a credential", /password_hash\s+text\s+not null/.test(ddl));
check("reference single-use enforced", /reference_one_account_per_user/.test(ddl));
check("loan amount bounded 10k-50k", /amount between 10000 and 50000/.test(ddl));
check("coordinates must be a pair", /coordinates_paired/.test(ddl));
check("'other' category needs a description", /other_category_described/.test(ddl));

console.log("\nSystem Administrator: accounts, not lending (REV-P14)\n");
check("holds no lending or program capability",
      !(roles.super_admin || []).some((c) => /^(app|payment|ocr|location|ci)\./.test(c) || c === "view.program"));
check("only the System Administrator approves accounts",
      rolesWith("user.approve").join() === "super_admin");
check("is_staff() does not admit super_admin", !/function is_staff\(\)[\s\S]{0,160}super_admin/.test(rls));
check("an account that is not Active holds no role",
      /function current_role_name\(\)[\s\S]{0,200}status = 'Active'/.test(rls));
check("staff accounts from admins and councilors start Pending",
      /users_manage_insert[\s\S]{0,400}role in \('lgu_admin','coop_officer'\) and status = 'Pending'/.test(rls));
check("LGU admin and councilor cannot change a role",
      /users_admin_update[\s\S]{0,500}role = \(select u\.role from users u where u\.id = users\.id\)/.test(rls));
check("nobody can activate their own Pending account",
      /users_self_update[\s\S]{0,300}status = \(select u\.status/.test(rls));
check("reference codes record the issuer's role", /issued_by_role = current_role_name\(\)/.test(rls));
check("councilor still holds user.manage", roles.city_councilor.includes("user.manage"));

console.log("\nProgram forms (migration 005)\n");
// By the team's decision the councilor may complete the borrower's own
// application form for them (assisted mode). Every other form stays closed.
const formsFnNow = (rls.match(/function forms_writable[\s\S]*?\$\$;/g) || [""]).pop();
check("councilor writes only the borrower's application form, before review",
      /p_code = 'assessment' and has_role\('lgu_admin','city_councilor'\)\s+and a\.status in \('Pending','Under Verification'\)/.test(formsFnNow)
      && !/'review','poverty','ci'\) and has_role\([^)]*city_councilor/.test(formsFnNow)
      && !/p_code = 'routing' and has_role\([^)]*city_councilor/.test(formsFnNow));
check("only the Coop Officer writes the officer's section",
      /if not has_role\('coop_officer'\) then new\.data := new\.data - 'officer'/.test(rls));
check("forms cannot be deleted", !/on application_forms for delete/.test(rls));
check("borrower never reads the officer's review, scorecard or CI", /forms_read[\s\S]{0,120}form_code in \('assessment','routing'\)/.test(rls));
check("borrower's saves are stripped of the officer section", /has_role\('msme_borrower'\) then new\.data := new\.data - 'officer'/.test(rls));

// The screen's edit rule and the database's must agree on the BI/CI checklist.
check("frontend: only app.ci edits the BI/CI checklist", /ci:\s*\["app\.ci"\]/.test(src));

console.log("\nForms as requirements (migration 006)\n");
check("the database refuses a status change with incomplete forms",
      /before update of status on loan_applications[\s\S]{0,120}application_requirements_gate/.test(rls));
check("approval needs the BI/CI recommendation and Kuwalipikado",
      /recommendation', ''\) <> 'approve'/.test(rls) && /qualified', ''\) <> 'yes'/.test(rls));
check("rejection is never gated", !/new\.status::text in \([^)]*'Rejected'/.test(rls));
check("frontend gates the same three stages",
      /to:"Under Verification"/.test(src) && /to:"Under CI"/.test(src) && /to:"Approved"/.test(src));

console.log("\nConsent and terms before review (migration 007)\n");
check("the database requires privacy consent before verification", /a->>'privacyConsent'/.test(rls));
check("the database requires the loan terms to be acknowledged", /a->>'termsAcknowledged'/.test(rls));
check("frontend asks for both", /missing\.push\("Pahintulot sa data privacy"\)/.test(src) && /termsAcknowledged/.test(src));

console.log("\nBorrower online accounts switch and assisted mode (migration 008)\n");
const m008 = fs.readFileSync(__dirname + "/migrations/008_borrower_account_switch.sql", "utf8");
const policyText = (name) => (rls.match(new RegExp(`create policy ${name}\\b[\\s\\S]*?;`, "g")) || []).pop() || "";
check("only the System Administrator changes system settings",
      /has_role\('super_admin'\)/.test(policyText("settings_super_update")) && rolesWith("settings.manage").join() === "super_admin");
check("a borrower resolves to no role while the switch is off",
      /function current_role_name\(\)[\s\S]{0,300}role <> 'msme_borrower' or borrower_accounts_enabled\(\)/.test(m008));
check("a borrower's own row is hidden while the switch is off",
      /borrower_accounts_enabled\(\)/.test(policyText("users_self_read")) && /status = 'Active'/.test(policyText("users_self_read")));
check("the switch never changes an account's status", !/update\s+users\s+set/i.test(m008));
check("every change to the setting is audited by the database",
      /create trigger t_system_settings_audit after update on system_settings/.test(m008));
check("staff cannot insert applications directly (assisted route only)",
      !/coop_officer|lgu_admin/.test(policyText("apps_borrower_submit")) && /encoded_on_behalf = false/.test(policyText("apps_borrower_submit")));
check("the assisted route refuses a submission without the thumbmarked form",
      /function create_assisted_application[\s\S]{0,900}storage_path[\s\S]{0,160}raise exception/.test(m008));
const dbEncoders = [...((m008.match(/function can_encode_on_behalf[\s\S]*?has_role\(([^)]*)\)/) || ["", ""])[1]).matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
check("who may encode on behalf matches the frontend (app.encode)",
      dbEncoders.length > 0 && JSON.stringify(dbEncoders) === JSON.stringify(rolesWith("app.encode").sort()),
      `database [${dbEncoders}] · frontend [${rolesWith("app.encode")}]`);
check("the System Administrator and borrowers cannot encode on behalf",
      !dbEncoders.includes("super_admin") && !dbEncoders.includes("msme_borrower"));
check("a thumbmarked form cannot be deleted", /doc_type <> 'Thumbmark Form'/.test(policyText("docs_delete")));
check("councilor still holds no decision, payment or settings capability",
      !roles.city_councilor.some((c) => /^app\.(verify|ci|forward|approve|reject|release|submit)$|^payment\.|^settings\./.test(c)));

console.log("\nBarangays (migration 009)\n");
const m009 = fs.readFileSync(__dirname + "/migrations/009_barangays.sql", "utf8");
const dbNames = [...(m009.match(/insert into barangays \(name, sort_order\) values([\s\S]*?)on conflict/) || ["", ""])[1].matchAll(/\('([^']+)',\s*\d+\)/g)].map((m) => m[1]);
const feNames = [...((src.match(/const BARANGAYS = \[(.*?)\];/s) || ["", ""])[1]).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
check("frontend and database hold the same barangay list",
      dbNames.length === 27 && JSON.stringify(dbNames) === JSON.stringify(feNames), `database ${dbNames.length} · frontend ${feNames.length}`);
const dbAlias = [...m009.matchAll(/\('(\w+)',\s*'([^']+)',\s*'[^']*'\)/g)].map((m) => `${m[1]}=${m[2]}`).sort();
const feAlias = [...((src.match(/const BARANGAY_ALIASES = \{(.*?)\};/s) || ["", ""])[1]).matchAll(/(\w+):"([^"]+)"/g)].map((m) => `${m[1]}=${m[2]}`).sort();
check("frontend and database accept the same variant spellings", dbAlias.length > 0 && JSON.stringify(dbAlias) === JSON.stringify(feAlias));
check("the database rejects a barangay that is not on the list",
      /create trigger t_application_barangay before insert or update of barangay, barangay_id on loan_applications/.test(m009));
check("existing text values are never overwritten by the migration",
      !/update loan_applications set barangay\s*=/.test(m009) && /barangay_review/.test(m009));
check("no validation copy of the list remains in the API", !/BARANGAYS/.test(fs.readFileSync(__dirname + "/src/middleware/validate.js", "utf8")));

console.log("\nRLS coverage\n");
// Tables from every migration, since 003 adds some of its own.
const tables = [...rlsFiles.join("\n").matchAll(/create table (?:if not exists )?(\w+)/g)].map((m) => m[1]);
const enabled = [...rls.matchAll(/alter table (\w+)\s+enable row level security/g)].map((m) => m[1]);
const missing = tables.filter((t) => !enabled.includes(t));
check(`${enabled.length}/${tables.length} tables have RLS enabled`, missing.length === 0,
      missing.length ? `missing: ${missing}` : "");

console.log(`\n${failures ? failures + " check(s) failed" : "all checks passed"}`);
process.exit(failures ? 1 : 0);
