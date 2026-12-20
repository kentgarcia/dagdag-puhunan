// P-A (020): staff sign-in PIN — rules, hashing and the wrong-PIN lock.
const test = require("node:test");
const assert = require("node:assert");
const P = require("../src/lib/pin");

test("PIN rule: any 6 digits (26 Nov: the easy-to-guess refusals were removed on request)", () => {
  for (const ok of ["482915", "456789", "123456", "121212", "111111", "091320", "000000"]) assert.strictEqual(P.problem(ok), null, ok);
  for (const bad of ["12345", "1234567", "12a456", "", null]) assert.match(P.problem(bad), /exactly 6 digits/);
});

test("every role uses a PIN, borrowers included (F4)", () => {
  for (const role of ["lgu_admin", "coop_officer", "city_councilor", "super_admin", "msme_borrower"]) assert.ok(P.needsPin({ role }));
  assert.ok(!P.needsPin({ role: "unknown" }) && !P.needsPin(null));
});

test("the PIN is stored as a salted scrypt hash and checked in constant time", async () => {
  const a = await P.hash("482915"), b = await P.hash("482915");
  assert.match(a, /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.notStrictEqual(a, b, "each hash has its own salt");
  assert.ok(!a.includes("482915"));
  assert.ok(await P.verify("482915", a));
  assert.ok(!(await P.verify("482916", a)));
  assert.ok(!(await P.verify("482915", "not-a-hash")));
});

test("five wrong PINs lock for 15 minutes; a right PIN clears the count", async () => {
  const row = { pin_hash: await P.hash("482915"), failed_count: 0, locked_until: null };
  const now = Date.parse("2026-11-25T08:00:00Z");
  for (let i = 1; i <= 4; i++) {
    const r = await P.check(row, "000001", now);
    assert.strictEqual(r.status, 401); assert.strictEqual(r.triesLeft, 5 - i);
    Object.assign(row, r.update);
  }
  const r5 = await P.check(row, "000001", now);
  assert.strictEqual(r5.status, 423); assert.ok(r5.locked);
  Object.assign(row, r5.update);
  assert.strictEqual(Date.parse(row.locked_until) - now, 15 * 60000);
  const during = await P.check(row, "482915", now + 60000);
  assert.ok(!during.ok && during.status === 423, "even the right PIN waits out the lock");
  assert.strictEqual(during.update, null);
  assert.match(during.error, /14 minutes/);
  const after = await P.check(row, "482915", now + 15 * 60000 + 1);
  assert.ok(after.ok); assert.deepStrictEqual(after.update, { failed_count: 0, locked_until: null });
});
