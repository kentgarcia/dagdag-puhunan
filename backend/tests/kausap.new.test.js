"use strict";
// R2 slice 2: Kausap answers about the new features: the loan terms (R10), how late and promises (R8), co-makers (R9), a borrower's
// payment history (R11) and the month's insights (R4). Each answer is worked out from data the page supplies; here that data is built
// by the same mapping the page uses (src/shell/kausapData.js) from the real libraries, so the two cannot drift.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const K = require("../src/lib/kausap");
const PT = require("../src/lib/programTerms");
const DL = require("../src/lib/delinquency");
const CT = require("../src/lib/contacts");
const CH = require("../src/lib/creditHistory");
const INS = require("../src/lib/insights");
const EVAL3 = require("./kausap.eval3");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const TODAY = "2026-12-22";
const BRGYS = ["Narra", "Landayan", "Pacita 1"];
const EN = { langPref: "en" }, FIL = { langPref: "fil" };
let D;   // src/shell/kausapData.js
test.before(async () => { D = await import(pathToFileURL(path.join(ROOT, "src/shell/kausapData.js")).href); });

const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
// a loan with one instalment `late` days overdue (so its case is `late` days late), and follow-up entries
const loan = (ref, name, late, actions = [], payments = [], barangay = "Narra") => ({
  ref, name, barangay, status: late > 0 ? "Overdue" : "Active", balance: 5000, due: 1000, dueDate: addDays(TODAY, -late), loaned: 10000, paid: 5000,
  schedule: [{ dueDate: addDays(TODAY, -late), amount: 1000, status: "Pending", paidAmount: 0 }], paymentHistory: payments, actions,
});
const promise = (id, promisedDate, amount, date = addDays(TODAY, -10)) => ({ id, type: "promise", date, at: date, promisedDate, promisedAmount: amount });
const LOANS = [
  loan("DP-1", "Ana Cruz", 45, [promise(1, addDays(TODAY, -5), 800)]),                    // promised, the date passed, no payment: broken
  loan("DP-2", "Ben Reyes", 12, [promise(2, TODAY, 500)]),                                // promised for today
  loan("DP-3", "Cora Diaz", 3),                                                           // never contacted: follow-up due
  loan("DP-4", "Dan Evans", 100, [], [], "Landayan"),                                     // for review, never contacted
  loan("DP-5", "Eve Flores", 0),                                                          // not late
];
const APPS = [
  { ref: "DP-1", name: "Ana Cruz", status: "Overdue", amount: 10000, barangay: "Narra", contact: "09179998888" }, { ref: "DP-6", name: "Gil Ramos", status: "Under CI", amount: 8000, barangay: "Narra" },
  { ref: "DP-7", name: "Hana Ilagan", status: "Under CI", amount: 8000, barangay: "Landayan" }, { ref: "DP-8", name: "Imelda V. Mendiola", status: "Active", amount: 10000, barangay: "Narra" },
];
// a loan of three instalments of 1000, all paid on the day, long closed
const EARLIER = { ref: "DP-0", loaned: 3000, termMonths: 3, releasedOn: "2026-01-05", status: "Closed", balance: 0,
  schedule: [["2026-02-05", 1], ["2026-03-05", 2], ["2026-04-05", 3]].map(([dueDate, instalment]) => ({ instalment, dueDate, amount: 1000, paidAmount: 1000, status: "Paid", paidOn: dueDate })),
  paymentHistory: [{ date: "2026-02-05", amount: 1000 }, { date: "2026-03-05", amount: 1000 }, { date: "2026-04-05", amount: 1000 }] };
const PERSON = (ref, role, name, phone, effect) => ({ id: `${ref}-${role}`, applicationRef: ref, role, name, relationship: "sister", phone, barangay: "Narra", check: effect ? { effect } : null });
const CONTACTS = [PERSON("DP-6", "comaker", "Rosa Santos", "09171234567", "strengthens"), PERSON("DP-6", "trusted_contact", "Pedro Santos", "09170000001", null),
  PERSON("DP-7", "comaker", "Ana Cruz", "09179998888", "weakens"), PERSON("DP-8", "comaker", "Lito Mendiola", "09175550000", null)];

