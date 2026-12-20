"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { REJECT_REASONS, rejectRemarks } = require("../src/lib/reject");

test("a rejection needs a reason from the list", () => {
  assert.strictEqual(rejectRemarks({}).ok, false);
  assert.strictEqual(rejectRemarks({ reason: "Too poor" }).ok, false);
  assert.deepStrictEqual(rejectRemarks({ reason: REJECT_REASONS[0] }).remarks, "Incomplete supporting documents");
});
test("the note is added after the reason, trimmed", () => {
  assert.strictEqual(rejectRemarks({ reason: "Incomplete supporting documents", note: "  no Certificate   of Indigency " }).remarks,
    "Incomplete supporting documents — no Certificate of Indigency");
});
test("Other needs a written note, and long notes are refused", () => {
  assert.strictEqual(rejectRemarks({ reason: "Other" }).ok, false);
  assert.strictEqual(rejectRemarks({ reason: "Other", note: "Moved out of the city" }).remarks, "Moved out of the city");
  assert.strictEqual(rejectRemarks({ reason: "Other", note: "x".repeat(241) }).ok, false);
});
