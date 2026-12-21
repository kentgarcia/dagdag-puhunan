"use strict";
// R2: Kausap's panel. The rules the panel draws from (src/shell/kausapUi.js), what the engine now hands it
// (a row's "Open", a headline figure, the "Today" facts), and that the page wires them in.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const K = require("../src/lib/kausap");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
let U;
test.before(async () => { U = await import(pathToFileURL(path.join(ROOT, "src/shell/kausapUi.js")).href); });

const EN = { langPref: "en" };
const TODAY = "2026-11-24";
const day = (n) => new Date(Date.parse(TODAY) + n * 86400000).toISOString().slice(0, 10);
// A small book: three overdue loans, two due this week, one due later, one closed; three applications waiting.
const ACC = [
  { ref: "L1", name: "Ana Cruz", barangay: "Narra", status: "Overdue", balance: 4000, due: 1000, dueDate: day(-9) },
  { ref: "L2", name: "Ben Dela Paz", barangay: "Cuyab", status: "Overdue", balance: 3500, due: 900, dueDate: day(-3) },
  { ref: "L3", name: "Cora Santos", barangay: "Narra", status: "Overdue", balance: 2500, due: 800, dueDate: day(-1) },
  { ref: "L4", name: "Dan Reyes", barangay: "Landayan", status: "Active", balance: 6000, due: 1500, dueDate: day(2) },
  { ref: "L5", name: "Eva Lim", barangay: "Narra", status: "Active", balance: 5000, due: 1200, dueDate: day(6) },
  { ref: "L6", name: "Gil Tan", barangay: "Cuyab", status: "Active", balance: 5000, due: 1100, dueDate: day(20) },
  { ref: "L7", name: "Hana Ong", barangay: "Narra", status: "Closed", balance: 0, due: 0, dueDate: day(1) },
];
const LOANS = ACC.map((a) => ({ ref: a.ref, name: a.name, barangay: a.barangay, category: "Sari-Sari Store", status: a.status === "Closed" ? "Closed" : a.status, loaned: 10000, balance: a.balance,
  releasedOn: "2026-06-01", schedule: [{ dueDate: a.dueDate, amount: a.due }], payments: [] }));
const APPS = [
  { ref: "DP-1", name: "Ivy Co", barangay: "Narra", status: "Under CI", amount: 20000, submitted: "2026-11-01" },
  { ref: "DP-2", name: "Jun Uy", barangay: "Cuyab", status: "Under CI", amount: 15000, submitted: "2026-11-05" },
  { ref: "DP-3", name: "Kim Go", barangay: "Narra", status: "Pending", amount: 10000, submitted: "2026-11-20" },
];
const RISK = { loans: ACC.filter((a) => a.status === "Active").map((a, i) => ({ ref: a.ref, name: a.name, barangay: a.barangay, status: a.status, score: 60 - i, band: "Watch", reasons: [{ text: "paid late" }] })) };
const caps = (list) => (c) => list.includes(c);
const ctxFor = (can, extra = {}) => ({ loans: LOANS, apps: APPS, today: TODAY, accounts: ACC, risk: RISK, barangays: ["Narra", "Cuyab", "Landayan"], categories: ["Sari-Sari Store"], can, ...extra });
const ADMIN = ctxFor(caps(["view.program", "app.approve", "payment.record"]));
const COOP = ctxFor(caps(["payment.record", "app.verify"]));
const COUNCIL = ctxFor(caps(["view.program"]));

const WANT = {
  "How many loans are overdue?": "overdue_count", "Who should I visit first?": "visit_first", "Who is due this week?": "due_soon", "What needs my decision?": "needs_decision",
  "Pending verification": "pending_verification", "What changed compared to last month?": "compare", "How much did we collect last month?": "collected",
  "Make the collection report for last month": "make_report", "Plan a collection round": "plan_route", "What is our repayment rate?": "repayment_rate",
  "How much did we release this year?": "disbursed", "Which barangay has the most overdue?": "worst_barangay", "Which business type pays best?": "sector", "What should I do today?": "todo",
};

