"use strict";
// R3 5.2: the papers check is part of the application. The rules it follows (src/shell/papers.js), that the check counts the same
// things the stage gate does, and that the Verification list and the application window use one part, not two copies.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const load = (f) => import(pathToFileURL(path.join(ROOT, "src/shell", f)).href);
let P, NS;
test.before(async () => { P = await load("papers.js"); NS = await load("nextStep.js"); });

const pick = (re) => { const m = JSX.match(re); assert.ok(m, String(re)); return m[0]; };
const REQS = new Function(`${pick(/const NEW_CLIENT_REQS = \[[\s\S]*?\]\];/)}\nreturn NEW_CLIENT_REQS;`)();
const FILE_STEPS = new Function(`${pick(/const VERIF_FILE_STEPS = \[[\s\S]*?\n\];/)}\nreturn VERIF_FILE_STEPS;`)();
const REQ_STAGES = new Function(`${pick(/const REQ_STAGES = \[[\s\S]*?\n\];/)}\nreturn REQ_STAGES;`)();
const fnBody = (name) => {
  const a = JSX.indexOf(`function ${name}(`);
  assert.ok(a > 0, name);
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class |\/\/ ─── )/);
  return rest.slice(0, next);
};

const app = (status, requirements, extra = {}) => ({ id: "a1", ref: "DP-1", status, forms: { routing: { requirements: requirements || {} } }, ...extra });

test("R3 the check counts exactly what the stage gate asks before the investigation: the four papers, and each step done in the file", () => {
  const gate = REQ_STAGES.find((s) => s.to === "Under CI").needs;
  for (const st of FILE_STEPS) assert.ok(gate.includes(st.key), `${st.key} is a requirement of the gate`);
  // what the gate asks that is not a file step is the documents, which are the four ticks
  assert.deepStrictEqual(gate.filter((k) => !FILE_STEPS.some((st) => st.key === k)), ["documents"]);
  assert.strictEqual(REQS.length, 4);
});

test("R3 ticks come from the routing slip and a toggle changes only the one item", () => {
  const a = app("Pending", { form: true, govId: false });
  const t = P.papersTicks(a, REQS);
  assert.deepStrictEqual(t, { form: true, govId: false, indigency: false, voters: false });
  assert.deepStrictEqual(P.papersTicks({ status: "Pending" }, REQS), { form: false, govId: false, indigency: false, voters: false }, "no slip yet: nothing ticked");
  assert.deepStrictEqual(P.papersAfterToggle(t, REQS, "govId"), { form: true, govId: true, indigency: false, voters: false });
  assert.deepStrictEqual(P.papersAfterToggle(t, REQS, "form"), { form: false, govId: false, indigency: false, voters: false });
  assert.deepStrictEqual(t, { form: true, govId: false, indigency: false, voters: false }, "the ticks given are not changed");
});

test("R3 progress: done of total, the steps in the file, and 100% only when nothing is unmet", () => {
  const all = Object.fromEntries(REQS.map(([k]) => [k, true]));
  const none = Object.fromEntries(REQS.map(([k]) => [k, false]));
  const u = (...keys) => keys.map((key) => ({ key, label: key }));
  const fresh = P.papersProgress({ reqs: REQS, ticks: none, fileSteps: FILE_STEPS, unmet: u("assessment", "poverty", "documents", "sign:verified") });
  assert.deepStrictEqual([fresh.done, fresh.total, fresh.ready, fresh.pct], [0, 7, false, 0]);
  assert.deepStrictEqual(fresh.fileLeft.map((s) => s.key), ["assessment", "poverty", "sign:verified"]);
  assert.deepStrictEqual(fresh.otherLeft.map((s) => s.key), ["documents"], "the documents are not a step of the file");
  const half = P.papersProgress({ reqs: REQS, ticks: { ...none, form: true, govId: true }, fileSteps: FILE_STEPS, unmet: u("poverty", "documents", "sign:verified") });
  assert.deepStrictEqual([half.ticked, half.done, half.total, half.pct], [2, 3, 7, 43]);
  assert.deepStrictEqual(half.steps.map((s) => [s.key, s.done]), [["assessment", true], ["poverty", false], ["sign:verified", false]]);
  // all four ticks but the gate still shut: never 100%, so a file does not read finished while the button is locked
  const stuck = P.papersProgress({ reqs: REQS, ticks: all, fileSteps: FILE_STEPS, unmet: u("sign:verified") });
  assert.deepStrictEqual([stuck.done, stuck.total, stuck.ready, stuck.pct], [6, 7, false, 86]);
  const nearly = P.papersProgress({ reqs: [["a", ""], ["b", ""]], ticks: { a: true, b: true }, fileSteps: Array.from({ length: 200 }, (_, i) => ({ key: `s${i}` })), unmet: [{ key: "x" }] });
  assert.strictEqual(nearly.pct, 99, "rounds up to 100 but is held at 99 while something is unmet");
  const ready = P.papersProgress({ reqs: REQS, ticks: all, fileSteps: FILE_STEPS, unmet: [] });
  assert.deepStrictEqual([ready.done, ready.total, ready.ready, ready.pct, ready.fileLeft.length, ready.otherLeft.length], [7, 7, true, 100, 0, 0]);
  assert.strictEqual(P.papersProgress({}).pct, 100, "nothing asked, nothing unmet");
});

