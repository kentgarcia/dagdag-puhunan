"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseNotebook, linesFromVision } = require("../src/lib/notebook");

const L = (text, confidence = 0.95) => ({ text, confidence });

test("reads day and amount from the usual ways vendors write a line", () => {
  const r = parseNotebook([L("Nov 3 ..... 1,250"), L("4 - P980"), L("5/11  ₱1,100.50"), L("Lunes 6   850"), L("Nobyembre 7: Php 1200")]);
  assert.deepEqual(r.entries.map((e) => e.amount), [1250, 980, 1100.5, 850, 1200]);
  assert.deepEqual(r.entries.map((e) => e.day), [3, 4, 5, null, 7]);
  assert.equal(r.total, 5380.5);
});

test("a dash with spaces separates the day from the amount, not a date", () => {
  const r = parseNotebook([L("1 - 1,200"), L("2 -900"), L("12/11 650")]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [[1, 1200], [2, 900], [12, 650]]);
});

test("the borrower's own total is compared, not added", () => {
  const r = parseNotebook([L("1 - 1000"), L("2 - 1500"), L("TOTAL 2,600")]);
  assert.equal(r.total, 2500);
  assert.equal(r.writtenTotal, 2600);
  assert.equal(r.mismatch, true);
  const ok = parseNotebook([L("1 - 1000"), L("2 - 1500"), L("Kabuuan: 2,500")]);
  assert.equal(ok.mismatch, false);
});

test("headings, blank lines and day numbers alone are skipped", () => {
  const r = parseNotebook([L("BENTA - NOBYEMBRE"), L(""), L("Nov 3"), L("12"), L("3 - 700")]);
  assert.equal(r.entries.length, 1);
  assert.equal(r.total, 700);
});

test("low-confidence lines are marked for a person to check", () => {
  const r = parseNotebook([L("1 - 1000", 0.97), L("2 - 1300", 0.62)]);
  assert.deepEqual(r.entries.map((e) => e.check), [false, true]);
  assert.equal(r.toCheck, 1);
});

test("Vision words are grouped into lines with their confidence", () => {
  const sym = (t, c, brk) => ({ text: t, confidence: c, property: brk ? { detectedBreak: { type: brk } } : undefined });
  const ann = { pages: [{ blocks: [{ paragraphs: [{ words: [
    { symbols: [sym("3", 0.9, "SPACE")] }, { symbols: [sym("-", 0.9, "SPACE")] }, { symbols: [sym("9", 0.8), sym("0", 0.8), sym("0", 0.8, "LINE_BREAK")] },
    { symbols: [sym("4", 0.99, "SPACE")] }, { symbols: [sym("5", 0.99), sym("0", 0.99), sym("0", 0.99, "EOL_SURE_SPACE")] },
  ] }] }] }] };
  const lines = linesFromVision(ann);
  assert.deepEqual(lines.map((l) => l.text), ["3 - 900", "4 500"]);
  const r = parseNotebook(lines);
  assert.equal(r.total, 1400);
  assert.equal(r.entries[0].check, true);
});