// ── what the start screen offers ───────────────────────────────────────────────────────────────────────

test("R2 every question the start screen offers is read as the question it is (never 'unsure', never refused)", () => {
  for (const role of U.kausapRoles()) for (const q of U.kausapQuestions(role)) {
    assert.ok(WANT[q], `no expected reading for "${q}"`);
    const r = K.answer(q, ADMIN, null, EN);
    assert.strictEqual(r.intent, WANT[q], `${role}: "${q}" was read as ${r.intent}`);
  }
});

test("R2 groups: three roles have the assistant, the others do not; no question twice; every group has two to three questions", () => {
  assert.deepStrictEqual([...U.kausapRoles()].sort(), ["city_councilor", "coop_officer", "lgu_admin"]);
  for (const role of U.kausapRoles()) {
    const g = U.kausapGroups(role, "dashboard");
    assert.ok(g.length >= 2, role);
    const all = g.flatMap((x) => x.items);
    assert.strictEqual(new Set(all).size, all.length, `${role} repeats a question`);
    for (const x of g) assert.ok(x.items.length >= 1 && x.items.length <= 3, `${role}/${x.id}`);
  }
  assert.deepStrictEqual(U.kausapGroups("msme_borrower", "dashboard"), []);
  assert.deepStrictEqual(U.kausapGroups("super_admin", "dashboard"), []);
});

test("R2 the page open decides which group comes first, and Loans leads with who to visit and who pays", () => {
  const home = U.kausapGroups("lgu_admin", "dashboard");
  assert.ok(home.every((g) => !g.here), "no group is 'for this page' on Home");
  assert.deepStrictEqual(home.map((g) => g.id), ["collections", "decisions", "reports"]);
  const loans = U.kausapGroups("lgu_admin", "accounts");
  assert.strictEqual(loans[0].id, "collections"); assert.ok(loans[0].here);
  assert.deepStrictEqual(loans[0].items.slice(0, 2), ["Who should I visit first?", "Who is due this week?"]);
  assert.strictEqual(loans[0].items.length, 3, "the page's own group shows one more question");
  const tight = U.kausapGroups("lgu_admin", "accounts", { perGroup: 1 });
  assert.deepStrictEqual(tight.map((g) => g.items.length), [2, 1, 1], "one more only for the page's group, never two");
  const apps = U.kausapGroups("lgu_admin", "applications");
  assert.strictEqual(apps[0].id, "decisions"); assert.ok(apps[0].here);
  assert.strictEqual(U.kausapGroups("lgu_admin", "reports")[0].id, "reports");
  assert.strictEqual(U.kausapGroups("coop_officer", "verification")[0].id, "decisions");
  assert.strictEqual(U.kausapGroups("city_councilor", "monitoring")[0].id, "reports");
  // every page of every staff menu either belongs to a group or leaves the order alone
  for (const [page, area] of Object.entries(U.AREA_OF_PAGE)) assert.ok(["collections", "decisions", "reports"].includes(area), page);
});

test("R2 a role is only offered questions its role can have answered (the Councilor is not offered a decision queue or a collection round)", () => {
  const q = (r) => U.kausapQuestions(r);
  assert.ok(!q("city_councilor").some((x) => /decision|collection round|verification|visit/i.test(x)), "councilor");
  assert.ok(!q("coop_officer").some((x) => /decision/i.test(x)), "coop officer does not decide");
  assert.ok(q("coop_officer").includes("Plan a collection round"));
  for (const r of U.kausapRoles()) for (const x of q(r)) {
    const a = K.answer(x, r === "city_councilor" ? COUNCIL : r === "coop_officer" ? COOP : ADMIN, null, EN);
    assert.ok(!["unsure", "guard"].includes(a.intent), `${r}: ${x}`);
  }
});

// ── Today: three live facts, counted by the answers' own code ─────────────────────────────────────────

