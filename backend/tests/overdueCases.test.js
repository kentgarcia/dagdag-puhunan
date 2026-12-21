"use strict";
// R3 5.2 / R8: Loans › Overdue cases. The rules the tab follows (src/shell/overdueCases.js), where it sits in the menu (src/shell/navMap.js),
// and how the Loans page uses them.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const load = (f) => import(pathToFileURL(path.join(ROOT, "src/shell", f)).href);
const fnBody = (name) => {
  const a = JSX.indexOf(`function ${name}(`);
  assert.ok(a > 0, name);
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class |\/\/ ─── )/);
  return rest.slice(0, next);
};

let C, N, K;
test.before(async () => { C = await load("overdueCases.js"); N = await load("navMap.js"); K = await load("kausapUi.js"); });
const row = (id, daysLate, group = null, extra = {}) => ({ id, daysLate, stage: daysLate > 90 ? "review" : daysLate > 30 ? "serious" : daysLate > 7 ? "overdue" : "late", group, amountPastDue: 100, ...extra });

test("R3 the day's work comes first: broken promises, then follow-ups that are due, then promises due today, then the rest; the longest late first within each", () => {
  assert.deepStrictEqual(C.CASE_WORK, ["broken", "follow_up", "promised_today"]);
  const rows = [row("a", 100), row("b", 3, "promised_today"), row("c", 5, "follow_up"), row("d", 40, "follow_up"), row("e", 2, "broken"), row("f", 60), row("g", 60, "broken")];
  assert.deepStrictEqual(C.orderCases(rows).map((r) => r.id), ["g", "e", "d", "c", "b", "a", "f"]);
  assert.deepStrictEqual(rows.map((r) => r.id), ["a", "b", "c", "d", "e", "f", "g"], "the list given is not changed");
  assert.deepStrictEqual(C.orderCases([row("y", 9), row("x", 9)]).map((r) => r.id), ["x", "y"], "the same lateness: by id, so the order is steady");
  assert.deepStrictEqual(C.orderCases([row("a", 9, "unknown-group"), row("b", 1, "broken")]).map((r) => r.id), ["b", "a"], "a group the page does not know ranks with the rest");
  assert.deepStrictEqual(C.orderCases(null), []);
});

test("R3 the figures above the list: how many are late, how much is past due, and how much of the day's work there is", () => {
  const t = C.caseTotals([row("a", 3, "broken", { amountPastDue: 100.1 }), row("b", 9, "follow_up", { amountPastDue: 200.2 }), row("c", 9, "follow_up"), row("d", 40, "promised_today"), row("e", 40)]);
  assert.deepStrictEqual(t, { late: 5, pastDue: 600.3, broken: 1, followUp: 2, promisedToday: 1, work: 4, serious: 2 }, "work is the three groups added; serious counts the stages from 31 days");
  assert.strictEqual(0.1 + 0.2 === 0.3, false, "(the sum of these two is 0.30000000000000004 in floating point)");
  assert.strictEqual(C.caseTotals([row("a", 1, null, { amountPastDue: 0.1 }), row("b", 1, null, { amountPastDue: 0.2 })]).pastDue, 0.3, "the peso total is rounded to centavos, not left with floating-point noise");
  assert.deepStrictEqual(C.caseTotals([]), { late: 0, pastDue: 0, broken: 0, followUp: 0, promisedToday: 0, work: 0, serious: 0 });
  assert.deepStrictEqual(C.caseTotals(undefined), { late: 0, pastDue: 0, broken: 0, followUp: 0, promisedToday: 0, work: 0, serious: 0 });
  const st = (stage) => C.caseTotals([{ stage, daysLate: 1, group: null }]).serious;
  assert.deepStrictEqual(["late", "overdue", "serious", "review"].map(st), [0, 0, 1, 1], "Late (1 to 7) and Overdue (8 to 30) are not seriously overdue");
  assert.strictEqual(C.caseTotals([row("a", 1, null, { amountPastDue: undefined })]).pastDue, 0, "a loan with no amount adds nothing");
});

test("R3 the stage and the group filters: 'all' is every case, otherwise exactly that stage or group", () => {
  const r = row("a", 40, "broken");
  assert.strictEqual(C.caseInStage(r, "all"), true);
  assert.strictEqual(C.caseInStage(r, "serious"), true);
  assert.strictEqual(C.caseInStage(r, "late"), false);
  assert.strictEqual(C.caseInGroup(r, "all"), true);
  assert.strictEqual(C.caseInGroup(r, "broken"), true);
  assert.strictEqual(C.caseInGroup(r, "follow_up"), false);
  assert.strictEqual(C.caseInGroup(row("b", 4), "broken"), false, "a case with no work today is in no group");
});

