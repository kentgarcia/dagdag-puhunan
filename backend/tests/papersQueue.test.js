"use strict";
// R3 5.2: the Verification page is gone; the Applications list is the papers queue. The rules the list follows for it
// (src/shell/papers.js), the alias that keeps the old page id working (src/shell/navMap.js), and how the page uses them.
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

let P, N, S;
test.before(async () => { P = await load("papers.js"); N = await load("navMap.js"); S = await load("searchIndex.js"); });
const prog = (pct, done, total, ready = pct === 100) => ({ pct, done, total, ready });

test("R3 a row says how far the papers are: not started, in progress, ready, and nothing once the check is closed", () => {
  assert.deepStrictEqual(P.papersChip({ status: "Pending" }, prog(0, 0, 7)), { text: "Papers \u00b7 0 of 7", tone: "grey" });
  assert.deepStrictEqual(P.papersChip({ status: "Under Verification" }, prog(43, 3, 7)), { text: "Papers \u00b7 3 of 7", tone: "amber" });
  assert.deepStrictEqual(P.papersChip({ status: "Pending" }, prog(99, 6, 7)), { text: "Papers \u00b7 6 of 7", tone: "amber" }, "held at 99: still in progress");
  assert.deepStrictEqual(P.papersChip({ status: "Under Verification" }, prog(100, 7, 7)), { text: "Papers ready", tone: "green" });
  for (const st of ["Under CI", "Approved", "Released", "Active", "Overdue", "Closed", "Rejected"]) assert.strictEqual(P.papersChip({ status: st }, prog(43, 3, 7)), null, `${st}: the check is a record, not a task`);
  assert.strictEqual(P.papersChip({ status: "Pending" }, undefined), null, "no progress given: nothing to say");
  assert.strictEqual(P.papersChip(null, prog(0, 0, 7)), null);
});

test("R3 a progress chip keeps the files whose progress has that word, 'any' keeps all, and a closed file is under none", () => {
  const p0 = prog(0, 0, 7), p1 = prog(43, 3, 7), p2 = prog(100, 7, 7);
  assert.strictEqual(P.papersInProgress(p0, "all"), true);
  assert.strictEqual(P.papersInProgress(undefined, "all"), true, "'any' does not look at the file");
  assert.deepStrictEqual([p0, p1, p2].map((p) => P.papersInProgress(p, "Not started")), [true, false, false]);
  assert.deepStrictEqual([p0, p1, p2].map((p) => P.papersInProgress(p, "In progress")), [false, true, false]);
  assert.deepStrictEqual([p0, p1, p2].map((p) => P.papersInProgress(p, "Ready for credit investigation")), [false, false, true]);
  for (const o of P.PAPERS_PROGRESS_OPTS.slice(1)) assert.strictEqual(P.papersInProgress(undefined, o), false, `${o}: a file with no open check is under no chip`);
});

test("R3 the old page id opens the Applications list on the files waiting for their papers; a link's own filter wins", () => {
  assert.deepStrictEqual(Object.keys(N.PAGE_ALIASES), ["verification", "ci"]);
  assert.strictEqual(N.PAGE_ALIASES.verification.to, "applications");
  const r = N.resolvePage("verification");
  assert.strictEqual(r.page, "applications");
  assert.deepStrictEqual(r.filter, { statuses: ["Pending", "Under Verification"], papers: true, label: "Waiting for the papers check" });
  assert.deepStrictEqual(r.filter.statuses, P.PAPERS_OPEN, "the statuses are the ones the check is open in");
  const link = N.resolvePage("verification", { refs: ["DP-1"], openRef: "DP-1", label: "Check the papers: DP-1" });
  assert.strictEqual(link.page, "applications");
  assert.deepStrictEqual(link.filter, { statuses: ["Pending", "Under Verification"], papers: true, label: "Check the papers: DP-1", refs: ["DP-1"], openRef: "DP-1" }, "the link's label and refs win; the papers view stays");
  // a page that was never an alias is left alone, with or without a filter
  const f = { refs: ["x"] };
  assert.deepStrictEqual(N.resolvePage("applications", f), { page: "applications", filter: f });
  assert.deepStrictEqual(N.resolvePage("ci_reports", null), { page: "ci_reports", filter: null }, "the CI Reports page is still a page");
  assert.deepStrictEqual(N.resolvePage("accounts"), { page: "accounts", filter: null });
  assert.strictEqual(N.resolvePage("collections").page, "collections");
});