function ctxFor(caps = ["view.program", "payment.record", "app.approve"], over = {}) {
  const base = {
    loans: [], apps: APPS, today: TODAY, barangays: BRGYS, categories: [], now: "2026-12-22 10:00:00 PHT",
    accounts: LOANS.map((l) => ({ ref: l.ref, name: l.name, barangay: l.barangay, status: l.status, balance: l.balance, due: l.due, dueDate: l.dueDate })).concat([{ ref: "DP-8", name: "Imelda V. Mendiola", barangay: "Narra", status: "Active", balance: 5000, due: 500, dueDate: addDays(TODAY, 8) }]),
    can: (c) => caps.includes(c),
    whyZero: (lang) => PT.termsText.whyZero(lang, { loanMin: 2000, loanMax: 50000 }),
    cases: D.kausapCases(LOANS, TODAY, { caseOf: DL.caseOf, stages: DL.DELINQUENCY_STAGES }),
    contacts: D.kausapContacts(CONTACTS, { apps: APPS, effects: CT.CONTACT_EFFECTS,
      obligations: (c, ref) => CT.contactObligations(c, { ownRef: ref, apps: APPS, loans: LOANS, contacts: CONTACTS, today: TODAY }) }),
    historyOf: (name) => (name === "Imelda V. Mendiola" ? D.kausapHistory(CH.creditHistory([EARLIER], TODAY), { counted: [{ loan: { ref: "DP-0" } }], possible: [{}] }, CH.CREDIT_LABELS) : null),
    insights: () => D.kausapInsights({ insights: [{ level: "steady", title: "All quiet", short: "x" }, { level: "watch", title: "A watch item", short: "Look at it." }, { level: "attention", title: "Collections are behind", short: "₱61k of ₱80k." }] }, "December 2026", INS.INSIGHT_LEVELS),
  };
  return { ...base, ...over };
}
const ask = (q, opts = EN, ctx = ctxFor()) => K.answer(q, ctx, null, opts);

// ── the page's data, from the real libraries ──────────────────────────────────────────────────────────

test("R2 the overdue loans are handed over one record each, with their stage and any promise, from caseOf()", () => {
  const cases = ctxFor().cases;
  assert.deepStrictEqual(cases.map((c) => c.ref).sort(), ["DP-1", "DP-2", "DP-3", "DP-4"], "not DP-5, which is not late and has no promise");
  const by = Object.fromEntries(cases.map((c) => [c.ref, c]));
  assert.strictEqual(by["DP-1"].daysLate, 45); assert.strictEqual(by["DP-1"].stage, "serious"); assert.strictEqual(by["DP-1"].group, "broken");
  assert.deepStrictEqual(by["DP-1"].promise, { amount: 800, date: addDays(TODAY, -5), status: "broken" });
  assert.strictEqual(by["DP-2"].group, "promised_today"); assert.strictEqual(by["DP-2"].promise.status, "open");
  assert.strictEqual(by["DP-3"].group, "follow_up"); assert.strictEqual(by["DP-3"].promise, null);
  assert.strictEqual(by["DP-4"].stage, "review"); assert.strictEqual(by["DP-4"].stageFrom, 91);
  assert.ok(by["DP-1"].stageEn && by["DP-1"].stageFil && by["DP-1"].amountPastDue === 1000);
});

test("R2 people named on applications are handed over with their rating and their own overdue loans", () => {
  const list = ctxFor().contacts;
  assert.strictEqual(list.length, 4);
  const rosa = list.find((c) => c.name === "Rosa Santos");
  assert.deepStrictEqual([rosa.applicant, rosa.role, rosa.effect, rosa.effectLabel.en, rosa.effectLabel.fil], ["Gil Ramos", "comaker", "strengthens", "Strengthens", "Nagpapalakas"]);
  assert.strictEqual(list.find((c) => c.name === "Pedro Santos").effect, null, "not yet checked");
  assert.strictEqual(list.find((c) => c.name === "Ana Cruz" && c.role === "comaker").overdueNow, 1, "Ana Cruz is a co-maker and has an overdue loan of her own");
  assert.strictEqual(list.find((c) => c.name === "Pedro Santos").overdueNow, 0, "only a co-maker's own loans are looked at");
});

