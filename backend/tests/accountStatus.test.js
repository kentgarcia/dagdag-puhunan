"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { DEACTIVATE_REASONS, REACTIVATE_REASONS, statusChange } = require("../src/lib/accountStatus");

test("deactivating needs a listed reason and an explanation of 10+ characters", () => {
  assert.strictEqual(statusChange({ to: "Inactive" }).ok, false);
  assert.strictEqual(statusChange({ to: "Inactive", reason: "Because I said so", note: "long enough text" }).ok, false);
  assert.strictEqual(statusChange({ to: "Inactive", reason: "Duplicate account", note: "dup" }).ok, false);
  const r = statusChange({ to: "Inactive", reason: "Duplicate account", note: "  Same person as   SP-2026-000016 " });
  assert.deepStrictEqual([r.ok, r.text], [true, "Duplicate account — Same person as SP-2026-000016"]);
});
test("reactivating has its own list and is documented the same way", () => {
  assert.strictEqual(statusChange({ to: "Active", reason: "Duplicate account", note: "restoring the account" }).ok, false);
  assert.strictEqual(statusChange({ to: "Active", reason: REACTIVATE_REASONS[0], note: "short" }).ok, false);
  assert.strictEqual(statusChange({ to: "Active", reason: REACTIVATE_REASONS[2], note: "Wrong account was selected" }).ok, true);
});
test("unknown targets and over-long explanations are refused", () => {
  assert.strictEqual(statusChange({ to: "Deleted", reason: DEACTIVATE_REASONS[0], note: "x".repeat(20) }).ok, false);
  assert.strictEqual(statusChange({ to: "Inactive", reason: DEACTIVATE_REASONS[0], note: "x".repeat(301) }).ok, false);
});