test("R3 the old page id is named, found and allowed where it moved to", () => {
  assert.strictEqual(N.whereIs("coop_officer", "verification"), "Applications");
  assert.strictEqual(N.whereIs("lgu_admin", "verification"), "Applications", "the LGU Admin reads the papers check too");
  assert.strictEqual(N.locate("coop_officer", "verification").item.id, "applications");
  assert.strictEqual(N.locate("msme_borrower", "verification"), null, "a borrower has no Applications page");
  assert.strictEqual(N.locate("super_admin", "verification"), null);
  assert.ok(N.NAV_ITEMS.coop_officer[0].items.find((i) => i.id === "applications").also.includes("verification"), "still a page id the Coop Officer's menu holds");
  assert.deepStrictEqual(N.NAV_ITEMS.coop_officer[0].items.find((i) => i.id === "applications").tabs.map((t) => t.id), ["applications", "ci_reports"], "but no tab");
  assert.strictEqual(N.STAGE_GUIDE.Verification.page, "applications", "'How the program works' says the papers are checked in Applications");
  assert.ok(![...N.NAV_ITEMS.lgu_admin[0].items.find((i) => i.id === "applications").also].includes("verification"), "no role gains a page");
});

test("R3 the quick filter 'To verify' opens the Applications list on exactly those files", async () => {
  const apps = [{ id: 1, ref: "DP-1", name: "A", status: "Pending" }, { id: 2, ref: "DP-2", name: "B", status: "Under Verification" }, { id: 3, ref: "DP-3", name: "C", status: "Under CI" }];
  const run = (role, q) => S.searchStaff({ role, query: q, navItems: N.NAV_ITEMS[role], data: { apps, repayments: [], borrowers: [], users: [], logs: [] }, today: "2026-12-21" });
  const sc = run("coop_officer", "verify")[0].items.find((i) => i.id === "sc-verify");
  assert.ok(sc);
  assert.strictEqual(sc.go.page, "applications");
  assert.deepStrictEqual(sc.go.filter, { refs: ["DP-1", "DP-2"], papers: true, label: "To verify" });
  assert.ok(!run("lgu_admin", "verify").flatMap((g) => g.items).some((i) => i.id === "sc-verify"), "the LGU Admin does not take that step");
});

test("R3 a request for a retired page id goes where it moved: the router resolves it, and no route is left for a page that is gone", () => {
  assert.match(JSX, /import \{[^}]*\bresolvePage\b[^}]*\} from "\.\/shell\/navMap\.js";/);
  assert.match(JSX, /const handleNav\s+= \(p0, filter0 = null\) => \{ const \{ page: p, filter \} = resolvePage\(p0, filter0\); setPage\(p\); setNavFilter\(filter \? \{ \.\.\.filter, page: p, at: Date\.now\(\) \} : null\);/);
  assert.doesNotMatch(JSX, /case "verification":/);
  assert.doesNotMatch(JSX, /VerificationPage/);
});

