"use strict";
// L1 · Kausap answers in the language of the question (Filipino/Taglish or English).
const test = require("node:test");
const assert = require("node:assert");
const K = require("../src/lib/kausap");
const SET = require("./kausap.langset");

const BRGYS = ["Landayan", "Narra", "Pacita 1", "Pacita 2", "Cuyab", "Poblacion"];
const CATS = ["Food & Beverage", "Transport Services", "Sari-Sari Store", "Agriculture & Farming"];
const CTX = { loans: [], apps: [], today: "2026-11-24", barangays: BRGYS, categories: CATS,
  accounts: [{ ref: "DP-T0", name: "Imelda V. Mendiola", barangay: "Narra", status: "Active", balance: 1000, due: 100, dueDate: "2026-12-01" }] };

test("L1 the reply language is read from the message (labelled set of at least 120)", () => {
  assert.ok(SET.length >= 120, `set has ${SET.length}`);
  let three = 0, reply = 0; const miss = [];
  for (const [want, q, prev] of SET) {
    const d = K.detectLang(q, prev);
    if (d.lang === want) three++;
    if ((d.lang === "en") === (want === "en")) reply++; else miss.push(`${q} → ${d.lang} (labelled ${want})`);
  }
  console.log(`  L1 reply language right: ${reply}/${SET.length} = ${(reply / SET.length * 100).toFixed(1)}%; fil/en/mixed label: ${three}/${SET.length}` +
    (miss.length ? "\n   missed: " + miss.join("\n   missed: ") : ""));
  assert.ok(reply / SET.length >= 0.95, `reply language ${reply}/${SET.length}`);
});

test("L1 a short message without a clear signal keeps the conversation's language", () => {
  for (const q of ["ok", "Narra", "Pacita 1", "thanks", "sige"]) {
    assert.strictEqual(K.replyLang(q, { prevLang: "fil" }), "fil", q);
    assert.strictEqual(K.replyLang(q, { prevLang: "en" }), "en", q);
  }
  assert.strictEqual(K.replyLang("How many loans are overdue?", { prevLang: "fil" }), "en", "a full English question switches");
  assert.strictEqual(K.replyLang("Ilan ang overdue sa Narra?", { prevLang: "en" }), "fil", "a full Filipino question switches");
});

test("L1 a chosen language overrides detection, both ways", () => {
  assert.strictEqual(K.answer("Ilan ang overdue?", CTX, null, { langPref: "en" }).lang, "en");
  assert.strictEqual(K.answer("How many loans are overdue?", CTX, null, { langPref: "fil" }).lang, "fil");
  assert.match(K.answer("How many loans are overdue?", CTX, null, { langPref: "fil" }).text, /^Walang overdue na loan/);
  assert.match(K.answer("Ilan ang overdue?", CTX, null, { langPref: "en" }).text, /^No loan is overdue/);
});

test("L1 the question is understood the same in both languages (intent and details unchanged)", () => {
  for (const q of ["Ilan ang overdue sa Narra?", "How much did we collect last month?", "Magkano ang utang ni Imelda Mendiola?", "asdf qwer", "pano mag release ng loan"]) {
    const a = K.answer(q, CTX, null, { langPref: "en" }), b = K.answer(q, CTX, null, { langPref: "fil" });
    assert.strictEqual(a.intent, b.intent, q);
    assert.deepStrictEqual(a.slots, b.slots, q);
    assert.deepStrictEqual(a.actions, b.actions, q);
  }
});

test("L1 'po' is mirrored in Filipino replies", () => {
  assert.match(K.answer("Magandang umaga po", CTX).text, /^Kumusta po!/);
  assert.match(K.answer("Magandang umaga", CTX).text, /^Kumusta!/);
  assert.match(K.answer("Ilan po ang overdue?", CTX).text, /^Walang overdue na loan po /);
});

