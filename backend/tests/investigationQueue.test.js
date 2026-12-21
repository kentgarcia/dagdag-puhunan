"use strict";
// R3 5.2: the Credit Investigation page is gone; the Applications list is the investigation queue. The rules the list follows for it
// (src/shell/investigation.js, src/shell/listFilters.js), the alias that keeps the old page id working (src/shell/navMap.js), and how the page uses them.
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

let I, L, N, S;
test.before(async () => { I = await load("investigation.js"); L = await load("listFilters.js"); N = await load("navMap.js"); S = await load("searchIndex.js"); });
const STAGES = [{ key: "assigned", label: "Assigned" }, { key: "field", label: "Field visit" }, { key: "employment", label: "Employment check" }, { key: "scoring", label: "Assessment" }, { key: "completed", label: "Completed" }];
const underCI = (extra = {}) => ({ status: "Under CI", ref: "DP-1", ...extra });

test("R3 a row under investigation names its stage: grey before the first step, amber while it is done, green when the report is in", () => {
  const chip = (app, inv) => I.investigationChip(app, inv, { stages: STAGES });
  assert.deepStrictEqual(chip(underCI(), null), { text: "Investigation \u00b7 Assigned", tone: "grey" }, "no record yet counts as the first stage");
  assert.deepStrictEqual(chip(underCI(), { stage: "assigned" }), { text: "Investigation \u00b7 Assigned", tone: "grey" });
  assert.deepStrictEqual(chip(underCI(), { stage: "field" }), { text: "Investigation \u00b7 Field visit", tone: "amber" });
  assert.deepStrictEqual(chip(underCI(), { stage: "employment" }), { text: "Investigation \u00b7 Employment check", tone: "amber" });
  assert.deepStrictEqual(chip(underCI(), { stage: "scoring" }), { text: "Investigation \u00b7 Assessment", tone: "amber" });
  assert.deepStrictEqual(chip(underCI({ ciDecision: { recommendation: "Recommended for Approval" } }), { stage: "scoring" }), { text: "Investigation \u00b7 Report in", tone: "green" });
  assert.deepStrictEqual(chip(underCI(), { stage: "completed", completedAt: "2026-12-01" }), { text: "Investigation \u00b7 Report in", tone: "green" }, "a completed record is a report that is in");
  assert.deepStrictEqual(chip(underCI(), { stage: "field" }).text, "Investigation \u00b7 Field visit");
  assert.deepStrictEqual(I.investigationChip(underCI(), { stage: "visit2" }, { stages: STAGES }), { text: "Investigation \u00b7 visit2", tone: "amber" }, "a stage the table does not know is named as it is, not hidden");
  assert.deepStrictEqual(I.investigationChip(underCI(), { stage: "field" }), { text: "Investigation \u00b7 field", tone: "amber" }, "no stage table given: the key");
});

test("R3 a row says nothing about the investigation of a file that has none yet, or that moved on", () => {
  for (const st of ["Pending", "Under Verification", "Approved", "Released", "Active", "Overdue", "Closed", "Rejected"])
    assert.strictEqual(I.investigationChip({ status: st }, { stage: "field" }, { stages: STAGES }), null, st);
  assert.strictEqual(I.investigationChip(null, null), null);
});

test("R3 the stage filter: every file for 'all', otherwise the files at that stage; a record never moved on is at the first", () => {
  assert.strictEqual(I.investigationStage(null), "assigned");
  assert.strictEqual(I.investigationStage({}), "assigned");
  assert.strictEqual(I.investigationStage({ stage: "scoring" }), "scoring");
  assert.strictEqual(I.investigationAtStage(null, "all"), true);
  assert.strictEqual(I.investigationAtStage({ stage: "field" }, "all"), true);
  assert.strictEqual(I.investigationAtStage({ stage: "field" }, "field"), true);
  assert.strictEqual(I.investigationAtStage({ stage: "field" }, "scoring"), false);
  assert.strictEqual(I.investigationAtStage(null, "assigned"), true, "no record: the first stage");
  assert.strictEqual(I.investigationAtStage(null, "field"), false);
});