test("R2 a person is looked at for their own overdue loans only as a co-maker, and one whose application is gone is left out", () => {
  const same = [PERSON("DP-6", "trusted_contact", "Ana Cruz", "09179998888", null), PERSON("DP-7", "comaker", "Ana Cruz", "09179998888", null), PERSON("DP-404", "comaker", "No One", "09170000009", null)];
  const list = D.kausapContacts(same, { apps: APPS, effects: CT.CONTACT_EFFECTS, obligations: (c, ref) => CT.contactObligations(c, { ownRef: ref, apps: APPS, loans: LOANS, contacts: same, today: TODAY }) });
  assert.strictEqual(list.length, 2, "DP-404 is not an application we have");
  assert.strictEqual(list.find((c) => c.role === "comaker").overdueNow, 1, "the same person, as a co-maker, has an overdue loan");
  assert.strictEqual(list.find((c) => c.role === "trusted_contact").overdueNow, 0, "as a trusted contact the same person is not looked up");
});

test("R2 small helpers behind the page's wiring: work a list out once, the newest application of a name, the month's insights, a label that is not known", () => {
  let n = 0; const get = D.once(() => (++n, { v: n }));
  assert.strictEqual(n, 0, "nothing until asked"); assert.strictEqual(get(), get()); assert.strictEqual(n, 1, "worked out once");
  const apps = [{ ref: "A", name: "Ana Cruz", submitted: "2026-01-02" }, { ref: "B", name: "Ana Cruz", submitted: "2026-09-30" }, { ref: "C", name: "Ana Cruz" }, { ref: "D", name: "Ben Reyes", submitted: "2026-12-01" }];
  assert.strictEqual(D.latestApplication(apps, "Ana Cruz").ref, "B"); assert.strictEqual(D.latestApplication(apps, "Nobody"), null);
  const calls = [];
  const out = D.kausapMonthInsights({ today: "2026-11-24", apps: ["a"] }, { periodOf: (p, t) => (calls.push(["periodOf", p, t]), { from: "2026-11-01", to: t }), prevPeriod: (x) => (calls.push(["prev", x]), { from: "2026-10-01", to: "2026-10-31" }),
    programInsights: (rep, per, prev, a) => (calls.push(["insights", per, prev, a]), { insights: [{ level: "watch", title: "T", short: "S" }] }), levels: INS.INSIGHT_LEVELS });
  assert.deepStrictEqual(calls[0], ["periodOf", "month", "2026-11-24"]);
  assert.deepStrictEqual(calls[2], ["insights", { from: "2026-11-01", to: "2026-11-24" }, { from: "2026-10-01", to: "2026-10-31" }, ["a"]], "this month against the one before, over the applications");
  assert.deepStrictEqual(out, { period: "November 2026", items: [{ level: "watch", title: "T", text: "S" }] });
  const h = D.kausapHistory(CH.creditHistory([], TODAY), { counted: [], possible: [] }, { ...CH.CREDIT_LABELS });
  assert.deepStrictEqual(D.kausapHistory({ label: "something-new" }, { counted: [], possible: [] }, CH.CREDIT_LABELS).label, CH.CREDIT_LABELS.none, "an unknown label reads as none, never as nothing");
  assert.ok(h.label);
});

// ── R10 ───────────────────────────────────────────────────────────────────────────────────────────────

test("R10 'why is interest zero' answers from the loan-terms text, with the unconfirmed policy reference said first, in both languages", () => {
  const en = ask("why is interest zero");
  assert.strictEqual(en.intent, "terms");
  assert.match(en.text, /no interest and no service fee/);
  assert.strictEqual(en.headline.value, "0%");
  assert.match(en.lines[0], /has not yet given the official policy reference/, "D-H: nothing is cited that the City has not given");
  assert.ok(en.lines.some((l) => /pledge property/.test(l)) && en.lines.some((l) => /Small loans/.test(l)));
  const fil = ask("bakit walang interes ang loan", FIL);
  assert.strictEqual(fil.intent, "terms"); assert.match(fil.text, /Walang interes/); assert.match(fil.lines[0], /Hindi pa naibibigay ng Lungsod/);
  assert.ok(!/\bthe\b/.test(fil.text), "Filipino");
});

test("R10 a question about the penalty leads with the penalty rule the system applies, not the explanation of zero interest", () => {
  const r = ask("what is the penalty for late payment");
  assert.strictEqual(r.intent, "terms");
  assert.match(r.lines.join(" "), /2% of the unpaid part of that instalment is added for each week/);
  assert.match(r.lines.join(" "), new RegExp(PT.penaltySentence("en").slice(0, 60).replace(/[()]/g, ".")));
  assert.ok(!r.lines.some((l) => /pledge property/.test(l)), "no collateral lecture");
  assert.match(ask("ano ang multa kapag late magbayad", FIL).lines.join(" "), /multang 2%/);
});

