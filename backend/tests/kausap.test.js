"use strict";
const test = require("node:test");
const assert = require("node:assert");
const K = require("../src/lib/kausap");
const EVAL = require("./kausap.eval");
const BRGYS = ["Landayan", "Narra", "Pacita 1", "Pacita 2", "Cuyab", "Poblacion"];
const CATS = ["Food & Beverage", "Transport Services", "Sari-Sari Store", "Agriculture & Farming"];
const NAMES = ["Imelda V. Mendiola", "Efren E. Mendiola", "Josefina A. Yabut"];
const CTX = { loans: [], apps: [], today: "2026-11-24", barangays: BRGYS, categories: CATS, accounts: NAMES.map((n, i) => ({ ref: `DP-T${i}`, name: n, barangay: "Narra", status: "Active", balance: 1000, due: 100, dueDate: "2026-12-01" })) };

// L1: these checks pin the English wording; a Filipino question is answered in Filipino unless English is chosen.
const EN = { langPref: "en" };

test("the evaluation questions are not in the training set (held out)", () => {
  const train = new Set(K.TRAINING.map(([, t]) => t.toLowerCase()));
  assert.ok(EVAL.every(([, q]) => !train.has(q.toLowerCase())));
});

test("classifier accuracy on the held-out set (ISO 25010 functional correctness)", () => {
  let right = 0; const wrong = [];
  for (const [want, q] of EVAL) {
    const got = K.answer(q, CTX).intent;   // the same path the assistant takes ("unsure" counts as wrong)
    if (got === want) right++; else wrong.push(`${q} → ${got} (expected ${want})`);
  }
  const acc = right / EVAL.length;
  console.log(`  Kausap held-out accuracy: ${right}/${EVAL.length} = ${(acc * 100).toFixed(1)}%${wrong.length ? "\n   missed: " + wrong.join("\n   missed: ") : ""}`);
  assert.ok(acc >= 0.85, `accuracy ${acc}`);
});

test("details are read from the question", () => {
  const s = (q) => K.slotsOf(q, { barangays: BRGYS, categories: CATS, names: NAMES, today: "2026-11-24" }).slots;
  assert.strictEqual(s("ilan ang overdue sa Pacita 1").barangay, "Pacita 1");
  assert.strictEqual(s("collections in October").month, "2026-10");
  assert.strictEqual(s("collections in December").month, "2025-12", "a month not reached yet means last year's");
  assert.strictEqual(s("collections last month").period, "lastMonth");
  assert.strictEqual(s("repayment rate sa karinderya").category, "Food & Beverage");
  assert.strictEqual(s("magkano ang utang ni Imelda Mendiola").name, "Imelda V. Mendiola");
  assert.strictEqual(s("gumawa ng overdue report").reportType, "overdue");
  assert.ok(!s("may overdue ba").month, "'may' (there is) is not the month May");
});

