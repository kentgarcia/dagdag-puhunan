"use strict";
/** The "I am not a robot" check: a solved challenge passes once, and nothing else does. */
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.CAPTCHA_HMAC_KEY = "test-key-0123456789-abcdefghij";
delete process.env.CAPTCHA_DISABLED;
const captcha = require("../src/lib/captcha");
const lib = require("altcha-lib");
const { deriveKey } = require("altcha-lib/algorithms/pbkdf2");

const tokenOf = (challenge, solution) => Buffer.from(JSON.stringify({ challenge, solution })).toString("base64");
async function solved(opts = {}) {
  const challenge = await lib.createChallenge({
    algorithm: "PBKDF2/SHA-256", cost: 200, keyPrefix: "0", deriveKey,
    hmacSignatureSecret: opts.secret || process.env.CAPTCHA_HMAC_KEY,
    expiresAt: opts.expiresAt ?? Math.floor(Date.now() / 1000) + 60,
  });
  const solution = await lib.solveChallenge({ challenge, deriveKey });
  return { challenge, solution };
}
const run = (body) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
  captcha.requireCaptcha({ body }, res, () => resolve({ status: "next" }));
});

test.beforeEach(() => captcha.resetUsed());

test("the server's own challenge, solved, passes once", async () => {
  const ch = await captcha.newChallenge();
  assert.equal(ch.parameters.algorithm, "PBKDF2/SHA-256");
  const sol = await lib.solveChallenge({ challenge: ch, deriveKey });
  const tok = tokenOf(ch, sol);
  assert.deepEqual(await captcha.verify(tok), { ok: true });
});

test("the same answer cannot be used twice", async () => {
  const { challenge, solution } = await solved();
  const tok = tokenOf(challenge, solution);
  assert.equal((await captcha.verify(tok)).ok, true);
  assert.deepEqual(await captcha.verify(tok), { ok: false, reason: "replayed" });
});

test("a challenge signed with another key is refused", async () => {
  const { challenge, solution } = await solved({ secret: "some-other-secret-0123456789" });
  assert.equal((await captcha.verify(tokenOf(challenge, solution))).ok, false);
});

test("a wrong answer is refused", async () => {
  const { challenge, solution } = await solved();
  const bad = { ...solution, counter: solution.counter + 1 };
  assert.equal((await captcha.verify(tokenOf(challenge, bad))).ok, false);
});

test("an altered challenge is refused", async () => {
  const { challenge, solution } = await solved();
  const forged = { ...challenge, parameters: { ...challenge.parameters, keyPrefix: "" } };
  assert.equal((await captcha.verify(tokenOf(forged, solution))).ok, false);
});

test("an expired challenge is refused", async () => {
  const { challenge, solution } = await solved({ expiresAt: Math.floor(Date.now() / 1000) - 5 });
  assert.deepEqual(await captcha.verify(tokenOf(challenge, solution)), { ok: false, reason: "expired" });
});

test("missing, empty and garbage answers are refused", async () => {
  for (const t of [undefined, null, "", "abc", "x".repeat(40), 42, {}, "x".repeat(5000)])
    assert.equal((await captcha.verify(t)).ok, false);
});

test("middleware: no answer gets a plain message and 400", async () => {
  const r = await run({});
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "captcha_missing");
  assert.match(r.body.error, /not a robot/i);
});

test("middleware: a good answer goes through, a reused one does not", async () => {
  const { challenge, solution } = await solved();
  const tok = tokenOf(challenge, solution);
  assert.equal((await run({ captcha: tok })).status, "next");
  assert.equal((await run({ captcha: tok })).status, 400);
});

test("middleware: switched off by CAPTCHA_DISABLED=1", async () => {
  process.env.CAPTCHA_DISABLED = "1";
  try { assert.equal((await run({})).status, "next"); }
  finally { delete process.env.CAPTCHA_DISABLED; }
});

test("in production with no key the form is refused, not waved through", async () => {
  const keep = { k: process.env.CAPTCHA_HMAC_KEY, n: process.env.NODE_ENV };
  delete process.env.CAPTCHA_HMAC_KEY; process.env.NODE_ENV = "production";
  try {
    const r = await run({ captcha: "x".repeat(40) });
    assert.equal(r.status, 503);
    assert.equal(captcha.configured(), false);
  } finally { process.env.CAPTCHA_HMAC_KEY = keep.k; process.env.NODE_ENV = keep.n; }
});

test("the PIN step: a pass from the password step lets the same username through", async () => {
  const pass = captcha.issuePass("Jose.Reyes");
  assert.ok(pass);
  const call = (path, body) => new Promise((resolve) => {
    const res = { status(c) { this.c = c; return this; }, json(b) { resolve({ status: this.c, body: b }); } };
    captcha.requireCaptcha({ path, body }, res, () => resolve({ status: "next" }));
  });
  assert.equal((await call("/sign-in", { identifier: "jose.reyes", human_pass: pass })).status, "next");
  // another username, a changed pass, an old pass, and the wrong route all fail
  assert.equal((await call("/sign-in", { identifier: "someone.else", human_pass: pass })).status, 400);
  assert.equal((await call("/sign-in", { identifier: "jose.reyes", human_pass: pass.replace(/.$/, c => (c === "0" ? "1" : "0")) })).status, 400);
  assert.equal(captcha.passOk("jose.reyes", `${Math.floor(Date.now() / 1000) - 10}.${"a".repeat(64)}`), false);
  assert.equal((await call("/register", { identifier: "jose.reyes", human_pass: pass })).status, 400);
});