test("R3 what a case is waiting for, in a line: red for a broken promise, amber when someone has to act today, grey when it waits on a date", () => {
  const fmt = (d) => `<${d}>`;
  const w = (c) => C.caseWaiting(c, "2026-12-22", fmt);
  assert.deepStrictEqual(w({ group: "broken" }), { text: "Promise broken. Follow up now.", tone: "red" });
  assert.deepStrictEqual(w({ group: "promised_today" }), { text: "Promised to pay today.", tone: "amber" });
  assert.deepStrictEqual(w({ group: "follow_up", last: null }), { text: "Not contacted yet. Make the first contact.", tone: "amber" });
  assert.deepStrictEqual(w({ group: "follow_up", last: { nextActionDate: "2026-12-22" } }), { text: "Follow-up is due today.", tone: "amber" });
  assert.deepStrictEqual(w({ group: "follow_up", last: { nextActionDate: "2026-12-21" } }), { text: "Follow-up was due <2026-12-21> (1 day ago).", tone: "amber" });
  assert.deepStrictEqual(w({ group: "follow_up", last: { nextActionDate: "2026-12-17" } }), { text: "Follow-up was due <2026-12-17> (5 days ago).", tone: "amber" });
  // no work today: waiting on a promise, or on the date to come back
  assert.deepStrictEqual(w({ group: null, promiseStatus: "open", promise: { promisedDate: "2026-12-25" }, last: { nextActionDate: "2026-12-26" } }), { text: "Promised to pay on <2026-12-25>.", tone: "grey" });
  assert.deepStrictEqual(w({ group: null, last: { nextActionDate: "2026-12-26" } }), { text: "Follow up on <2026-12-26>.", tone: "grey" });
  assert.deepStrictEqual(w({ group: null, promiseStatus: "broken", promise: { promisedDate: "2026-12-10" }, last: { nextActionDate: "2026-12-26" } }), { text: "Follow up on <2026-12-26>.", tone: "grey" }, "a broken promise that was followed up is waiting on the next date, not on the promise");
  assert.deepStrictEqual(w({ group: null }), { text: "No next step recorded.", tone: "grey" });
  assert.deepStrictEqual(w(null), { text: "No next step recorded.", tone: "grey" });
  assert.strictEqual(C.caseWaiting({ group: "follow_up", last: { nextActionDate: "2026-12-22" } }, "2026-12-22").text, "Follow-up is due today.", "no formatter given: still reads");
});

test("R3 Loans has an Overdue cases tab for the roles that work late loans, after To collect; the Councilor has none; the old way in still works", () => {
  const tabs = (role) => N.NAV_ITEMS[role][0].items.find((i) => i.id === "accounts").tabs?.map((t) => t.id);
  assert.deepStrictEqual(tabs("lgu_admin"), ["accounts", "collections", "overdue"]);
  assert.deepStrictEqual(tabs("coop_officer"), ["accounts", "collections", "overdue", "ocr"]);
  assert.strictEqual(tabs("city_councilor"), undefined, "the Councilor reads accounts only, as before");
  assert.strictEqual(N.whereIs("coop_officer", "overdue"), "Loans › Overdue cases");
  assert.strictEqual(N.whereIs("lgu_admin", "overdue"), "Loans › Overdue cases");
  assert.strictEqual(N.locate("city_councilor", "overdue"), null);
  assert.strictEqual(N.locate("msme_borrower", "overdue"), null);
  assert.strictEqual(N.whereIs("coop_officer", "collections"), "Loans › To collect", "To collect is where it was");
  assert.ok(!Object.keys(N.PAGE_ALIASES).includes("overdue"), "a real page, not an alias");
  assert.strictEqual(K.AREA_OF_PAGE.overdue, "collections", "Kausap offers the collections questions on it");
});