test("an unclear question is not answered with a guess", () => {
  const r = K.answer("asdf qwerty zxcv", { loans: [], apps: [], accounts: [], today: "2026-11-24", barangays: BRGYS, categories: CATS });
  assert.strictEqual(r.intent, "unsure");
  assert.match(r.text, /won't guess/);
});

test("the local model's rewrite is used only if every number survives", () => {
  const o = "3 loans are overdue in Narra as of Nov 24, 2026, ₱9,450 past due.";
  assert.strictEqual(K.guardRephrase(o, "In Narra, 3 loans are overdue (₱9,450 past due) as of Nov 24, 2026."), "In Narra, 3 loans are overdue (₱9,450 past due) as of Nov 24, 2026.");
  assert.strictEqual(K.guardRephrase(o, "In Narra, 4 loans are overdue, ₱9,450 past due, as of Nov 24, 2026."), o);
  assert.strictEqual(K.guardRephrase(o, ""), o);
  assert.strictEqual(K.parseIntent('Sure: {"intent":"collected"}'), "collected");
  assert.strictEqual(K.parseIntent('{"intent":"delete_everything"}'), null);
  assert.ok(!JSON.stringify(K.intentPrompt("ilan ang overdue")).match(/₱|DP-20/), "no record is sent to the model");
});

test("follow-up questions keep the last question and its details (K3)", () => {
  let right = 0; const wrong = [];
  for (const [q1, q2, want, det] of EVAL.FOLLOWUPS) {
    const a = K.answer(q1, CTX);
    const b = K.answer(q2, CTX, null, { prev: a.context });
    const okDet = Object.entries(det).every(([k, v]) => b.slots[k] === v);
    if (b.intent === want && okDet) right++; else wrong.push(`${q1} / ${q2} → ${b.intent} ${JSON.stringify(b.slots)}`);
  }
  console.log(`  Kausap follow-ups: ${right}/${EVAL.FOLLOWUPS.length}${wrong.length ? "\n   missed: " + wrong.join("\n   missed: ") : ""}`);
  assert.ok(right / EVAL.FOLLOWUPS.length >= 0.85);
});

test("a carried-over detail can be cleared, and a new question does not inherit one", () => {
  const a = K.answer("Ilan ang overdue sa Narra?", CTX);
  const b = K.answer("last month naman", CTX, null, { prev: a.context });
  assert.strictEqual(b.slots.barangay, "Narra");
  assert.ok(b.used.some((u) => u.key === "barangay"));
  const c = K.answer("last month naman", CTX, null, { prev: a.context, drop: ["barangay"] });
  assert.ok(!c.slots.barangay);
  const d = K.answer("How much did we release this year?", CTX, null, { prev: a.context });
  assert.ok(!d.slots.barangay && d.intent === "disbursed");
});

test("misspellings are read and said (typo tolerance)", () => {
  const r = K.answer("ilan ang overdeu sa Landyan", CTX, null, EN);
  assert.strictEqual(r.intent, "overdue_count");
  assert.strictEqual(r.slots.barangay, "Landayan");
  assert.match(r.lines[0], /Read "landyan" as Landayan/);
  assert.ok(!K.slotsOf("collected versus due", { barangays: BRGYS }).slots.barangay, "ordinary words are not read as a barangay");
});

const DOCS = [
  { id: "requirements", title: "Requirements for a new borrower", text: "A new borrower's application needs: application form, government ID, certificate of indigency, voter's certificate." },
  { id: "step-release", title: "Releasing a loan", text: "The LGU Admin releases an approved loan; the loan becomes Active." },
  { id: "term:routing", title: "Routing slip", text: "The form that records who verified, prepared, investigated and approved an application." },
];
const CTXD = { ...CTX, docs: DOCS };

test("K6 how-questions are answered from the system's help and say which part", () => {
  const r = K.answer("ano ang mga kailangan na papeles", CTXD, null, EN);
  assert.strictEqual(r.intent, "howto");
  assert.deepStrictEqual(r.sources.slice(0, 1), ["requirements"]);
  assert.match(r.lines.join(" "), /From the system's help: Requirements for a new borrower/);
  const no = K.answer("what is the interest rate of the loan", CTXD);
  assert.ok(no.intent !== "howto" || /don't have that/.test(no.text), "a question the help does not cover is not answered from a loosely related passage");
});

test("K7 a missing or doubtful detail is asked once, with choices", () => {
  const r = K.answer("gumawa ng report", CTXD);
  assert.strictEqual(r.intent, "make_report");
  assert.strictEqual(r.clarify.length, 10, "one choice for each report type");
  const picked = K.answer("gumawa ng report", CTXD, { intent: "make_report", confidence: 1, by: "person" }, { add: r.clarify[3].add });
  assert.strictEqual(picked.actions[0].nav[1].type, "overdue");
  const who = K.answer("magkano ang utang ni Mendiola", CTXD);
  assert.strictEqual(who.intent, "borrower");
  assert.deepStrictEqual(who.clarify.map((o) => o.label).sort(), ["Efren E. Mendiola", "Imelda V. Mendiola"]);
});

test("K8 each figure says how it was counted", () => {
  const r = K.answer("ilan ang overdue", { ...CTXD, now: "2026-11-24 23:30:00 PHT" });
  assert.ok(r.basis.some((l) => l.startsWith("Overdue account:")) && r.basis.some((l) => /Records read at 2026-11-24 23:30:00 PHT/.test(l)));
  assert.ok(!K.answer("hello", CTXD).basis, "a greeting has no figures to explain");
});

test("K10 frustration is acknowledged, the last figure's basis is shown, and a person is named by role", () => {
  const prev = ["Overdue account: …", "As of Nov 24, 2026."];
  const r = K.answer("mali yan", { ...CTXD, can: (cap) => cap !== "app.approve" }, null, { prevBasis: prev });
  assert.strictEqual(r.intent, "frustration");
  assert.ok(prev.every((l) => r.lines.includes(l)));
  assert.strictEqual(r.handoff, "LGU Admin", "a role without approval is pointed to the LGU Admin");
  const clear = K.answer("mali ba ang overdue sa Narra?", CTXD);
  assert.strictEqual(clear.intent, "overdue_count", "a clear question that says 'mali' is still answered");
});

test("K9/K11 the event summary counts types and outcomes only", () => {
  const s = K.eventSummary([{ intent: "collected", outcome: "answered" }, { intent: "unsure", outcome: "unsure" }, { intent: "collected", outcome: "helpful" }, { intent: "collected", outcome: "not_helpful" }]);
  assert.deepStrictEqual([s.asked, s.unsure, s.unsureShare, s.rated, s.helpfulShare], [2, 1, 50, 2, 50]);
});

test("U11 breakdown answers come as small tables with a caption and column names", () => {
  const loans = ["Narra", "Narra", "Narra", "Landayan"].map((b, i) => ({ ref: `L${i}`, name: `B${i}`, barangay: b, category: "Food & Beverage", loaned: 10000, releasedOn: "2026-06-01",
    schedule: [{ dueDate: "2026-07-01", amount: 1000 }, { dueDate: "2026-08-01", amount: 1000 }], payments: i === 0 ? [] : [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }] }));
  const r = K.answer("which barangay has the most overdue", { ...CTX, loans });
  assert.strictEqual(r.intent, "worst_barangay");
  const t = r.tables[0];
  assert.deepStrictEqual(t.cols, ["Barangay", "Overdue", "Loans", "Share", "Past due"]);
  assert.deepStrictEqual(t.rows[0].slice(0, 3), ["Narra", "1", "3"]);
  assert.ok(t.caption && t.rows.every((row) => row.length === t.cols.length));
});

const E2 = require("./kausap.eval2");
const HE = require("./kausap.helpeval");
const SC = require("./kausap.score");

test("T1/T2/T3 no held-out question is in the training bank or the help wordings", () => {
  const train = new Set(K.TRAINING.map(([, t]) => t.toLowerCase()));
  const held = [...EVAL, ...E2, ...E2.NEXT].map(([, q]) => q.toLowerCase()).concat(HE.map(([q]) => q.toLowerCase()));
  assert.deepStrictEqual(held.filter((q) => train.has(q)), []);
  assert.ok(K.BANK.length >= 750 && K.HELP_QA.length >= 100, `bank ${K.BANK.length}, help wordings ${K.HELP_QA.length}`);
});

test("T3 second held-out set (173 questions) and the 'who pays next' set", () => {
  const a = SC.score(K, E2), b = SC.score(K, E2.NEXT);
  console.log(`  Kausap held-out set 2: ${a.right}/${a.total} = ${a.accuracy}% (details ${a.detailsRight}/${a.detailsTotal}); next: ${b.right}/${b.total} (details ${b.detailsRight}/${b.detailsTotal})`);
  assert.ok(a.accuracy >= 85 && b.right / b.total >= 0.85 && b.detailsRight / b.detailsTotal >= 0.8);
});

test("R2 Tagalog word forms share a root", () => {
  for (const [w, r] of [["magbabayad", "bayad"], ["nagbayad", "bayad"], ["bayaran", "bayad"], ["binayaran", "bayad"], ["susunod", "sunod"], ["kasunod", "sunod"],
                        ["nakolekta", "kolekta"], ["kolektahin", "kolekta"], ["inaprubahan", "apruba"], ["aaprubahan", "apruba"], ["nailabas", "labas"]]) assert.strictEqual(K.root(w), r, w);
  for (const w of ["kailan", "kailangan", "overdue", "barangay"]) assert.strictEqual(K.root(w), w, `${w} keeps its form`);
});

test("R1 'sino ang susunod na magbabayad' names the next payer, with overdue loans first", () => {
  const accounts = [
    { ref: "A", name: "Ana Cruz", barangay: "Narra", status: "Active", balance: 5000, due: 1000, dueDate: "2026-11-28" },
    { ref: "B", name: "Ben Dela Paz", barangay: "Cuyab", status: "Active", balance: 5000, due: 1500, dueDate: "2026-11-26" },
    { ref: "C", name: "Cora Santos", barangay: "Narra", status: "Overdue", balance: 3000, due: 900, dueDate: "2026-11-20" },
    { ref: "D", name: "Dan Reyes", barangay: "Narra", status: "Closed", balance: 0, due: 0, dueDate: "2026-11-25" },
  ];
  const r = K.answer("Sino na sunod na magbabayad?", { ...CTX, accounts }, null, EN);
  assert.strictEqual(r.intent, "due_soon");
  assert.match(r.text, /^Next to pay: Ben Dela Paz \(Cuyab\), ₱1,500, due in 2 days, Nov 26, 2026\.$/);
  assert.match(r.lines[0], /^1 loan is already overdue; they come before these\.$/);
  assert.deepStrictEqual(r.tables[0].rows.map((x) => x[0]), ["Ana Cruz"]);
  const n = K.answer("sino ang susunod sa Narra", { ...CTX, accounts }, null, EN);
  assert.match(n.text, /^Next to pay in Narra: Ana Cruz/);
});

// P4 (speed): training in slices must give exactly the model trained in one go.
test("P4 training in small slices gives the identical model, and a question mid-way finishes it", async () => {
  const ser = (m) => JSON.stringify({ W: m.W, B: m.B, i: m.intents, v: m.vocab, c: m.counts, t: m.totals, d: m.docs, k: [...m.known] });
  const whole = ser(K.train());
  const it = K.trainSteps(); let steps = 0, r;
  while (!(r = it.next()).done) steps++;
  assert.ok(steps > 50, `training should give the page back many times (got ${steps})`);
  assert.strictEqual(ser(r.value), whole);
  const path = require.resolve("../src/lib/kausap");
  delete require.cache[path]; const F = require("../src/lib/kausap");
  let slices = 0; const m = await F.warmModel({ later: (fn) => { slices++; setTimeout(fn, 0); } });
  assert.ok(slices > 5); assert.strictEqual(ser(m), whole); assert.strictEqual(F.getModel(), m);
  delete require.cache[path]; const G = require("../src/lib/kausap");
  let first = true; const p = G.warmModel({ later: (fn) => { if (first) { first = false; G.getModel(); } setTimeout(fn, 0); } });
  assert.strictEqual(ser(await p), whole);
  delete require.cache[path]; require("../src/lib/kausap");
});