test("L1 every follow-up chip and example is understood as what it offers, in both languages", () => {
  const CHIP = {
    "Why?": "why", "Bakit?": "why", "Who should I visit first?": "visit_first", "Sino ang dapat kong unahing bisitahin?": "visit_first",
    "What is the collection rate?": "collection_rate", "Ano ang collection rate ngayong buwan?": "collection_rate", "How many applications this month?": "applications",
    "Ilan ang application ngayong buwan?": "applications", "Which barangay has the most overdue?": "worst_barangay", "Aling barangay ang pinakamaraming overdue?": "worst_barangay",
    "How much did we collect last month?": "collected", "Magkano ang nakolekta noong nakaraang buwan?": "collected", "What needs my decision?": "needs_decision",
    "Ano ang kailangan ng desisyon ko?": "needs_decision", "Pending verification": "pending_verification", "Ilan ang naghihintay ng verification?": "pending_verification",
    "What should I do today?": "todo", "Ano ang dapat kong gawin ngayon?": "todo", "Make the portfolio report this month": "make_report",
    "Gawin ang portfolio report ngayong buwan": "make_report", "Plan a collection round": "plan_route", "Planuhin ang collection round": "plan_route",
    "Who is due this week?": "due_soon", "Sino ang due ngayong linggo?": "due_soon", "How many loans are overdue?": "overdue_count", "Ilan ang overdue?": "overdue_count",
    "What changed compared to last month?": "compare", "Ano ang nagbago ngayong buwan?": "compare", "What is our repayment rate?": "repayment_rate", "Ano ang repayment rate natin?": "repayment_rate",
    "Why did overdue go up?": "why", "Bakit tumaas ang overdue?": "why",
    // R2 slice 2: the chips the new intents offer
    "What is the penalty for a late payment?": "terms", "Ano ang multa kapag late magbayad?": "terms", "Who promised to pay today?": "promises", "Sino ang nangakong magbabayad ngayon?": "promises",
    "How many days late are the overdue loans?": "aging", "Gaano na katagal ang mga overdue?": "aging", "Who vouches for this borrower?": "comaker", "Sino ang nagpapatunay sa borrower na ito?": "comaker",
  };
  const chips = new Set([...Object.values(K.FOLLOWUPS_EN), ...Object.values(K.FOLLOWUPS_FIL)].flat());
  const wrong = [];
  for (const q of chips) {
    assert.ok(CHIP[q], `no expected intent written for chip "${q}"`);
    const prev = { intent: "overdue_count", slots: {} };
    const got = K.answer(q, CTX, null, { prev: CHIP[q] === "why" ? prev : null }).intent;
    if (got !== CHIP[q]) wrong.push(`${q} → ${got} (expected ${CHIP[q]})`);
  }
  // the examples Kausap itself offers in "help" and when unsure
  const EX = [["How many loans are overdue in Narra?", "overdue_count"], ["Ilan ang overdue sa Narra?", "overdue_count"], ["What is the repayment rate in Food & Beverage?", "repayment_rate"],
    ["Ano ang repayment rate sa Food & Beverage?", "repayment_rate"], ["Plan a collection round from Narra", "plan_route"], ["Magplano ng collection round mula Narra", "plan_route"],
    ["Make the collection report for October", "make_report"], ["What changed compared to last month?", "compare"], ["Ano ang nagbago ngayong buwan?", "compare"], ["Gawin ang collection report para sa Oktubre", "make_report"],
    ["How much does Imelda Mendiola owe?", "borrower"], ["Magkano ang utang ni Imelda Mendiola?", "borrower"], ["How many loans are overdue in Landayan?", "overdue_count"]];
  for (const [q, want] of EX) { const got = K.answer(q, CTX).intent; if (got !== want) wrong.push(`${q} → ${got} (expected ${want})`); }
  assert.deepStrictEqual(wrong, []);
});

test("L1 a reply in each language: the same figures, worded once each", () => {
  const nums = (r) => [r.text, ...r.lines, ...r.tables.flatMap((t) => [t.caption, ...t.rows.flat()])].join(" ").match(/\d[\d,.]*/g)?.sort() || [];
  const acc = [{ ref: "A", name: "Ana Cruz", barangay: "Narra", status: "Active", balance: 5000, due: 1000, dueDate: "2026-11-28" },
    { ref: "C", name: "Cora Santos", barangay: "Narra", status: "Overdue", balance: 3000, due: 900, dueDate: "2026-11-20" }];
  const ctx = { ...CTX, accounts: acc };
  for (const q of ["sino ang susunod na magbabayad", "Sino ang due ngayong linggo?", "Magkano ang utang ni Ana Cruz?", "Ano ang dapat kong gawin ngayon?", "Ilan ang overdue?"]) {
    const a = K.answer(q, ctx, null, { langPref: "en" }), b = K.answer(q, ctx, null, { langPref: "fil" });
    assert.deepStrictEqual(nums(b), nums(a), q);
    assert.notStrictEqual(a.text, b.text, `${q}: worded differently`);
  }
});