test("R2 the Today facts are counted from the same records as the answers they open, and say the same number", () => {
  const facts = K.todayFacts(ADMIN);
  assert.deepStrictEqual(facts.map((f) => f.key), ["overdue", "decision", "due"]);
  const byKey = Object.fromEntries(facts.map((f) => [f.key, f]));
  assert.strictEqual(byKey.overdue.n, 3); assert.strictEqual(byKey.decision.n, 2); assert.strictEqual(byKey.due.n, 2, "L4 and L5 are due within 7 days; L6 later, L7 closed");
  assert.strictEqual(byKey.overdue.text, "3 overdue");
  for (const f of facts) {
    const a = K.answer(f.ask, ADMIN, null, EN);
    assert.ok(!["unsure", "guard"].includes(a.intent), f.ask);
    if (f.key === "overdue") assert.strictEqual(a.headline.value, String(f.n));
    if (f.key === "decision") assert.strictEqual(a.headline.value, String(f.n));
    if (f.key === "due") assert.match(a.text, new RegExp(`^${f.n} loans? (is|are) due in the next 7 days`));
  }
});

test("R2 Today: 'due this week' counts today through the seventh day, as the answer does", () => {
  const edge = { ...ADMIN, accounts: ACC.concat([{ ref: "E1", name: "Edge Seven", barangay: "Narra", status: "Active", balance: 900, due: 100, dueDate: day(7) }, { ref: "E2", name: "Edge Eight", barangay: "Narra", status: "Active", balance: 900, due: 100, dueDate: day(8) },
    { ref: "E0", name: "Edge Today", barangay: "Narra", status: "Active", balance: 900, due: 100, dueDate: day(0) }]) };
  const f = K.todayFacts(edge).find((x) => x.key === "due");
  assert.strictEqual(f.n, 4, "L4 (day 2), L5 (day 6), E1 (day 7) and E0 (today); not E2 (day 8)");
  assert.match(K.answer(f.ask, edge, null, EN).text, /^4 loans are due in the next 7 days/);
});

test("R2 Today: each role sees what it can act on, overdue first, never more than three", () => {
  assert.deepStrictEqual(K.todayFacts(COOP).map((f) => f.key), ["overdue", "verify", "due"]);
  assert.deepStrictEqual(K.todayFacts(COUNCIL).map((f) => f.key), ["overdue", "rate"]);
  assert.strictEqual(K.todayFacts(COOP).find((f) => f.key === "verify").n, 1, "one application is Pending");
  const everything = K.todayFacts(ctxFor(() => true));
  assert.strictEqual(everything.length, 3); assert.strictEqual(everything[0].key, "overdue");
  assert.deepStrictEqual(K.todayFacts({ ...ADMIN, loans: [], apps: [], accounts: [] }).map((f) => [f.key, f.n]), [["overdue", 0], ["decision", 0], ["due", 0]]);
  const rate = K.todayFacts(COUNCIL).find((f) => f.key === "rate");
  assert.match(rate.text, /repaid$/);
  assert.ok(!K.answer(rate.ask, COUNCIL, null, EN).intent.match(/unsure|guard/));
});

// ── what an answer carries ─────────────────────────────────────────────────────────────────────────────

test("R2-A4 every answer that lists borrowers or applications gives each row an Open that names exactly that record", () => {
  const asked = [["Who should I visit first?", ADMIN], ["Who is due this week?", ADMIN], ["Who is due next?", ADMIN], ["What needs my decision?", ADMIN], ["Sino ang susunod na magbabayad?", ADMIN]];
  let seen = 0;
  for (const [q, ctx] of asked) {
    const r = K.answer(q, ctx, null, EN);
    for (const t of r.tables.filter((x) => /^(Borrower|Application)$/.test(x.cols[0]))) {
      seen++;
      assert.ok(t.opens, `${q}: "${t.caption}" has no Open`);
      assert.strictEqual(t.opens.length, t.rows.length, `${q}: one Open per row`);
      t.rows.forEach((row, i) => {
        const o = t.opens[i], page = t.cols[0] === "Application" ? "applications" : "accounts";
        assert.strictEqual(o.nav[0], page, q); assert.deepStrictEqual(o.nav[1].refs, [o.ref]); assert.strictEqual(o.nav[1].label, row[t.cols[0] === "Application" ? 1 : 0]);
        if (page === "applications") { assert.strictEqual(o.nav[1].openRef, o.ref); assert.strictEqual(row[0], o.ref); }
        else assert.ok(ACC.some((a) => a.ref === o.ref && a.name === row[0]), `${q}: ${row[0]} opens ${o.ref}`);
      });
    }
  }
  assert.ok(seen >= 4, `only ${seen} record tables checked`);
});