test("R10 without the terms text the answer says so rather than inventing a rule", () => {
  const r = ask("why is interest zero", EN, ctxFor(undefined, { whyZero: undefined }));
  assert.strictEqual(r.intent, "terms"); assert.match(r.text, /can't read the programme's loan terms/); assert.deepStrictEqual(r.lines, []);
});

// ── R8 ────────────────────────────────────────────────────────────────────────────────────────────────

test("R8 'how late' groups the overdue loans by stage, names the longest, and each of the oldest has its own Open", () => {
  const r = ask("overdue by stage");
  assert.strictEqual(r.intent, "aging");
  assert.deepStrictEqual(r.headline, { value: "100 days", label: "the longest overdue" });
  assert.match(r.text, /4 loans are overdue/); assert.match(r.text, /Dan Evans, is 100 days late/);
  const stage = r.tables.find((t) => t.caption === "By stage");
  assert.deepStrictEqual(stage.rows.map((x) => [x[0], x[2]]), [["Late", "1"], ["Overdue", "1"], ["Seriously overdue", "1"], ["For review", "1"]]);
  const oldest = r.tables.find((t) => t.caption === "The longest overdue");
  assert.deepStrictEqual(oldest.opens.map((o) => o.ref), ["DP-4", "DP-1", "DP-2", "DP-3"], "longest first");
  assert.deepStrictEqual(oldest.opens[0].nav, ["accounts", { refs: ["DP-4"], label: "Dan Evans" }]);
  assert.deepStrictEqual(r.actions[0].nav, ["accounts", { refs: ["DP-4", "DP-1", "DP-2", "DP-3"], label: "Overdue" }]);
  assert.deepStrictEqual(r.actions[1].nav[1].refs, ["DP-4", "DP-1"], "the ones more than 30 days late");
  assert.ok(r.basis.some((b) => /first instalment that was missed/.test(b)) && r.basis.some((b) => /for the City to confirm/.test(b)));
});

test("R8 'how late' is narrowed by barangay and says so when nothing is late", () => {
  const r = ask("ilan ang lampas 30 araw sa Landayan", FIL);
  assert.strictEqual(r.intent, "aging");
  assert.deepStrictEqual(r.actions[0].nav[1].refs, ["DP-4"]);
  assert.match(ask("overdue by stage in Pacita 1").text, /No loan is overdue in Pacita 1/);
});

test("R8 promises: today, broken, and follow-ups are three different lists, each row with an Open to that loan", () => {
  const today = ask("who promised to pay today");
  assert.strictEqual(today.intent, "promises");
  assert.deepStrictEqual(today.headline, { value: "1", label: "promised to pay today" });
  assert.match(today.text, /^1 borrower promised to pay today\.$/);
  assert.match(today.lines[0], /1 earlier promise was broken and not followed up; ask for the broken promises to see it/);
  assert.deepStrictEqual(today.tables.map((t) => t.caption), ["Promised to pay today"]);
  const both = ask("show the promises to pay");
  assert.match(both.text, /1 borrower promised to pay today; 1 earlier promise was broken and not followed up/);
  assert.deepStrictEqual(both.tables.map((t) => t.caption), ["Promised to pay today", "Broken promises"]);
  assert.deepStrictEqual(today.tables[0].opens.map((o) => o.ref), ["DP-2"]);
  assert.strictEqual(today.tables[0].rows[0][2], "₱500 · Dec 22, 2026");
  const broken = ask("broken promises");
  assert.deepStrictEqual(broken.headline, { value: "1", label: "broken promise" });
  assert.deepStrictEqual(broken.tables.map((t) => t.caption), ["Broken promises"]);
  assert.deepStrictEqual(broken.tables[0].opens.map((o) => o.ref), ["DP-1"]);
  const follow = ask("who needs a follow up");
  assert.strictEqual(follow.intent, "promises");
  assert.deepStrictEqual(follow.tables[0].opens.map((o) => o.ref).sort(), ["DP-3", "DP-4"], "never contacted");
  assert.match(ask("sino ang nangakong magbabayad ngayon", FIL).text, /1 borrower ang nangakong magbabayad ngayon/);
  assert.match(ask("mga nasirang pangako", FIL).text, /1 pangako ang nasira/);
});

