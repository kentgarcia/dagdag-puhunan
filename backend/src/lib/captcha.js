"use strict";
/**
 * "Are you a person?" check for the sign-in, registration and recovery forms.
 *
 * ALTCHA, run by us: there is no outside service and nothing is sent to anyone.
 * The server hands out a small proof-of-work challenge (GET /api/captcha/challenge),
 * the visitor's own browser solves it when they tick the box (a fraction of a
 * second, no pictures or puzzles), and the form sends the answer back with the
 * request. The server checks its own signature and the work, then lets the
 * request through. The secret is CAPTCHA_HMAC_KEY in the server's environment.
 *
 * What it is and is not: it makes automated guessing cost time on every try and
 * stops the lazy script. It does not replace the sign-in limits or the PIN.
 *
 * A challenge can be used once. Used challenges are recorded in this server's memory
 * and also in the shared rate-limit table (migration 023), so a host that runs several
 * copies of the API refuses a replay on any copy. Without the table, only the memory
 * record applies, and a challenge could be replayed once per copy within its two minutes.
 */
let lib = null, pbkdf2 = null;
// Loaded on first use; the plain require() strings let the Vercel bundler find the package.
function load() {
  if (!lib) { lib = require("altcha-lib"); pbkdf2 = require("altcha-lib/algorithms/pbkdf2"); }
  return { lib, deriveKey: pbkdf2.deriveKey };
}

const ALGORITHM = "PBKDF2/SHA-256";
const TTL_SECONDS = 120;
const COST = Math.min(20000, Math.max(100, Number(process.env.CAPTCHA_COST) || 1000));
// Two hex digits: about 256 tries on average, each one a PBKDF2 of COST rounds.
const KEY_PREFIX = /^[0-9a-f]{2,3}$/i.test(process.env.CAPTCHA_PREFIX || "") ? process.env.CAPTCHA_PREFIX.toLowerCase() : "00";

const isProduction = () => process.env.NODE_ENV === "production";
const disabled = () => process.env.CAPTCHA_DISABLED === "1";

let devKey = null;
function secret() {
  const k = String(process.env.CAPTCHA_HMAC_KEY || "").trim();
  if (k.length >= 16) return k;
  if (isProduction()) return null;
  // Local work needs no setup: a throw-away key that lives as long as the process.
  if (!devKey) { devKey = require("crypto").randomBytes(32).toString("hex"); }
  return devKey;
}

/** True when the check is on and has a key to work with. */
const configured = () => !disabled() && !!secret();

let used = null;
let sharedUsed = null;   // the database-backed record, shared by all server copies
function usedStore() {
  if (!used) { const { lib: l } = load(); used = new l.CappedMap({ maxSize: 20000 }); }
  return used;
}
/** For tests: forget every challenge that has been used. */
const resetUsed = () => { used = null; };

async function newChallenge() {
  const { lib: l, deriveKey } = load();
  const key = secret();
  if (!key) throw Object.assign(new Error("The human check is not set up on this server."), { status: 503 });
  return l.createChallenge({
    algorithm: ALGORITHM, cost: COST, keyPrefix: KEY_PREFIX, deriveKey,
    hmacSignatureSecret: key,
    expiresAt: Math.floor(Date.now() / 1000) + TTL_SECONDS,
  });
}

