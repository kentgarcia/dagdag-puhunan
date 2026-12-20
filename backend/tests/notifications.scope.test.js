"use strict";
// N1 (28 Nov): a borrower never reads staff broadcasts (null user_id).
const test = require("node:test");
const assert = require("node:assert");
const { readScope } = require("../src/lib/notifyScope");

test("staff read their own notices and staff broadcasts", () => {
  for (const role of ["lgu_admin", "coop_officer", "city_councilor", "super_admin"]) {
    assert.strictEqual(readScope({ id: 7, role }), "user_id.is.null,user_id.eq.7");
  }
});
test("a borrower reads only notices addressed to them", () => {
  assert.strictEqual(readScope({ id: 42, role: "msme_borrower" }), "user_id.eq.42");
  assert.ok(!readScope({ id: "a1b2-c3", role: "msme_borrower" }).includes("is.null"));
});
test("no user, or an id that could change the filter, is refused", () => {
  assert.throws(() => readScope(null));
  assert.throws(() => readScope({ role: "msme_borrower" }));
  assert.throws(() => readScope({ id: "5),user_id.is.null", role: "msme_borrower" }));
});
