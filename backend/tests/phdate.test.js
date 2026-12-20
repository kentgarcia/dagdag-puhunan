"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { phToday } = require("../src/lib/phdate");
test("the server's 'today' is the Philippine date", () => {
  assert.strictEqual(phToday(new Date("2026-11-24T23:30:00Z")), "2026-11-25");   // 7:30 AM in Manila
  assert.strictEqual(phToday(new Date("2026-11-25T15:59:00Z")), "2026-11-25");   // 11:59 PM in Manila
  assert.strictEqual(phToday(new Date("2026-11-25T16:00:00Z")), "2026-11-26");   // midnight in Manila
});