test("R8 a promise is described by the payments, not by a label typed: kept promises are not 'broken'", () => {
  const kept = [loan("DP-1", "Ana Cruz", 45, [promise(1, addDays(TODAY, -5), 800)], [{ date: addDays(TODAY, -4), amount: 800 }])];
  const ctx = ctxFor(undefined, { cases: D.kausapCases(kept, TODAY, { caseOf: DL.caseOf, stages: DL.DELINQUENCY_STAGES }) });
  assert.match(ask("broken promises", EN, ctx).text, /No broken promise is waiting/);
});

// ── R9 ────────────────────────────────────────────────────────────────────────────────────────────────

test("R9 'who vouches for X' names the people on that application with their rating, and always says it is a reference only", () => {
  const r = ask("who vouches for Gil Ramos", EN, ctxFor(undefined, { accounts: [], apps: APPS }));
  assert.strictEqual(r.intent, "comaker");
  assert.match(r.text, /application names 2 people/);
  assert.deepStrictEqual(r.lines.slice(0, 2), ["Co-maker: Rosa Santos (sister), rated Strengthens.", "Trusted contact: Pedro Santos (sister), not checked yet."]);
  assert.match(r.lines[2], /A reference only: the City has not decided that a co-maker must repay/);
  assert.deepStrictEqual(r.actions[0].nav, ["applications", { refs: ["DP-6"], openRef: "DP-6", label: "Gil Ramos" }]);
  const none = ask("who is the co-maker of Hana Ilagan", EN, ctxFor(undefined, { accounts: [] }));
  assert.match(none.text, /Hana Ilagan/); assert.strictEqual(none.intent, "comaker");
  assert.match(ask("sino ang co-maker ni Gil Ramos", FIL, ctxFor(undefined, { accounts: [] })).lines[2], /Sanggunian lamang/);
});

test("R9 co-makers with an overdue loan of their own, and the ones rated Weakens or Blocks, are listed with an Open to the application", () => {
  const late = ask("co-makers with overdue loans");
  assert.strictEqual(late.intent, "comaker");
  assert.deepStrictEqual(late.headline, { value: "1", label: "co-makers with an overdue loan of their own" });
  assert.deepStrictEqual(late.tables[0].rows, [["Ana Cruz", "Hana Ilagan", "1"]]);
  assert.deepStrictEqual(late.tables[0].opens[0].nav, ["applications", { refs: ["DP-7"], openRef: "DP-7", label: "Hana Ilagan" }]);
  const all = ask("list of co-makers");
  assert.match(all.text, /3 applications name a co-maker; 1 is rated Weakens or Blocks/);
  assert.deepStrictEqual(all.tables[0].opens.map((o) => o.ref), ["DP-7"]);
  assert.strictEqual(ask("co-makers with overdue loans", EN, ctxFor(undefined, { contacts: [] })).headline.value, "0");
});

test("R9 no screen implies a co-maker is liable: no answer about co-makers says 'liable', 'guarantee' or 'must pay'", () => {
  for (const q of ["who vouches for Gil Ramos", "co-makers with overdue loans", "list of co-makers", "sino ang co-maker ni Gil Ramos"]) {
    const r = ask(q, q.startsWith("sino") ? FIL : EN, ctxFor(undefined, { accounts: [] }));
    const all = [r.text, ...r.lines, ...(r.basis || [])].join(" ");
    assert.ok(!/\bliab\w*|guarantee\w*|must pay|dapat magbayad|mananagot/i.test(all.replace(/has not decided that a co-maker must repay|hindi pa nagpapasya ang Lungsod na may pananagutan sa bayad ang co-maker/g, "")), q);
  }
});

// ── R11 ───────────────────────────────────────────────────────────────────────────────────────────────