/** token is what the widget sends: base64 of { challenge, solution }. */
async function verify(token) {
  const key = secret();
  if (!key) return { ok: false, reason: "not_configured" };
  if (typeof token !== "string" || token.length < 20 || token.length > 4000) return { ok: false, reason: "missing" };
  let payload;
  try { payload = JSON.parse(Buffer.from(token, "base64").toString("utf8")); } catch { return { ok: false, reason: "malformed" }; }
  const ch = payload && payload.challenge, sol = payload && payload.solution;
  if (!ch || !ch.parameters || !ch.signature || !sol) return { ok: false, reason: "malformed" };
  // The widget could be handed a challenge from somewhere else; ours always use these.
  if (ch.parameters.algorithm !== ALGORITHM) return { ok: false, reason: "malformed" };

  const { lib: l, deriveKey } = load();
  let result;
  try {
    result = await l.verifySolution({ challenge: ch, solution: sol, deriveKey, hmacSignatureSecret: key });
  } catch { return { ok: false, reason: "malformed" }; }
  if (result.expired) return { ok: false, reason: "expired" };
  if (!result.verified) return { ok: false, reason: "invalid" };
  // Single use. The signature is unique to the challenge.
  if (!usedStore().setIfAbsent(ch.signature, Date.now())) return { ok: false, reason: "replayed" };
  // The same check across every server copy: the first use of this signature counts 1, a replay
  // on another copy counts 2 or more. (If the shared store is down, this copy's memory still holds.)
  if (process.env.SUPABASE_URL) {
    const { SharedStore } = require("./limiterStore");
    sharedUsed = sharedUsed || (() => { const st = new SharedStore("captcha-used"); st.init({ windowMs: (TTL_SECONDS + 60) * 1000 }); return st; })();
    const { totalHits } = await sharedUsed.increment(ch.signature);
    if (totalHits > 1) return { ok: false, reason: "replayed" };
  }
  return { ok: true };
}

// ── The pass for the PIN step ────────────────────────────────────────────────
// A staff sign-in is two requests: the password, then the password again with
// the PIN. One tick should cover both, so a correct password is answered with a
// pass bound to that username and good for five minutes. The PIN step sends the
// pass instead of a second answer. Wrong PINs are still counted and locked by
// the sign-in limiter.
const PASS_SECONDS = 300;
const norm = (id) => String(id || "").trim().toLowerCase();
const passSig = (identifier, exp) =>
  require("crypto").createHmac("sha256", secret() || "").update(`pass|${norm(identifier)}|${exp}`).digest("hex");
function issuePass(identifier) {
  if (disabled() || !secret()) return undefined;
  const exp = Math.floor(Date.now() / 1000) + PASS_SECONDS;
  return `${exp}.${passSig(identifier, exp)}`;
}
function passOk(identifier, pass) {
  if (typeof pass !== "string" || !secret()) return false;
  const [exp, sig] = pass.split(".");
  if (!/^\d{9,12}$/.test(exp || "") || !/^[0-9a-f]{64}$/.test(sig || "")) return false;
  if (Number(exp) < Math.floor(Date.now() / 1000)) return false;
  const want = Buffer.from(passSig(identifier, exp), "hex"), got = Buffer.from(sig, "hex");
  return want.length === got.length && require("crypto").timingSafeEqual(want, got);
}

const MESSAGES = {
  missing: "Please tick “I am not a robot” first.",
  expired: "The check ran out of time. Tick the box again.",
  replayed: "That check was already used. Tick the box again.",
  invalid: "The check did not pass. Tick the box again.",
  malformed: "The check did not pass. Tick the box again.",
  not_configured: "Sign-in is not available right now. The human check is not set up on the server.",
};

/** Express middleware: let the request through only with a valid, unused answer. */
function requireCaptcha(req, res, next) {
  if (disabled()) return next();
  // Sign-in only: the PIN step may carry the pass its password step was given.
  if (req.path === "/sign-in" && passOk(req.body && req.body.identifier, req.body && req.body.human_pass)) return next();
  verify(req.body && req.body.captcha).then((r) => {
    if (r.ok) return next();
    const status = r.reason === "not_configured" ? 503 : 400;
    return res.status(status).json({ error: MESSAGES[r.reason] || MESSAGES.invalid, code: "captcha_" + r.reason });
  }).catch(next);
}

module.exports = { newChallenge, verify, requireCaptcha, issuePass, passOk, configured, disabled, resetUsed, TTL_SECONDS, COST };
