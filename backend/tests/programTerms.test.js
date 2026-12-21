"use strict";
// R10 · the program's loan terms live in one place; the front end carries a verbatim copy; the late-payment
// sentence applicants read is the rule the penalty is computed with; no screen types the zero by hand.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { PROGRAM_TERMS, termsText, penaltyAmount, penaltyWeeks, penaltySentence, penaltyReasonText } = require("../src/lib/programTerms");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const BLOCK = /\/\/ <program-terms>[\s\S]*?\/\/ <\/program-terms>/;

test("R10 the front end carries the same terms code as the API, byte for byte", () => {
  const api = read("backend/src/lib/programTerms.js").match(BLOCK);
  const ui = read("src/dagdagpuhunan-system.jsx").match(BLOCK);
  assert.ok(api && ui, "both files have the <program-terms> block");
  assert.equal(ui[0], api[0], "edit both copies together");
});

test("R10 the decided rule: 2% a week on the unpaid part of a missed instalment, no grace, no cap", () => {
  assert.deepEqual(PROGRAM_TERMS.penalty, { ratePerWeekPct: 2, graceDays: 0, capPct: null });
  assert.equal(PROGRAM_TERMS.interestRatePct, 0);
  assert.equal(PROGRAM_TERMS.collateral, "none");
  assert.equal(PROGRAM_TERMS.serviceFeePesos, 0);
});

test("R10 penalty amounts are the same as before the rule moved here (a week starts the day after the due date)", () => {
  // The earlier code: weeks = ceil(days / 7), penalty = round2(unpaid * 0.02 * weeks).
  const old = (unpaid, days) => Math.round(unpaid * 0.02 * Math.ceil(days / 7) * 100) / 100;
  for (const unpaid of [1, 333.33, 1000, 1666.67, 4166.66, 50000]) for (const days of [1, 6, 7, 8, 14, 15, 30, 91, 400]) {
    assert.equal(penaltyAmount(unpaid, days), old(unpaid, days), `${unpaid} / ${days} days`);
  }
  assert.equal(penaltyAmount(1000, 1), 20);
  assert.equal(penaltyAmount(1000, 7), 20, "7 days late is still the first week");
  assert.equal(penaltyAmount(1000, 8), 40);
  assert.equal(penaltyAmount(1000, 0), 0, "not late, no penalty");
  assert.equal(penaltyWeeks(15), 3);
});

test("R10 the sentence and the computation share their numbers: a grace period or cap in the terms changes both", () => {
  const terms = { ...PROGRAM_TERMS, penalty: { ratePerWeekPct: 3, graceDays: 3, capPct: 20 } };
  assert.equal(penaltyWeeks(3, terms), 0, "inside the grace period");
  assert.equal(penaltyWeeks(4, terms), 1, "one day past it is the first week");
  assert.equal(penaltyAmount(1000, 11, terms), 60, "8 days past the grace period is 2 weeks at 3%");
  assert.equal(penaltyAmount(1000, 400, terms), 200, "capped at 20% of the unpaid part");
  const en = penaltySentence("en", terms), fil = penaltySentence("fil", terms);
  for (const sentence of [en, fil]) {
    assert.match(sentence, /3%/); assert.match(sentence, /20%/); assert.match(sentence, /\b3\b/);
  }
  assert.match(en, /3-day grace period/);
  assert.match(fil, /3 araw na palugit/);
});

test("R10 the sentence applicants read, in both languages, states the rule in use", () => {
  const en = penaltySentence("en"), fil = penaltySentence("fil");
  assert.match(en, /2% of the unpaid part of that instalment/);
  assert.match(en, /never charged on the remaining balance and is not compounded/);
  assert.match(en, /one day late counts as one week/);
  assert.doesNotMatch(en, /grace/i);
  assert.match(fil, /2%/); assert.match(fil, /natitirang balanse/); assert.match(fil, /isang araw na huli/);
  assert.equal(penaltyReasonText(2, 3), "2% per week on 2 missed instalments (3 weeks overdue in all)");
  assert.equal(penaltyReasonText(1, 1), "2% per week on 1 missed instalment (1 week overdue in all)");
});