test("R3 the Loans page draws Overdue cases from the same data as To collect, and To collect no longer carries the work chips", () => {
  const page = fnBody("CollectionsPage");
  assert.match(page, /const view = store\.embed\?\.tab === "cases" \? "cases" : "collect";/);
  assert.match(page, /\{view === "cases" \? \(\s*<OverdueCasesList rows=\{open\} store=\{store\} today=\{todayStr\} onFollow=\{setCaseId\} onPay=\{startPay\} onPenalty=\{openPenalty\} busyOf=\{busyOf\} \/>\s*\) : \(<>/);
  assert.doesNotMatch(page, /collect-work|collect-group-|fGroup/, "the work chips moved to the tab");
  assert.match(page, /action="Open Overdue cases" onAction=\{store\.goOverdue \|\| \(\(\)=>setFStatus\("Overdue"\)\)\}/, "the overdue banner leads to the tab");
  assert.match(page, /\{caseRow && <CaseDialog repay=\{caseRow\}/, "one dialog for both views");
  assert.match(page, /\{confirmPay && \(\s*<Modal soft/, "and one payment dialog");
  assert.match(JSX, /goOverdue: \(\) => handleNav\("overdue"\)/);
  assert.match(JSX, /case "collections":\s*case "overdue":\s*case "accounts": \{/);
  assert.match(JSX, /const tab = page === "collections" && canCollect \? "collect" : page === "overdue" && canCollect \? "cases" : "accounts";/);
  assert.match(JSX, /return tab === "collect" \|\| tab === "cases"\s*\? <CollectionsPage/);
  assert.match(JSX, /\{ id: "cases",    label: "Overdue cases", sub: /);
});

test("R3 the case list: only late loans, the day's work first, filters that count what they leave, and the same buttons as To collect", () => {
  const list = fnBody("OverdueCasesList");
  assert.match(list, /\.filter\(x => x\.daysLate > 0\), \[rows, today\]\);/, "a loan that is not late is not a case");
  assert.match(list, /const shown = orderCases\(base\.filter\(x => caseInStage\(x, fStage\) && caseInGroup\(x, fGroup\)\)\);/);
  assert.match(list, /const totals = caseTotals\(cases\);/, "the tiles are every case, whatever the filters");
  assert.match(list, /label="Late loans" value=\{totals\.late\}/);
  assert.match(list, /label="Past due" value=\{formatPeso\(totals\.pastDue\)\}/);
  assert.match(list, /label="Needs action today" value=\{totals\.work\}/, "the tile counts the three kinds of work, as To collect's banner does");
  assert.match(list, /label="Seriously overdue" value=\{totals\.serious\}/);
  assert.match(list, /gridTemplateColumns: isMobile \? "repeat\(2, minmax\(0, 1fr\)\)"/, "two by two on a phone, not four tall rows");
  assert.match(fnBody("ClxChip"), /whiteSpace:"nowrap", flexShrink:0/, "a chip keeps its words together, so a row of them scrolls on a phone instead of squeezing");
  assert.match(list, /const stageCount = o => base\.filter\(x => caseInGroup\(x, fGroup\) && caseInStage\(x, o\)\)\.length;/);
  assert.match(list, /const groupCount = g => base\.filter\(x => caseInStage\(x, fStage\) && caseInGroup\(x, g\)\)\.length;/);
  assert.match(list, /\{CASE_WORK\.map\(g => \(\s*<ClxChip key=\{g\} on=\{fGroup === g\}/, "the work chips come from the rule's list, in its order");
  assert.match(list, /onClick=\{\(\)=>setFGroup\(fGroup === g \? "all" : g\)\}/, "pressing a chip again clears it");
  assert.match(list, /\.\.\.DELINQUENCY_STAGES\.map\(st => \[st\.id, st\.en,/, "the stages are the delinquency stages, not a second list");
  assert.match(list, /const waiting = x => caseWaiting\(x\.c, today, formatDateLong\);/);
  assert.strictEqual((list.match(/<CaseLine c=\{x\.c\} today=\{today\} \/>/g) || []).length, 2, "the last contact and the promise, on the row and on the phone card");
  assert.match(list, /\{x\.r\.status === "Overdue" && \(\s*<div[^>]*>\s*<ClxPillBtn tone="red" icon="alert" testId="case-penalty"/, "Penalty only where To collect offers it");
  assert.match(list, /onClick=\{\(\)=>onFollow\(x\.r\.id\)\}/);
  assert.match(list, /onClick=\{\(\)=>onPay\(x\.r\)\}/);
  assert.match(list, /words\.every\(w => `\$\{x\.r\.ref\} \$\{x\.r\.name\} \$\{addressFromApps\(store\.apps, x\.r\.ref\)\}`/, "the top-bar search and the box both narrow it");
  assert.match(list, /id:"overdue", resetKey:`\$\{q\}\|\$\{store\.search \|\| ""\}\|\$\{fStage\}\|\$\{fGroup\}`/, "a new filter returns to page 1");
  assert.match(list, /\{filtered && <ClxPillBtn tone="grey" testId="cases-clear" onClick=\{\(\)=>\{ setQ\(""\); setFStage\("all"\); setFGroup\("all"\); \}\}>Clear<\/ClxPillBtn>\}/, "Clear forgets the search, the stage and the work chip");
  assert.match(list, /const filtered = !!\(q \|\| fStage !== "all" \|\| fGroup !== "all"\);/);
  assert.match(list, /title=\{cases\.length \? "No cases match these filters\." : "No late loans\."\}/);
});

test("R3 Kausap and the help know the tab", () => {
  assert.match(JSX, /^  overdue: \{ staff:"Every late loan as a case\./m);
  assert.match(JSX, /id:"step-overdue", title:"Late payments \(overdue cases\)", page: has\("overdue"\) \? "overdue" : undefined, pageTitle:"Loans › Overdue cases"/);
  assert.match(JSX, /const OVERDUE_TOUR = \[/);
  assert.match(JSX, /collections: LOANS_TOUR, overdue: OVERDUE_TOUR,/, "the LGU Admin's tour");
  assert.match(JSX, /coop_officer, \{ applications: APPLICATIONS_TOUR, overdue: OVERDUE_TOUR,/, "the Coop Officer's tour");
  for (const id of ["cases-tiles", "cases-work", "cases-stage-chips"]) assert.ok(JSX.includes(`data-testid="${id}"`), `${id} is on the page the tour points at`);
});