test("R3 the submission date: a preset is the last so many days, a custom range is two dates, and a file with no date is in no range", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const dateOf = (d) => d.toISOString().slice(0, 10);
  assert.deepStrictEqual(L.rangeOf("any", {}, { now, dateOf }), { from: "", to: "" });
  assert.deepStrictEqual(L.rangeOf("7", {}, { now, dateOf }), { from: "2026-12-15", to: "" });
  assert.deepStrictEqual(L.rangeOf("30", {}, { now, dateOf }), { from: "2026-11-22", to: "" });
  assert.deepStrictEqual(L.rangeOf("90", {}, { now, dateOf }), { from: "2026-09-23", to: "" });
  assert.deepStrictEqual(L.rangeOf("custom", { from: "2026-01-01", to: "2026-02-01" }, { now, dateOf }), { from: "2026-01-01", to: "2026-02-01" });
  assert.deepStrictEqual(L.rangeOf("custom", {}, { now, dateOf }), { from: "", to: "" }, "two empty boxes are no range");
  assert.deepStrictEqual(L.rangeOf("nonsense", {}, { now, dateOf }), { from: "", to: "" });
  assert.deepStrictEqual(L.RANGE_ORDER, ["any", "7", "30", "90", "custom"], "offered with 'any' first, as the menu reads");
  assert.deepStrictEqual([...L.RANGE_ORDER].sort(), Object.keys(L.RANGE_PRESETS).sort(), "every preset is offered, and none else");
  assert.strictEqual(L.rangeOf("7", {}, { now }).from, "2026-12-15", "the default date is the ISO one");
  assert.strictEqual(L.inRange("2026-12-01", { from: "", to: "" }), true);
  assert.strictEqual(L.inRange(undefined, { from: "", to: "" }), true, "no range: every file, dated or not");
  assert.strictEqual(L.inRange(undefined, { from: "2026-12-01", to: "" }), false, "a range: a file with no date is not in it");
  assert.strictEqual(L.inRange("2026-12-01", { from: "2026-12-01", to: "" }), true, "the first day counts");
  assert.strictEqual(L.inRange("2026-11-30", { from: "2026-12-01", to: "" }), false);
  assert.strictEqual(L.inRange("2026-12-31", { from: "", to: "2026-12-31" }), true, "the last day counts");
  assert.strictEqual(L.inRange("2027-01-01", { from: "", to: "2026-12-31" }), false);
  assert.strictEqual(L.inRange("2026-12-15", { from: "2026-12-01", to: "2026-12-31" }), true);
  assert.strictEqual(L.inRange("2026-12-15"), true, "no range given");
});

test("R3 the old page id opens the Applications list on the files Under CI; a link's own filter wins", () => {
  assert.strictEqual(N.PAGE_ALIASES.ci.to, "applications");
  const r = N.resolvePage("ci");
  assert.strictEqual(r.page, "applications");
  assert.deepStrictEqual(r.filter, { statuses: ["Under CI"], investigation: true, label: "Waiting for the credit investigation" });
  const link = N.resolvePage("ci", { refs: ["DP-1"], openRef: "DP-1", label: "Open the investigation: DP-1" });
  assert.deepStrictEqual(link.filter, { statuses: ["Under CI"], investigation: true, label: "Open the investigation: DP-1", refs: ["DP-1"], openRef: "DP-1" });
  assert.strictEqual(N.whereIs("coop_officer", "ci"), "Applications");
  assert.strictEqual(N.locate("coop_officer", "ci").item.id, "applications");
  assert.strictEqual(N.locate("msme_borrower", "ci"), null, "a borrower has no Applications page");
  const apps = N.NAV_ITEMS.coop_officer[0].items.find((i) => i.id === "applications");
  assert.ok(apps.also.includes("ci") && apps.also.includes("verification"), "both stay page ids the Coop Officer's menu holds");
  assert.ok(!apps.tabs.some((t) => t.id === "ci"), "but neither is a tab");
  assert.strictEqual(N.STAGE_GUIDE.CI.page, "applications", "'How the program works' says the investigation is taken in Applications");
  assert.ok(!N.NAV_ITEMS.lgu_admin[0].items.find((i) => i.id === "applications").also.includes("ci"), "no role gains a page");
});