test("R3 the words for a percentage are the list's progress chips", () => {
  assert.deepStrictEqual([0, 43, 99, 100].map(P.papersLabel), ["Not started", "In progress", "In progress", "Ready for credit investigation"]);
  assert.deepStrictEqual(P.PAPERS_PROGRESS_OPTS, ["all", "Not started", "In progress", "Ready for credit investigation"], "'any' first, then each word the label can give");
  for (const w of P.PAPERS_PROGRESS_OPTS.slice(1)) assert.ok([0, 43, 100].map(P.papersLabel).includes(w), `${w} is a word papersLabel gives`);
  assert.doesNotMatch(JSX, /const PROGRESS_OPTS = /, "the list reads the words from papers.js");
});

test("R3 the check is open only while the papers are being checked, and ticking needs the slip to be editable", () => {
  assert.deepStrictEqual(P.PAPERS_OPEN, ["Pending", "Under Verification"]);
  for (const st of ["Under CI", "Approved", "Released", "Active", "Overdue", "Closed", "Rejected"]) assert.strictEqual(P.papersOpen({ status: st }), false, st);
  const coop = { holds: (c) => ["app.verify", "app.forward"].includes(c), canEditRouting: true };
  assert.deepStrictEqual(P.papersRights(app("Pending"), coop), { open: true, tick: true, start: true });
  assert.deepStrictEqual(P.papersRights(app("Under Verification"), coop), { open: true, tick: true, start: true });
  assert.deepStrictEqual(P.papersRights(app("Under CI"), coop), { open: false, tick: false, start: false }, "after the check it is a record");
  assert.deepStrictEqual(P.papersRights(app("Pending"), { holds: () => false, canEditRouting: false }), { open: true, tick: false, start: false }, "an admin reads it");
  assert.deepStrictEqual(P.papersRights(app("Pending"), { holds: () => true, canEditRouting: false }), { open: true, tick: false, start: true }, "a locked slip is not ticked, but the capability decides the start");
  assert.deepStrictEqual(P.papersRights(app("Pending"), { holds: (c) => c === "app.verify", canEditRouting: true }), { open: true, tick: true, start: false });
  assert.deepStrictEqual(P.papersRights(app("Pending")), { open: true, tick: false, start: false }, "no rights given: nothing");
});

test("R3 the Next step for the papers check is a switch to the Papers tab in the window, for someone who can take it", () => {
  const coop = { holds: (c) => c === "app.verify", holders: () => ["Coop Officer"], inMenu: () => true };
  const a = app("Pending", {}, { name: "X" });
  assert.deepStrictEqual(NS.nextStep(a, { ...coop, tabs: ["overview", "papers"] }).action, { tab: "papers", text: "Check the papers" });
  assert.strictEqual(NS.nextStep(a, { ...coop, tabs: ["overview"] }).action.page, "applications", "with no Papers tab it goes to the Applications page, where the check is");
  assert.strictEqual(NS.nextStep(a, coop).action.page, "applications", "and so it does without tabs");
  assert.strictEqual(NS.nextStep(a, { ...coop, holds: () => false, tabs: ["papers"] }).action, null, "someone who cannot take it gets no button, only who does");
  assert.strictEqual(NS.stepOf(app("Under CI", {}, {})).tab, "investigation", "the investigation is the other step that is taken in a tab");
  for (const st of ["Under CI", "Approved", "Released", "Active", "Overdue", "Closed", "Rejected"])
    assert.strictEqual(NS.stepOf(app(st, {}, st === "Under CI" ? { ciDecision: { recommendation: "x" } } : {})).tab, undefined, `${st}: no other step is in a tab`);
  assert.strictEqual(NS.stepOf(app("Pending")).tab, "papers");
});