test("R3 the list: the papers view, its progress chips, the line on each row, and a file opens on the tab its list is about", () => {
  const win = fnBody("ApplicationsPage");
  assert.match(win, /const papersView = !isMsme && \(!!linked\?\.papers \|\| \(!linked && \(filter === "Pending" \|\| filter === "Under Verification"\)\)\);/);
  assert.match(win, /useEffect\(\(\) => \{ if \(!papersView\) setFProgress\("all"\); \}, \[papersView\]\);/, "leaving the papers view forgets the progress chip");
  assert.match(win, /const inProgressFilter = a => !papersView \|\| papersInProgress\(paperRows\[a\.id\], fProgress\);/);
  assert.match(win, /return matchSearch && matchStatus && matchRole && matchExtraOf\(a\) && inProgressFilter\(a\) && stageFilter\(a\);/);
  assert.match(win, /\(o === "all" \? !!paperRows\[a\.id\] : papersInProgress\(paperRows\[a\.id\], o\)\)\)\.length;/, "a chip's count is the list as filtered, before the chip itself");
  // ...which is the same list the page shows: the same search, the same role, and the same link or status
  assert.match(win, /const inScope = a => matchSearchOf\(a\) && matchRoleOf\(a\) && matchExtraOf\(a\)\s*&& \(linked\?\.refs \? linked\.refs\.includes\(a\.ref\) : linked\?\.statuses \? \(linked\.statuses\.includes\(a\.status\) && \(!linked\.ciDecision \|\| !!a\.ciDecision\)\) : \(filter==="All" \|\| a\.status===filter\)\);/);
  assert.match(win, /const progressCount = o => apps\.filter\(a => inScope\(a\) && \(o === "all"/);
  const shown = win.match(/const matchStatus = (linked\?\.refs[^;]*);/);
  assert.ok(shown && shown[1].includes('linked.refs.includes(a.ref)') && shown[1].includes('linked.statuses.includes(a.status) && (!linked.ciDecision || !!a.ciDecision)'), "the list's own rule for a link, which the count repeats");
  assert.match(win, /onClick=\{\(\)=>setFProgress\(o\)\} \/>/, "a chip chooses its own word");
  assert.match(win, /\{papersView && \(\s*<div role="group" aria-label="Filter: Any progress" data-testid="papers-progress-chips"/);
  assert.match(win, /data-testid="papers-progress-chips" style=\{\{ display:"flex", gap:8, marginBottom:16, \.\.\.\(isMobile \? \{ overflowX:"auto", margin:"0 -16px 16px", padding:"0 16px 2px", WebkitOverflowScrolling:"touch" \} : \{ flexWrap:"wrap" \}\) \}\}>/, "on a phone the chips scroll sideways like the status chips, not three rows");
  assert.match(win, /\{PAPERS_PROGRESS_OPTS\.map\(o => \(\s*<ApxChip key=\{o\} label=\{o === "all" \? "Any progress" : o\} count=\{progressCount\(o\)\} active=\{fProgress === o\} pressed=\{fProgress === o\}/);
  assert.strictEqual((win.match(/<PapersChip app=\{a\} p=\{paperRows\[a\.id\]\} \/>/g) || []).length, 2, "on the table row and on the phone card");
  assert.match(win, /const paperRows = useMemo\(\(\) => isMsme \? \{\} :/, "a borrower is given no progress");
  const chip = fnBody("PapersChip");
  assert.match(chip, /const c = papersChip\(app, p\);\s*if \(!c\) return null;/);
  assert.match(chip, /c\.tone === "green" \? G\.textSuccess : c\.tone === "amber" \? G\.textWarn : G\.textMuted/);
  // the search the Verification page had by barangay is the list's search now
  assert.match(win, /const matchSearchOf = a => !search \|\| \[a\.name, a\.ref, a\.barangay, a\.business\]\.some\(v => String\(v \|\| ""\)\.toLowerCase\(\)\.includes\(search\.toLowerCase\(\)\)\);/);
  // the window opens on Papers from the papers view, and only for a file whose check is open
  assert.match(win, /setWinTab\(selected && papersView && papersOpen\(selected\) \? "papers" : selected && investigationView && invTab \? "investigation" : "overview"\)/);
});

test("R3 what the page says about itself no longer sends anyone to a Verification page", () => {
  assert.doesNotMatch(JSX, /^  verification: \{ staff:/m, "no help text for a page that is gone");
  assert.doesNotMatch(JSX, /heading:\/\^Verification Queue\//);
  assert.doesNotMatch(JSX, /open the sample in the verification queue/);
  assert.match(JSX, /id:"verify", stage:1, role:"coop_officer", page:"applications", title:"Check the papers"/);
  assert.match(JSX, /id:"forward", stage:1, role:"coop_officer", page:"applications", title:"Start the credit investigation"/);
  assert.match(JSX, /\["Check the papers", "Coop Officer", "Applications › open the application › Papers › Start credit investigation", "applications"\]/);
  // Kausap's help documents the papers check where it is
  assert.match(JSX, /docs\.push\(\{ id:"step-verify", title:"Verification step", page:apps, pageTitle:"Applications",/);
  assert.match(JSX, /use its Papers tab \(the Pending and Under Verification buttons on the Applications page list every application waiting for this check, with how far each is\)/);
  assert.match(JSX, /on Pending and Under Verification each file shows how far its papers check is, and you can filter by that\. Encode for a Borrower starts a new one/);
});