test("R2 'what needs my decision' lists the waiting applications as rows, five at most, and says how many more", () => {
  const many = { ...ADMIN, apps: Array.from({ length: 8 }, (_, i) => ({ ref: `DP-${i}`, name: `Borrower ${i}`, barangay: "Narra", status: "Under CI", amount: 10000 + i, submitted: `2026-11-0${i + 1}` })) };
  const r = K.answer("What needs my decision?", many, null, EN);
  assert.strictEqual(r.tables[0].rows.length, 5); assert.strictEqual(r.tables[0].opens.length, 5);
  assert.ok(r.lines.some((l) => /^And 3 more/.test(l)));
  const six = K.answer("What needs my decision?", { ...many, apps: many.apps.slice(0, 6) }, null, EN);
  assert.strictEqual(six.tables[0].rows.length, 5); assert.ok(six.lines.some((l) => /^And 1 more/.test(l)), "the sixth is counted, not dropped");
  const five = K.answer("What needs my decision?", { ...many, apps: many.apps.slice(0, 5) }, null, EN);
  assert.ok(!five.lines.some((l) => /^And /.test(l)));
  assert.strictEqual(r.headline.value, "8");
  assert.strictEqual(r.actions[0].nav[0], "applications");
  const none = K.answer("What needs my decision?", { ...ADMIN, apps: [] }, null, EN);
  assert.deepStrictEqual(none.tables, []); assert.strictEqual(none.headline.value, "0");
});

test("R2 headline figures: the number the answer is about, in English and Filipino, and none where there is no figure", () => {
  const o = K.answer("How many loans are overdue?", ADMIN, null, EN);
  assert.deepStrictEqual(o.headline, { value: "3", label: "loans overdue" });
  const one = K.answer("How many loans are overdue?", { ...ADMIN, loans: LOANS.filter((l) => l.ref !== "L2" && l.ref !== "L3") }, null, EN);
  assert.deepStrictEqual(one.headline, { value: "1", label: "loan overdue" });
  const fil = K.answer("Ilan ang overdue?", ADMIN);
  assert.strictEqual(fil.headline.value, "3"); assert.match(fil.headline.label, /overdue/);
  assert.match(K.answer("What is our repayment rate?", ADMIN, null, EN).headline.value, /%$/);
  assert.match(K.answer("How much did we collect last month?", ADMIN, null, EN).headline.value, /^₱/);
  assert.strictEqual(K.answer("hello", ADMIN, null, EN).headline, undefined);
  assert.strictEqual(K.answer("What changed compared to last month?", ADMIN, null, EN).headline, undefined, "a comparison has no single figure");
  assert.strictEqual(K.answer("Pending verification", ctxFor(caps(["app.verify"])), null, EN).headline.value, "1");
});

test("R2 the engine in the page is the same code as the engine in the API (the parts this change touched)", () => {
  const lines = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean);
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/kausap.js"), "utf8");
  const a = lines(api.slice(api.indexOf("function answerCore"), api.indexOf("module.exports")));
  const ui = JSX.slice(JSX.indexOf("function answerCore"), JSX.indexOf("return { TRAINING, INTENTS"));
  const b = lines(ui);
  assert.ok(a.length > 400, "region found");
  assert.deepStrictEqual(b, a);
  assert.ok(/answer, todayFacts, intentPrompt/.test(JSX), "the page's engine exports todayFacts");
});