test("R3 one place: the papers check is drawn by the application window alone, and the Verification page is gone", () => {
  assert.doesNotMatch(JSX, /function VerificationPage/, "no page of its own");
  assert.doesNotMatch(JSX, /case "verification":\s+return/, "and no route to one");
  assert.strictEqual((JSX.match(/<PapersCheck /g) || []).length, 1, "the window, nowhere else");
  const win = fnBody("ApplicationsPage");
  assert.match(win, /<PapersCheck app=\{selected\} store=\{store\}/);
  assert.match(win, /onStarted=\{\(\) => setWinTab\("investigation"\)\}/, "starting the investigation from the window opens its tab; it does not leave the file");
  // the list counts what the check counts, the same way, once per change of the applications
  assert.match(win, /const paperRows = useMemo\(\(\) => isMsme \? \{\} : Object\.fromEntries\(apps\.filter\(papersOpen\)\.map\(a =>\s*\[a\.id, papersProgress\(\{ reqs: NEW_CLIENT_REQS, ticks: papersTicks\(a, NEW_CLIENT_REQS\), fileSteps: VERIF_FILE_STEPS, unmet: stageGate\(a, "Under CI"\) \}\)\]\)\), \[apps, isMsme\]\);/);
});

test("R3 the part itself: reads the live application, saves each tick through saveAppForm, ticks only when allowed, starts only when ready", () => {
  const pc = fnBody("PapersCheck");
  assert.match(pc, /const live = apps\.find\(x => x\.id === app\.id\) \|\| app;/);
  assert.match(pc, /const ticks = papersTicks\(live, NEW_CLIENT_REQS\);/);
  assert.match(pc, /const unmet = stageGate\(live, "Under CI"\);/);
  assert.match(pc, /papersRights\(live, \{ holds: cap => can\(user, cap\), canEditRouting: canEditForm\(user, "routing", live\) \}\)/);
  assert.match(pc, /if \(!rights\.tick\) return;\s*saveAppForm\?\.\(live\.id, "routing", \{ \.\.\.\(live\.forms\?\.routing \|\| \{\}\), requirements: papersAfterToggle\(ticks, NEW_CLIENT_REQS, k\) \}, \{ quiet:true \}\);/);
  assert.match(pc, /if \(!rights\.start \|\| unmet\.length \|\| busy\) return;/);
  assert.match(pc, /if \(r === true\) onStarted\?\.\(live\);/);
  assert.match(pc, /\{rights\.start && \(<>\s*<ApxBtn kind="primary" icon="ci" disabled=\{unmet\.length > 0 \|\| busy\} data-testid="verif-start-ci"/);
  assert.match(pc, /aria-disabled=\{!rights\.tick\} tabIndex=\{rights\.tick \? 0 : -1\}/);
  assert.match(pc, /data-testid="papers-readonly"/);
  for (const id of ["verif-file-steps", "verif-why", "verif-open-"]) assert.ok(pc.includes(id), id);
});

test("R3 the window: staff get Overview and Papers tabs, a borrower gets none; it opens on the Overview, or on Papers from the papers queue; the Next step card can switch the tab", () => {
  const win = fnBody("ApplicationsPage");
  assert.match(win, /const \[winTab, setWinTab\] = useState\("overview"\);/);
  assert.match(win, /const papersView = !isMsme && \(!!linked\?\.papers \|\| \(!linked && \(filter === "Pending" \|\| filter === "Under Verification"\)\)\);/);
  assert.match(win, /useEffect\(\(\) => \{ setWinTab\(selected && papersView && papersOpen\(selected\) \? "papers" : selected && investigationView && invTab \? "investigation" : "overview"\); \}, \[selected\?\.id\]\);/);
  assert.match(win, /const winTabs = isMsme \? \[\] : \[\s*\{ id:"overview", label:"Overview" \},\s*\{ id:"papers", label:"Papers", sub: papersNow && papersOpen\(winLive\) \? `\$\{papersNow\.done\} of \$\{papersNow\.total\}` : null,/);
  assert.match(win, /const papersNow = winLive && !isMsme \? papersProgress\(/);
  assert.match(win, /\{winTabs\.length > 0 && <FileTabs tabs=\{winTabs\} value=\{winTab\} onChange=\{setWinTab\} label=\{`Application \$\{selected\.ref\}`\} idp="aw" \/>\}/);
  assert.match(win, /\{winTab === "papers" && !isMsme \? \(/);
  // the decision and release buttons stay in the Overview, which is where "the buttons at the bottom of this window" are
  const overview = win.slice(win.indexOf('aria-labelledby={winTabs.length ? "aw-tab-overview" : undefined}'));
  for (const s of ["Release Loan / Disburse Funds", 'data-testid="reject-open"', "Approve stays off until every requirement above is complete"]) assert.ok(overview.includes(s), s);
  const tabs = fnBody("FileTabs");
  assert.match(tabs, /role="tablist"/); assert.match(tabs, /role="tab"/); assert.match(tabs, /aria-selected=\{on\}/);
  assert.match(tabs, /e\.key !== "ArrowRight" && e\.key !== "ArrowLeft"/);
  assert.match(tabs, /tabIndex=\{on \? 0 : -1\}/);
  assert.match(tabs, /\(i \+ \(e\.key === "ArrowRight" \? 1 : tabs\.length - 1\)\) % tabs\.length/, "right goes on, left goes back, and both wrap");
});