test("R3 the quick filter 'Credit investigations to do' opens the Applications list on exactly those files", () => {
  const apps = [{ id: 1, ref: "DP-1", name: "A", status: "Under CI" }, { id: 2, ref: "DP-2", name: "B", status: "Under CI", ciDecision: { recommendation: "Not Recommended" } }, { id: 3, ref: "DP-3", name: "C", status: "Pending" }];
  const run = (role, q) => S.searchStaff({ role, query: q, navItems: N.NAV_ITEMS[role], data: { apps, repayments: [], borrowers: [], users: [], logs: [] }, today: "2026-12-22" });
  const sc = run("coop_officer", "investigation").flatMap((g) => g.items).find((i) => i.id === "sc-ci");
  assert.ok(sc);
  assert.strictEqual(sc.go.page, "applications");
  assert.deepStrictEqual(sc.go.filter, { refs: ["DP-1"], investigation: true, label: "Credit investigations to do" }, "the file whose report is in is not one to do");
  assert.ok(!run("lgu_admin", "investigation").flatMap((g) => g.items).some((i) => i.id === "sc-ci"), "the LGU Admin does not take that step");
});

test("R3 the list is the investigation queue: the view, its stage chips, the line on each row, and the loan type and date filters", () => {
  const win = fnBody("ApplicationsPage");
  assert.match(win, /const investigationView = !isMsme && \(!!linked\?\.investigation \|\| \(!linked && filter === "Under CI"\)\);/);
  assert.match(win, /useEffect\(\(\) => \{ if \(!investigationView\) \{ setFStage\("all"\); setShowCiProgress\(false\); \} \}, \[investigationView\]\);/, "leaving the view forgets the stage and closes the dashboard");
  assert.match(win, /const stageFilter = a => !investigationView \|\| investigationAtStage\(invOf\(a\), fStage\);/);
  assert.match(win, /const invOf = a => a\.status === "Under CI" \? store\.investigationFor\?\.\(a\.ref\) : null;/, "only a file under investigation has a record to read");
  assert.match(win, /const stageCount = o => apps\.filter\(a => inScope\(a\) && investigationAtStage\(invOf\(a\), o\)\)\.length;/, "a stage chip counts the list as filtered, before the chip itself");
  assert.match(win, /\{investigationView && \(\s*<div role="group" aria-label="Filter: Any stage" data-testid="investigation-stage-chips"/);
  assert.match(win, /\{\["all", \.\.\.CI_STAGES\.map\(x => x\.key\)\]\.map\(o => \(\s*<ApxChip key=\{o\} label=\{o === "all" \? "Any stage" : CI_STAGES\.find\(x => x\.key === o\)\.label\} count=\{stageCount\(o\)\} active=\{fStage === o\} pressed=\{fStage === o\}/);
  assert.match(win, /onClick=\{\(\)=>setFStage\(o\)\} \/>/, "a chip chooses its own stage");
  assert.match(win, /data-testid="investigation-stage-chips" style=\{\{ display:"flex", gap:8, marginBottom:16, \.\.\.\(isMobile \? \{ overflowX:"auto"/, "on a phone the chips scroll sideways, as the status chips do");
  assert.strictEqual((win.match(/<InvestigationChip app=\{a\} inv=\{invOf\(a\)\} \/>/g) || []).length, 2, "on the table row and on the phone card");
  const chip = fnBody("InvestigationChip");
  assert.match(chip, /const c = investigationChip\(app, inv, \{ stages: CI_STAGES \}\);\s*if \(!c\) return null;/);
  assert.match(chip, /c\.tone === "green" \? G\.textSuccess : c\.tone === "amber" \? G\.textWarn : G\.textMuted/);
  // the loan type and the date filter the whole list, staff only, and the chips count what they leave
  assert.match(win, /const matchExtraOf = a => \(fCat === "all" \|\| a\.category === fCat\) && inRange\(a\.submitted, range\);/);
  assert.match(win, /const range = rangeOf\(fRange, \{ from: fFrom, to: fTo \}, \{ dateOf: phDateOf \}\);/, "the date is the Philippine one, as everywhere else");
  assert.match(win, /const countOf = s => apps\.filter\(a => matchSearchOf\(a\) && matchRoleOf\(a\) && matchExtraOf\(a\) && /, "the status chips count what the filters leave");
  assert.match(win, /\{!isMsme && \(\s*<div role="group" aria-label="Filter by loan type and submission date" data-testid="list-filters"/);
  assert.match(win, /<CixSelect value=\{fCat\} onChange=\{e=>setFCat\(e\.target\.value\)\} options=\{appCats\} allLabel="All loan types" \/>/);
  assert.match(win, /<CixSelect value=\{fRange\} onChange=\{e=>setFRange\(e\.target\.value\)\} options=\{RANGE_ORDER\} allLabel="Any submission date" labels=\{RANGE_PRESETS\} neutral="any" \/>/);
  assert.match(win, /\{fRange === "custom" && \(/);
  assert.match(win, /\{\(fCat !== "all" \|\| fRange !== "any"\) && \(\s*<ApxBtn kind="soft" onClick=\{\(\)=>\{ setFCat\("all"\); setFRange\("any"\); setFFrom\(""\); setFTo\(""\); \}\}/);
  assert.match(win, /\|\$\{fCat\}\|\$\{fRange\}\|\$\{fFrom\}\|\$\{fTo\}\|\$\{fStage\}`/, "a new filter sends the pager back to the first page");
});

test("R3 the stalled investigations and the progress dashboard are the Coop Officer's, in the investigation view", () => {
  const win = fnBody("ApplicationsPage");
  assert.match(win, /\{investigationView && can\(user, "app\.ci"\) && \(store\.ciMetrics\?\.stalled \|\| 0\) > 0 && !showCiProgress && \(\s*<BorrowerAlert/);
  assert.match(win, /action="Progress dashboard" onAction=\{\(\)=>setShowCiProgress\(true\)\} testId="ci-stalled"/);
  assert.match(win, /\{investigationView && can\(user, "app\.ci"\) && showCiProgress && <div data-testid="ci-progress" style=\{\{ marginBottom:16 \}\}><CIProgressDashboard store=\{store\} \/><\/div>\}/);
  assert.match(win, /\{investigationView && can\(user, "app\.ci"\) && \(\s*<span style=\{\{ marginLeft: isMobile \? 0 : "auto" \}\}>\s*<ApxChip label="Progress dashboard" active=\{showCiProgress\} pressed=\{showCiProgress\} testId="ci-progress-toggle" onClick=\{\(\)=>setShowCiProgress\(v => !v\)\} \/>/, "the toggle sits in the filters row, and only the Coop Officer sees it");
  assert.ok(win.indexOf('data-testid="list-filters"') < win.indexOf('data-testid="ci-progress"'), "the dashboard opens under the toggle, not above it");
});

test("R3 a file opens on the Investigation tab from the investigation view, and on Papers from the papers view", () => {
  const win = fnBody("ApplicationsPage");
  assert.match(win, /selected && papersView && papersOpen\(selected\) \? "papers" : selected && investigationView && invTab \? "investigation" : "overview"/);
  const a = win.indexOf("const invTab = "), b = win.indexOf("selected && investigationView && invTab");
  assert.ok(a > 0 && b > a, "the tab is known before the window is opened on it");
});

test("R3 nothing sends anyone to a Credit Investigation page any more", () => {
  assert.doesNotMatch(JSX, /function CIPage\(/);
  assert.doesNotMatch(JSX, /page:"ci"/, "no walkthrough step or link names the retired page");
  assert.doesNotMatch(JSX, /^  ci: \{ staff:/m, "no help text for a page that is gone");
  assert.doesNotMatch(JSX, /function CixChip\(/, "and nothing is left that only that page used");
  assert.match(JSX, /id:"brief", stage:2, role:"coop_officer", page:"applications"/);
  assert.match(JSX, /id:"ciforms", stage:2, role:"coop_officer", page:"applications"/);
  assert.match(JSX, /id:"cisubmit", stage:2, role:"coop_officer", page:"applications"/);
  assert.match(JSX, /\["Credit investigation", "Coop Officer", "Applications › open the application › Investigation › BI\/CI checklist › Submit CI Report", "applications"\]/);
  assert.match(JSX, /id:"step-ci", title:"Credit investigation step", page:apps, pageTitle:"Applications"/);
  assert.match(JSX, /open \$\{whereIs\(role, "applications"\)\}, open the application, go to its Investigation tab and click “Attach documents”/);
  assert.match(JSX, /ROLE_CAPABILITIES\[role\]\?\.includes\("app\.ci"\)\) attach\.push/, "the attach hint is for whoever holds app.ci, not for whoever has a tab of that name");
  assert.match(JSX, /The file moves to Under CI and opens on its Investigation tab/);
  assert.match(JSX, /On Under CI each file shows which stage its investigation is at/);
  assert.doesNotMatch(JSX, /PAGE_TOURS[^\n]*\bci: \[/);
  assert.match(JSX, /t:\[\{ css:'\[data-testid="list-filters"\]' \}\], title:"Loan type and date"/);
});