test("R11 a borrower's payment history comes from the credit history: the on-time share, the label, the loans behind it, and the maybes", () => {
  const r = ask("payment history of Imelda Mendiola");
  assert.strictEqual(r.intent, "credit_history");
  assert.deepStrictEqual(r.headline, { value: "100%", label: "of instalments paid on time" });
  assert.match(r.text, /Imelda V\. Mendiola has 1 earlier loan on record: clean\./);
  assert.match(r.lines[0], /3 of 3 instalments that fell due were paid on time; 0 were late/);
  assert.match(r.lines.join(" "), /1 other loan might be the same person's and is not counted until an officer confirms/);
  assert.deepStrictEqual(r.actions[0].nav, ["accounts", { refs: ["DP-0"], label: "Earlier loans of Imelda V. Mendiola" }]);
  const fil = ask("kasaysayan ng bayad ni Imelda Mendiola", FIL);
  assert.strictEqual(fil.intent, "credit_history"); assert.match(fil.text, /May 1 naunang loan na naka-record si Imelda V\. Mendiola: malinis/);
});

test("R11 history needs the name: it asks which borrower rather than guessing, and a borrower with no earlier loan is a first loan", () => {
  assert.match(ask("credit history").text, /Which borrower\?/);
  const first = ask("credit history of Ana Cruz", EN, ctxFor(undefined, { historyOf: (n) => D.kausapHistory(CH.creditHistory([], TODAY), { counted: [], possible: [] }, CH.CREDIT_LABELS) }));
  assert.match(first.text, /Ana Cruz has no earlier loan on record: this is a first loan/);
  assert.strictEqual(ask("credit history of Ana Cruz", EN, ctxFor(undefined, { historyOf: undefined })).text.includes("can't read"), true);
});

// ── R4 ────────────────────────────────────────────────────────────────────────────────────────────────

test("R4 'what stands out' lists the insights worth a person's time, most important first, never the steady ones", () => {
  const r = ask("any warnings this month");
  assert.strictEqual(r.intent, "insights");
  assert.deepStrictEqual(r.lines, ["Collections are behind: ₱61k of ₱80k.", "A watch item: Look at it."]);
  assert.match(r.text, /2 things stand out in December 2026, most important first/);
  assert.deepStrictEqual(r.actions[0].nav, ["reports", { tab: "insights", label: "Insights" }]);
  assert.match(ask("ano ang mga babala ngayong buwan", FIL).text, /2 ang agaw-pansin sa December 2026/);
  const quiet = ask("any warnings this month", EN, ctxFor(undefined, { insights: () => D.kausapInsights({ insights: [{ level: "steady", title: "x", short: "y" }] }, "December 2026", INS.INSIGHT_LEVELS) }));
  assert.match(quiet.text, /Nothing stands out in December 2026/);
});

// ── who may ask ───────────────────────────────────────────────────────────────────────────────────────

test("the new answers about loans, people and insights are for staff who can see the programme; the loan terms are for anyone", () => {
  const none = ctxFor([]);
  for (const q of ["overdue by stage", "broken promises", "list of co-makers", "payment history of Imelda Mendiola", "any warnings this month"]) {
    const r = ask(q, EN, none);
    assert.ok(/Ask the LGU Admin|Ask the Coop Officer/.test(r.text), `${q}: ${r.text}`);
    assert.deepStrictEqual(r.tables, [], q); assert.deepStrictEqual(r.actions, [], q);
  }
  assert.match(ask("why is interest zero", EN, none).text, /no interest and no service fee/);
});

// ── the questions are understood ──────────────────────────────────────────────────────────────────────

const NAMES = ["Imelda V. Mendiola", "Efren E. Mendiola", "Josefina A. Yabut"];
const cls = () => ({ ...ctxFor(), accounts: NAMES.map((n, i) => ({ ref: `DP-T${i}`, name: n, barangay: "Narra", status: "Active", balance: 100, due: 10, dueDate: "2026-12-30" })), apps: [], today: "2026-11-24" });
const accuracy = (set) => { const wrong = []; let right = 0; for (const [want, q] of set) { const got = K.answer(q, cls(), null, EN).intent; if (got === want) right++; else wrong.push(`${q} → ${got} (expected ${want})`); } return { right, total: set.length, wrong }; };

test("R2-A7 the new question types are understood in English and Filipino (held-out sets, none in the training bank)", () => {
  const train = new Set(K.TRAINING.map(([, t]) => t.toLowerCase()));
  for (const [, q] of [...EVAL3, ...EVAL3.NEXT]) assert.ok(!train.has(q.toLowerCase()), `leaked: ${q}`);
  const a = accuracy(EVAL3), b = accuracy(EVAL3.NEXT);
  console.log(`  new question types, held-out set 3: ${a.right}/${a.total}${a.wrong.length ? "\n   missed: " + a.wrong.join("\n   missed: ") : ""}\n  set never used to adjust training: ${b.right}/${b.total}${b.wrong.length ? "\n   missed: " + b.wrong.join("\n   missed: ") : ""}`);
  assert.ok(a.right / a.total >= 0.9, `set 3: ${a.right}/${a.total}`);
  assert.ok(b.right / b.total >= 0.85, `unseen set: ${b.right}/${b.total}`);
  for (const t of ["terms", "aging", "promises", "comaker", "credit_history", "insights"]) {
    assert.ok(K.TRAINING.filter(([i]) => i === t).length >= 36, `${t} has training questions`);
    assert.ok([...EVAL3, ...EVAL3.NEXT].some(([i, q]) => i === t && /[ñ]|\b(ang|ba|ng|sa|ni|kay|mga)\b/.test(q)), `${t} is tested in Filipino`);
    assert.ok([...EVAL3, ...EVAL3.NEXT].some(([i, q]) => i === t && !/\b(ang|ba|ng|sa|ni|kay|mga)\b/.test(q)), `${t} is tested in English`);
  }
});

test("a co-maker word decides the question with or without a name, but a payment-history question needs a name", () => {
  assert.strictEqual(ask("who are the guarantors").intent, "comaker");
  assert.strictEqual(ask("who vouched for Imelda Mendiola's application", EN, cls()).intent, "comaker");
  assert.notStrictEqual(ask("when is the next payment of Imelda Mendiola", EN, cls()).intent, "credit_history", "a plain borrower question stays about the loan");
  assert.strictEqual(ask("when is the next payment of Imelda Mendiola", EN, cls()).intent, "borrower");
  assert.strictEqual(ask("how much does Imelda Mendiola owe", EN, cls()).intent, "borrower");
});

test("the new answers carry follow-up questions and a readable name in 'did you mean', in both languages", () => {
  for (const t of ["terms", "aging", "promises", "comaker", "credit_history", "insights"]) {
    assert.ok(K.INTENT_HELP[t] && K.INTENT_HELP_FIL[t], t);
    assert.ok(K.FOLLOWUPS_EN[t].length === 2 && K.FOLLOWUPS_FIL[t].length === 2, t);
  }
  assert.deepStrictEqual(ask("co-makers with overdue loans").followups, K.FOLLOWUPS_EN.comaker);
});

// ── R2-A6: "Ask Kausap about this" ────────────────────────────────────────────────────────────────────

test("R2-A6 with a loan in focus, 'why is this overdue' answers for that loan: how late, since when, how much, and the promise", () => {
  const about = { ref: "DP-1", name: "Ana Cruz" };
  const r = ask("Why is this overdue?", { ...EN, about });
  assert.strictEqual(r.intent, "borrower");
  assert.match(r.text, /Ana Cruz \(DP-1, Narra\)/);
  assert.deepStrictEqual(r.headline, { value: "45", label: "days late" });
  assert.match(r.lines.join("\n"), /1 instalment is unpaid since .*2026: ₱1,000 past due\. That is 45 days late, in the "[^"]+" stage\./);
  assert.match(r.lines.join("\n"), /Promised ₱800 by .*; no payment followed\./);
  assert.ok(r.actions.some((a) => a.nav[0] === "accounts"), "a way to open the loan");
  const fil = ask("Bakit overdue ito?", { ...FIL, about });
  assert.strictEqual(fil.intent, "borrower");
  assert.match(fil.lines.join("\n"), /1 hulog ang hindi pa nababayaran mula .*: ₱1,000 ang lampas na\. 45 araw na itong huli/);
  assert.match(fil.lines.join("\n"), /Nangako ng ₱800 bago ang .*; walang bayad na sumunod\./);
  assert.strictEqual(ask("Why is this overdue?").intent, "why", "without a record in focus the question is about the whole programme, as before");
});

test("R2-A6 the loan's follow-up state is said as it is: a promise still open, a follow-up due, nothing when it is not late", () => {
  const open = ask("Why is this late?", { ...EN, about: { ref: "DP-2", name: "Ben Reyes" } });
  assert.match(open.lines.join("\n"), /Promised ₱500 by .*\.$/m); assert.doesNotMatch(open.lines.join("\n"), /no payment followed/);
  const due = ask("Why is this late?", { ...EN, about: { ref: "DP-3", name: "Cora Diaz" } });
  assert.match(due.lines.join("\n"), /A follow-up is due: no one has been in touch yet/); assert.strictEqual(due.headline.value, "3");
  const one = ask("Why is this late?", { ...EN, about: { ref: "DP-3", name: "Cora Diaz" } }, ctxFor(undefined, { cases: D.kausapCases([loan("DP-3", "Cora Diaz", 1)], TODAY, { caseOf: DL.caseOf, stages: DL.DELINQUENCY_STAGES }) }));
  assert.deepStrictEqual(one.headline, { value: "1", label: "day late" });
  const fine = ask("Why is this late?", { ...EN, about: { ref: "DP-5", name: "Eve Flores" } });
  assert.ok(!fine.headline, "no figure when it is not late"); assert.doesNotMatch(fine.lines.join("\n"), /unpaid since|follow-up is due|Promised/);
});

test("R2-A6 the record named is the one answered about, even when the same name has more than one loan", () => {
  const two = ctxFor(undefined, { accounts: [{ ref: "DP-1", name: "Ana Cruz", barangay: "Narra", status: "Closed", balance: 0, due: 0, dueDate: "2026-01-01" }, { ref: "DP-9", name: "Ana Cruz", barangay: "Narra", status: "Active", balance: 7000, due: 700, dueDate: "2026-12-30" }] });
  assert.match(ask("How much is owed on this?", { ...EN, about: { ref: "DP-1", name: "Ana Cruz" } }, two).text, /\(DP-1, Narra\): ₱0 still to pay/);
  assert.match(ask("How much is owed on this?", { ...EN, about: { ref: "DP-9", name: "Ana Cruz" } }, two).text, /\(DP-9, Narra\): ₱7,000 still to pay/);
});

test("R2-A6 a loan in focus makes history and 'who vouches' about that borrower; a wider question or another name is read as typed", () => {
  assert.match(ask("Payment history", { ...EN, about: { ref: "DP-8", name: "Imelda V. Mendiola" } }).text, /Imelda V\. Mendiola has 1 earlier loan/);
  assert.strictEqual(ask("Payment history", { ...EN, about: { ref: "DP-8", name: "Imelda V. Mendiola" } }).intent, "credit_history");
  const v = ask("Who vouches for this borrower?", { ...EN, about: { ref: "DP-6", name: "Gil Ramos" } });
  assert.strictEqual(v.intent, "comaker"); assert.match(v.text, /Gil Ramos's application names 2 people/);
  const about = { ref: "DP-1", name: "Ana Cruz" };
  assert.strictEqual(ask("How many loans are overdue in Narra?", { ...EN, about }).intent, "overdue_count", "a barangay makes it a wider question");
  assert.strictEqual(ask("How many loans were released this month?", { ...EN, about }).intent, "disbursed", "a period makes it a wider question");
  assert.match(ask("How much does Ben Reyes owe?", { ...EN, about }).text, /^Ben Reyes \(DP-2/, "a name typed is the name asked about");
  assert.match(ask("Magkano ang utang ni Cora Diaz?", { ...FIL, about }).text, /^Cora Diaz \(DP-3/);
});

// ── the page supplies it ──────────────────────────────────────────────────────────────────────────────

test("the page gives Kausap the loan terms, follow-up cases, co-makers, history and insights, only to staff who can see the programme, and works them out only when asked", () => {
  const ctx = JSX.slice(JSX.indexOf("const kausapContext = (risk = null) =>"), JSX.indexOf("const kausapToday = () =>"));
  assert.match(ctx, /whyZero: lang => termsText\.whyZero\(lang, \{ loanMin: LOAN_MIN, loanMax: LOAN_MAX \}\)/);
  assert.match(ctx, /kausapMore\(rep\)/);
  const more = ctx.slice(ctx.indexOf("const kausapMore"));
  assert.match(more, /if \(!can\(currentUser, "view\.program"\)\) return \{\};/);
  for (const [prop, how, call] of [["cases", "get: once", "kausapCases"], ["contacts", "get: once", "kausapContacts"], ["historyOf", "value:", "kausapHistory"], ["insights", "value:", "kausapMonthInsights"]]) {
    assert.match(more, new RegExp(`${prop}: \\{ enumerable: true, ${how}[\\s\\S]*?${call}\\(`), prop);
  }
  assert.match(more, /latestApplication\(apps, name\)/);
  assert.match(more, /caseOf, stages: DELINQUENCY_STAGES/); assert.match(more, /effects: CONTACT_EFFECTS/); assert.match(more, /CREDIT_LABELS/); assert.match(more, /INSIGHT_LEVELS/);
  assert.match(JSX, /import \{ once, latestApplication, kausapCases, kausapContacts, kausapHistory, kausapMonthInsights \} from "\.\/shell\/kausapData\.js";/);
  assert.ok(!/cases: kausapCases\(/.test(ctx.slice(0, ctx.indexOf("const kausapMore"))), "not worked out for the start screen");
});