test("R10 the explainer has four blocks in each language and says the policy reference is pending until it is given", () => {
  for (const lang of ["en", "fil"]) {
    const x = termsText.whyZero(lang, { loanMin: 2000, loanMax: 50000 });
    assert.deepEqual(x.blocks.map((b) => b.id), ["pay", "interest", "collateral", "late"]);
    assert.ok(x.pending, "no reference yet, so the wording is said to be pending");
    assert.equal(x.reference, null);
    assert.ok(x.blocks.every((b) => b.heading && b.body.length && b.body.every((t) => t.length > 20)));
    assert.match(x.blocks[2].body.join(" "), /2,000/); assert.match(x.blocks[2].body.join(" "), /50,000/);
    assert.ok(x.blocks[0].body.includes(penaltySentence(lang)), "the rule shown is the rule in use");
  }
  const given = termsText.whyZero("en", {}, { ...PROGRAM_TERMS, basis: { reference: "City Ordinance No. 123, s. 2026", effectiveDate: "2026-01-02" } });
  assert.equal(given.pending, null);
  assert.equal(given.reference, "City Ordinance No. 123, s. 2026 (2026-01-02)");
  // No citation is invented: nothing in the shipped wording looks like an ordinance or resolution number.
  const all = JSON.stringify(termsText.whyZero("en")) + JSON.stringify(termsText.whyZero("fil"));
  assert.doesNotMatch(all, /ordinance|resolution|republic act|ra \d|s\. 20\d\d/i);
});

test("R10 the schedule and receipt line states the zeros with a reason", () => {
  assert.equal(termsText.chargesLine("en"), "Interest ₱0.00 (0%, program policy) · Collateral: none required");
  assert.match(termsText.chargesLine("fil"), /Interes ₱0\.00 \(0%, patakaran ng programa\)/);
  assert.equal(termsText.interestPct(), "0%");
});

// R10-A1: nobody types the zero by hand. Comments are skipped; the program's own name ("Zero-Interest MSME
// Loan Program") and the two brand lines below are the only places the words appear outside programTerms.
const BRAND_LINES = ['<div className="sb-brand-2">ZERO INTEREST</div>', "Dagdag Puhunan · Zero Interest · "];
const FORBIDDEN = [/zero interest/i, /walang interes/i, /no interest/i, /\b0\s?%[^;{}]{0,24}interest/i, /interest[^;{}]{0,24}\b0\s?%/i, /no collateral/i, /walang kolateral/i, /collateral: none/i];
const strip = (line) => line.replace(/\{\/\*.*?\*\/\}/g, "").replace(/\/\*.*?\*\//g, "").replace(/(^|\s)\/\/.*$/, "");

function stray(file, { skipBlock = false } = {}) {
  let text = read(file);
  if (skipBlock) text = text.replace(BLOCK, (m) => m.replace(/[^\n]/g, ""));   // keep the line numbers
  const out = [];
  text.split("\n").forEach((raw, i) => {
    const line = strip(raw);
    if (/^\s*\*/.test(raw) || !line.trim()) return;
    if (/^\s*const BANK = \[\[/.test(raw)) return;   // Kausap's training questions: what people type, not wording the programme shows
    if (BRAND_LINES.some((b) => line.includes(b))) return;
    const hit = FORBIDDEN.find((re) => re.test(line));
    if (hit) out.push(`${file}:${i + 1}: ${raw.trim().slice(0, 110)}`);
  });
  return out;
}

test("R10-A1 no zero interest, no-collateral or 0% wording is typed outside the terms code", () => {
  const found = [
    ...stray("src/dagdagpuhunan-system.jsx", { skipBlock: true }),
    ...fs.readdirSync(path.join(ROOT, "backend/src/routes")).filter((f) => f.endsWith(".js")).flatMap((f) => stray(`backend/src/routes/${f}`)),
    ...fs.readdirSync(path.join(ROOT, "backend/src/lib")).filter((f) => f.endsWith(".js") && f !== "programTerms.js" && f !== "kausapBank.js").flatMap((f) => stray(`backend/src/lib/${f}`)),
  ];
  assert.deepEqual(found, [], "move this wording into PROGRAM_TERMS / termsText:\n" + found.join("\n"));
});

test("R10 the loan-released email states the zeros and the late-payment rule in writing", () => {
  const { templates } = require("../src/lib/mail");
  const { text } = templates.loanReleased({ name: "Ana", ref: "DP-1", amount: "₱10,000", term: 6, maturity: "2027-06-01", firstDue: "2027-01-01", firstAmount: "₱1,650" });
  assert.ok(text.includes(termsText.chargesLine("en")));
  assert.ok(text.includes(penaltySentence("en")), "the rule in the email is the rule in use");
});
