"use strict";
/**
 * Diagnoses DATABASE_URL without printing the password.
 *
 * "password authentication failed" has several causes that look identical from
 * the outside — a placeholder never replaced, a stray space, quotes around the
 * value, a special character breaking the URL, or a username that does not
 * match the host style. This reports which one applies.
 */
require("dotenv").config();

const raw = process.env.DATABASE_URL;
console.log("\nDATABASE_URL check\n");

if (!raw) {
  console.log("  MISSING — no DATABASE_URL in .env");
  process.exit(1);
}

const problems = [];

if (/^["']|["']$/.test(raw)) problems.push("wrapped in quotes — remove them, .env needs bare values");
if (raw !== raw.trim())      problems.push("leading or trailing whitespace");
if (!raw.startsWith("postgresql://") && !raw.startsWith("postgres://"))
  problems.push("does not start with postgresql://");

let u;
try { u = new URL(raw.trim()); }
catch { console.log("  UNPARSEABLE — the URL is malformed\n"); process.exit(1); }

const pw = decodeURIComponent(u.password || "");
const host = u.hostname;
const user = u.username;

// A pooler host needs postgres.PROJECTREF; a direct host needs plain postgres.
// Mixing them authenticates as a user that does not exist on that endpoint.
const isPooler = /pooler\.supabase\.com$/.test(host);
const isDirect = /^db\..*\.supabase\.co$/.test(host);
if (isPooler && !user.includes(".")) problems.push(`pooler host needs a username like postgres.PROJECTREF, got "${user}"`);
if (isDirect && user.includes("."))  problems.push(`direct host needs username "postgres", got "${user}"`);

if (/\[.*\]/.test(pw))            problems.push("password still contains [BRACKETS] — the placeholder was not replaced");
if (/YOUR.?PASSWORD/i.test(pw))   problems.push("password is still the literal placeholder text");
if (pw !== pw.trim())             problems.push("password has leading or trailing whitespace");
if (!pw)                          problems.push("no password in the URL at all");

const special = [...new Set(pw.split("").filter((c) => "@:/#?&%[] ".includes(c)))];
if (special.length) {
  problems.push(`password contains ${special.map((c) => `"${c}"`).join(", ")} — these break URL parsing unless percent-encoded`);
}

console.log(`  host      ${host}`);
console.log(`  port      ${u.port || "(none)"}`);
console.log(`  database  ${u.pathname.replace(/^\//, "") || "(none)"}`);
console.log(`  username  ${user}`);
console.log(`  endpoint  ${isPooler ? "pooler" : isDirect ? "direct" : "unrecognised"}`);
console.log(`  password  ${pw.length} characters, first "${pw[0] ?? ""}" last "${pw[pw.length - 1] ?? ""}"`);
console.log();

if (problems.length) {
  console.log("  PROBLEMS FOUND:");
  problems.forEach((p) => console.log(`    - ${p}`));
  console.log();
} else {
  console.log("  The URL is well formed. If authentication still fails, the password");
  console.log("  itself is wrong — reset it in Supabase and paste the new one.\n");
}
