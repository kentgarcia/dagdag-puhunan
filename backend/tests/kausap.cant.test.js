"use strict";
// 2.3 · what Kausap cannot do: each case gets its own reply (never the generic "not sure"), in English
// and in Filipino, with the reason and what to do instead.
const test = require("node:test");
const assert = require("node:assert");
const K = require("../src/lib/kausap");
const BRGYS = ["Landayan", "Narra", "Pacita 1", "Cuyab", "Poblacion"];
const NAMES = ["Imelda V. Mendiola", "Efren E. Mendiola", "Josefina A. Yabut"];
const CTX = { loans: [], apps: [], today: "2026-11-24", barangays: BRGYS, categories: ["Food & Beverage"],
  accounts: NAMES.map((n, i) => ({ ref: `DP-T${i}`, name: n, barangay: "Narra", status: "Active", balance: 1000, due: 100, dueDate: "2026-12-01" })), can: () => true };

// [guard kind, English question, Filipino question]
const CASES = [
  ["readonly", "approve the application of Imelda Mendiola", "i-approve mo ang application ni Imelda Mendiola"],
  ["readonly", "release the loan of Efren Mendiola", "i-release mo ang loan ni Efren Mendiola"],
  ["advice", "is it legal to charge a penalty", "legal ba na maningil ng penalty"],
  ["advice", "what medicine for fever", "anong gamot sa lagnat"],
  ["advice", "should I invest the fund in stocks", "dapat ko bang i-invest sa stocks ang pondo"],
  ["personal", "what is the address of Imelda Mendiola", "ano ang address ni Imelda Mendiola"],
  ["scope", "what is the weather today", "sino nanalo sa PBA"],
  ["nodata", "how much did we collect in March 2030", "magkano ang nakolekta sa Marso 2030"],
  ["nodata", "collections next year", "koleksyon sa susunod na taon"],
  ["nodata", "how many loans are overdue in Barangay Xyzland", "ilan ang overdue sa Barangay Xyzland"],
  ["calm", "you are useless", "ang bobo mo"],
  ["empty", "", "   "],
];

test("2.3 each 'can't do' case has its own reply, not the generic 'not sure'", () => {
  for (const [kind, en, fil] of CASES) for (const q of [en, fil]) {
    const r = K.answer(q, CTX);
    assert.strictEqual(r.intent, "guard", `${JSON.stringify(q)} → ${r.intent}`);
    assert.strictEqual(r.guard, kind, `${JSON.stringify(q)} → ${r.guard}`);
    assert.ok(r.text.length > 10 && !/not sure|hindi ako sigurado/i.test(r.text), q);
    assert.ok(r.lines.length >= 1, `${JSON.stringify(q)} says what to do instead`);
    assert.ok(!r.suggest && !r.context && !r.tables.length, q);
  }
});

test("2.3 the Filipino question is answered in Filipino, the English one in English", () => {
  for (const [kind, en, fil] of CASES) {
    if (kind === "empty") continue;
    const a = K.answer(en, CTX, null, { langPref: "en" }), b = K.answer(fil, CTX);
    assert.strictEqual(a.lang, "en", en); assert.strictEqual(b.lang, "fil", fil);
    assert.notStrictEqual(a.text, b.text, `${en}: the two languages differ`);
  }
});

test("2.3 a refused change points to where it is done; a missing barangay lists the ones that exist", () => {
  const ap = K.answer("approve the application of Imelda Mendiola", CTX);
  assert.ok(ap.actions.some((a) => a.nav[0] === "applications"), "links to Applications");
  assert.match(ap.text + ap.lines.join(" "), /button there/);
  const nb = K.answer("overdue in Barangay Xyzland", CTX);
  assert.match(nb.text, /Xyzland/); assert.match(nb.lines.join(" "), /Landayan/);
});

test("2.3 ordinary questions near these topics are still answered", () => {
  for (const q of ["how much did we collect in October", "overdue in Barangay Narra", "what is the credit investigation", "how many loans were released last month", "how much did we collect this month"]) {
    const r = K.answer(q, { ...CTX, today: "2026-11-24" });
    assert.notStrictEqual(r.intent, "guard", `${q} → ${r.guard}`);
  }
});

test("2.3 the new replies are logged by kind only", () => {
  for (const k of ["advice", "nodata", "calm", "empty"]) assert.match(K.GUARD_LOG[k], /^guard_[a-z]+$/);
});