test("R2 slice 2 the whole engine is the same in the page and the API: the question words, the classifier, and the training bank", () => {
  const lines = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean);
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/kausap.js"), "utf8");
  const top = lines(api.slice(api.indexOf("const INTENT_HELP"), api.indexOf("function answerCore")));
  const uiTop = lines(JSX.slice(JSX.indexOf("const INTENT_HELP"), JSX.indexOf("function answerCore")));
  assert.ok(top.length > 500, "region found");
  assert.deepStrictEqual(uiTop, top);
  // the training bank is copied into the page as data
  const bank = require("../src/lib/kausapBank");
  const m = JSX.match(/\n  const BANK = (\[\[.*\]\]);\n/);
  assert.ok(m, "the page holds the bank");
  assert.deepStrictEqual(JSON.parse(m[1]), bank);
});

// ── the panel's geometry and what fits ────────────────────────────────────────────────────────────────

test("R2-A6 'Ask Kausap about this': three questions per record, each read as what it offers in both languages, with the record passed in", () => {
  const late = U.aboutOfLoan({ ref: "L1", name: "Ana Cruz", status: "Overdue" }), onTime = U.aboutOfLoan({ ref: "L4", name: "Dan Reyes", status: "Active" }), app = U.aboutOfApplication({ ref: "DP-1", name: "Ivy Co", status: "Under CI" });
  assert.deepStrictEqual(late, { kind: "loan", ref: "L1", name: "Ana Cruz", late: true }); assert.strictEqual(onTime.late, false);
  assert.deepStrictEqual(app, { kind: "application", ref: "DP-1", name: "Ivy Co", late: false });
  assert.strictEqual(U.aboutOfLoan(null), null); assert.strictEqual(U.aboutOfLoan({ ref: "L1" }), null); assert.strictEqual(U.aboutOfApplication({ name: "x" }), null);
  const ADMIN2 = { ...ADMIN, contacts: [], historyOf: () => ({ history: { loanCount: 0 }, label: { en: "none", fil: "wala" }, refs: [], possible: 0 }) };
  const WANT_ABOUT = [[late, ["borrower", "credit_history", "comaker"]], [onTime, ["borrower", "credit_history", "comaker"]], [app, ["borrower", "credit_history", "comaker"]]];
  for (const [about, intents] of WANT_ABOUT) for (const lang of ["en", "fil"]) {
    const qs = U.aboutQuestions(about, lang);
    assert.strictEqual(qs.length, 3); assert.strictEqual(new Set(qs).size, 3);
    qs.forEach((q, i) => {
      const r = K.answer(q, ADMIN2, null, { langPref: lang, about });
      assert.strictEqual(r.intent, intents[i], `${lang}: "${q}" → ${r.intent}`);
      assert.match(r.text + r.lines.join(" "), new RegExp(about.name), `${q}: names the borrower`);
    });
  }
  assert.match(K.answer(U.aboutQuestions(late)[0], ADMIN, null, { ...EN, about: late }).text, /^Ana Cruz \(L1,/);
  assert.match(K.answer(U.aboutQuestions(app)[0], ADMIN, null, { ...EN, about: app }).text, /Application DP-1 is Under CI/);
  assert.deepStrictEqual(U.aboutQuestions(late), ["Why is this overdue?", "Payment history", "Who vouches for this borrower?"], "a late loan: why");
  assert.deepStrictEqual(U.aboutQuestions(onTime), ["How much is still owed?", "Payment history", "Who vouches for this borrower?"], "a loan that is not late: how much is owed");
  assert.deepStrictEqual(U.aboutQuestions(app), ["What is the status of this application?", "Payment history", "Who vouches for this borrower?"], "an application: its status");
  assert.deepStrictEqual(U.aboutQuestions(late, "fil"), ["Bakit overdue ito?", "Kasaysayan ng bayad", "Sino ang nagpapatunay sa borrower na ito?"]);
  assert.deepStrictEqual(U.aboutQuestions(null), []);
  assert.notStrictEqual(U.aboutQuestions(late, "fil")[0], U.aboutQuestions(late, "en")[0]);
  assert.ok(U.canAskAbout("lgu_admin") && U.canAskAbout("coop_officer") && U.canAskAbout("city_councilor") && !U.canAskAbout("msme_borrower") && !U.canAskAbout(undefined));
});

test("R2-A6 the page: a loan row and an application file open the panel on that record; the panel shows the chip, passes the record with every question, and a new chat forgets it", () => {
  assert.match(JSX, /aboutOfLoan, aboutOfApplication, aboutQuestions, canAskAbout \} from "\.\/shell\/kausapUi\.js"/);
  // the Loans row: a small round button on a wide screen, "Ask Kausap" under More on a phone; only for roles that have the assistant
  assert.match(JSX, /const askAbout = \(\) => kausapAskOpen\(\{ about: aboutOfLoan\(r\) \}\);/);
  assert.match(JSX, /const ask = canAskAbout\(user\.role\) && \(block\s*\? <ClxPillBtn[^\n]*testId="account-ask-kausap" onClick=\{askAbout\}/);
  assert.match(JSX, /<MoreActions>\{history\}\{plan\}\{ask\}<\/MoreActions>/);
  assert.match(JSX, /return \(<>\{history\}\{ask\}\{record\}\{plan\}<\/>\);/);
  // the application file closes its window first (it would sit over the panel) and then opens the panel on that application
  assert.match(JSX, /\{canAskAbout\(user\.role\) && \(\s*<div[^>]*>\s*<ClxPillBtn[^>]*testId="app-ask-kausap" onClick=\{\(\)=>\{ const about = aboutOfApplication\(selected\); setSelected\(null\); kausapAskOpen\(\{ about \}\); \}\}/);
  // the panel: listens for the record, shows the chip and the questions, passes the record with each question and each retry
  assert.match(JSX, /const a = e\.detail\?\.about; if \(a\?\.ref && a\?\.name\) \{ setAbout\(a\); setAboutUsed\(false\); \} setOpen\(true\);/);
  assert.match(JSX, /about: on = about, echo = null/);
  assert.match(JSX, /store\.kausapAsk\?\.\(t, \{ useLocal: local, prev, drop, pick, add, about: on,/);
  assert.match(JSX, /asked:\{ q:t, prev, drop, pick, add, about: on \}/); assert.match(JSX, /retry: failed \? \{ t, opts: \{ prev, drop, pick, add, about: on \} \} : null/);
  assert.match(JSX, /pending\.current = \{ t, opts: \{ prev, drop, pick, add, about: on, echo \} \};/);
  assert.match(JSX, /about: m\.asked\.about, record: false/);
  assert.match(JSX, /about: on \? `\$\{on\.ref\} · \$\{on\.name\}` : null/);
  assert.match(JSX, /data-testid="kausap-about-chip"/); assert.match(JSX, /data-testid="kausap-about-clear"[^>]*onClick=\{\(\) => \{ setAbout\(null\); setAboutUsed\(false\); \}\}/);
  assert.match(JSX, /\{!aboutUsed && \(\s*<div data-testid="kausap-about-questions"/); assert.match(JSX, /aboutQuestions\(about, langPref === "fil" \? "fil" : "en"\)/);
  assert.match(JSX, /if \(on\) setAboutUsed\(true\);/);
  assert.match(JSX, /const clearChat = \(\) => \{[^\n]*setAbout\(null\); setAboutUsed\(false\); \};/);
  // the store hands it to the engine
  assert.match(JSX, /const kausapAnswer = async \(message, \{[^}]*add = null, about = null,/);
  assert.match(JSX, /const opts = \{ prev, drop, add, about, prevBasis,/);
  assert.match(JSX, /const kausapAsk = async \(message, \{[^}]*add = null, about = null,[^\n]*\n\s*const r = await kausapAnswer\(message, \{ useLocal, prev, drop, pick, add, about,/);
});

test("R2 panel width: 420 by default, 640 when larger, 520 docked only where the page keeps room, the whole width on a phone", () => {
  assert.strictEqual(U.panelWidth("normal", 1366, false), 420);
  assert.strictEqual(U.panelWidth("wide", 1366, false), 640);
  assert.strictEqual(U.panelWidth("wide", 600, false), 564, "larger never passes the screen");
  assert.strictEqual(U.panelWidth("dock", 1366, false), 520);
  assert.strictEqual(U.panelWidth("dock", 1099, false), 420, "no room to push the page: it floats instead");
  assert.strictEqual(U.panelWidth("dock", 390, true), 390);
  assert.ok(U.canDock(1100) && !U.canDock(1099) && !U.canDock(undefined));
});

test("R2 phone sheet: as tall as the visible area, and above the keyboard when it is up", () => {
  assert.deepStrictEqual(U.sheetBox({ innerHeight: 800, vvHeight: 800, vvOffsetTop: 0, topInset: 60 }), { bottom: 0, height: 740, keyboard: 0 });
  assert.deepStrictEqual(U.sheetBox({ innerHeight: 800, vvHeight: 500, vvOffsetTop: 0, topInset: 60 }), { bottom: 300, height: 440, keyboard: 300 }, "keyboard 300 high");
  assert.strictEqual(U.sheetBox({ innerHeight: 800, vvHeight: 500, vvOffsetTop: 100, topInset: 60 }).bottom, 200, "the browser scrolled the page up by 100");
  assert.strictEqual(U.sheetBox({ innerHeight: 800, vvHeight: 200, vvOffsetTop: 0, topInset: 60 }).height, 240, "never smaller than something that can be used");
  assert.strictEqual(U.sheetBox({ innerHeight: 800 }).bottom, 0, "no visualViewport: nothing is moved");
});

test("R2-A1 a table of three or more columns becomes cards on a narrow panel; it is a table only where it fits", () => {
  const cols = ["Borrower", "Barangay", "Instalment", "Due"];
  assert.ok(U.showAsCards(cols, 420) && U.showAsCards(cols, 390) && U.showAsCards(cols, 520));
  assert.ok(!U.showAsCards(cols, 640));
  assert.ok(!U.showAsCards(["Barangay", "Overdue"], 420), "two columns fit");
  assert.ok(U.showAsCards(["Application", "Borrower", "Amount"], 420), "three columns already do not");
  assert.deepStrictEqual(U.cardOf(cols, ["Ana", "Narra", "₱1,000", "Nov 28"]), { title: "Ana", pairs: [["Barangay", "Narra"], ["Instalment", "₱1,000"], ["Due", "Nov 28"]] });
  assert.deepStrictEqual(U.cardOf(["A", "B", "C"], ["x", "", "z"]).pairs, [["C", "z"]], "an empty cell is left out");
});

test("R2 evidence rows: five at most when each row can be opened; the rest are counted, not dropped silently", () => {
  const rows = Array.from({ length: 10 }, (_, i) => [`B${i}`]);
  const opens = rows.map((_, i) => ({ ref: `R${i}` }));
  const e = U.evidenceRows({ rows, opens });
  assert.strictEqual(e.rows.length, 5); assert.strictEqual(e.opens.length, 5); assert.strictEqual(e.hidden, 5);
  const plain = U.evidenceRows({ rows });
  assert.strictEqual(plain.rows.length, 10); assert.strictEqual(plain.hidden, 0); assert.strictEqual(plain.opens, null);
  assert.deepStrictEqual(U.splitActions([{ label: "a" }, { label: "b" }, { label: "c" }]), { primary: { label: "a" }, more: [{ label: "b" }, { label: "c" }] });
  assert.deepStrictEqual(U.splitActions([]), { primary: null, more: [] });
});

test("R2 follow-ups: three at most, no repeats", () => {
  assert.deepStrictEqual(U.limitFollowups(["a", "b", "a", "c", "d"]), ["a", "b", "c"]);
  assert.deepStrictEqual(U.limitFollowups(undefined), []);
  for (const [intent, list] of Object.entries(K.FOLLOWUPS_EN)) assert.ok(U.limitFollowups(list).length === list.length || list.length > 3, intent);
});

// ── the page ──────────────────────────────────────────────────────────────────────────────────────────

test("R2 the page: the way in is the top bar's button, the bubble is an option, and the old fixed chips are gone", () => {
  assert.ok(/import \{[^}]*kausapGroups[^}]*\} from "\.\/shell\/kausapUi\.js"/.test(JSX));
  assert.ok(!/KAUSAP_CHIPS/.test(JSX), "the role-only chip list is replaced by kausapGroups");
  assert.ok(/<KausapTopButton user=\{user\} isMobile=\{isMobile\} \/>/.test(JSX) && /user\?\.role !== "msme_borrower" && <KausapTopButton/.test(JSX), "staff only");
  assert.ok(/localStorage\.getItem\(BUBBLE_KEY\) === "1"/.test(JSX), "the floating button is off until chosen");
  assert.ok(/const bubbleShow = bubbleOn && !isMobile;/.test(JSX), "a phone never gets a floating button");
  assert.ok(!/document\.querySelector\('\[data-testid="kausap-open"\]'\)\?\.click\(\)/.test(JSX), "Help opens Kausap by event, not by clicking a bubble that may not be there");
  assert.ok(/act\(\(\) => kausapAskOpen\(\)\)/.test(JSX));
  assert.ok(/css:'\[data-testid="kausap-top"\]'/.test(JSX), "the tour points at the top-bar button");
  assert.ok(!/kausap-welcome|setWelcome/.test(JSX), "the welcome note that covered tiles is gone");
  assert.ok(/kausapToday,? /.test(JSX) && /const kausapContext = /.test(JSX), "the start screen and the answers are counted from one context");
});

test("R2 the panel: docked it does not close when the page is clicked; opening a record keeps the chat; the phone gets a sheet; borders are longhand", () => {
  assert.ok(/if \(!open \|\| dock\) return;/.test(JSX), "outside clicks are ignored while docked");
  assert.ok(/const go = nav => \{ onNav\(nav\[0\], nav\[1\]\); if \(!dock\) \{ setBack\(true\); doClose\(true\); \} \};/.test(JSX));
  assert.ok(/data-mode=\{isMobile \? "sheet"/.test(JSX));
  assert.ok(/const groups = kausapGroups\(user\.role, page\);/.test(JSX), "the questions follow the page that is open");
  assert.ok(/new CustomEvent\("dp-kausap-open"/.test(JSX) && /new CustomEvent\("dp-kausap-state"/.test(JSX));
  assert.ok(/Back to answer/.test(JSX));
  assert.ok(/html\.dp-kausap-docked \[class\^="tier-"\] \{ padding-right:var\(--kausap-dock/.test(JSX));
  assert.ok(/@media \(pointer: coarse\), \(max-width: 767px\)[\s\S]{0,200}min-height:44px/.test(JSX), "touch targets are 44 px");
  assert.ok(!/border:`1px solid \$\{G\.border\}`, \.\.\.panelShape/.test(JSX), "no border shorthand beside the shape's own borders");
  const header = JSX.slice(JSX.indexOf('data-testid="kausap-header"'), JSX.indexOf("{menu && ("));
  assert.strictEqual((header.match(/<button /g) || []).length, 4, "R2-A2: four controls in the header (New chat, History, ⋯, Minimise)");
});

test("R2 nothing in the answer shows the engine's internals on the start screen, and the paragraph is behind a Tips link", () => {
  assert.ok(!/Ready · built-in engine/.test(JSX), "the engine sentence is not in the header");
  assert.ok(/data-testid="kausap-about"/.test(JSX) && /About Kausap/.test(JSX));
  assert.ok(/data-testid="kausap-tips"/.test(JSX));
  assert.ok(/Ask in English, Filipino or Taglish\./.test(JSX));
});
