"use strict";
// R3 5.2: the credit investigation is part of the application. The rules it follows (src/shell/investigation.js), that the page and the
// application window draw one set of parts, and that only the one who carries out the investigation can change it.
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

// The real role table and the real stages from the page file.
const CAPS = new Function(`${JSX.match(/const ROLE_CAPABILITIES = \{[\s\S]*?\n\};/)[0]}\nreturn ROLE_CAPABILITIES;`)();
const STAGES = new Function(`${JSX.match(/const CI_STAGES = \[[\s\S]*?\n\];/)[0]}\nreturn CI_STAGES;`)();
const holds = (role) => (cap) => (CAPS[role] || []).includes(cap);

let I, NS;
test.before(async () => { I = await load("investigation.js"); NS = await load("nextStep.js"); });
const app = (status, extra = {}) => ({ id: "a1", ref: "DP-1", status, ...extra });
const DECISION = { recommendation: "Recommended for Approval", total: 8.1, by: "Coop Officer", at: "2026-12-01T00:00:00Z" };

test("R3 the state: open while the file is Under CI with no report, submitted once the report is in, a record after, none before", () => {
  const inv = { stage: "field" }, done = { stage: "completed", completedAt: "2026-12-01" };
  assert.strictEqual(I.investigationState(app("Under CI"), inv), "open");
  assert.strictEqual(I.investigationState(app("Under CI"), null), "open", "the record is opened as the file arrives; until it is, the file is still open");
  assert.strictEqual(I.investigationState(app("Under CI", { ciDecision: DECISION }), inv), "submitted", "the recommendation is on the application");
  assert.strictEqual(I.investigationState(app("Under CI"), done), "submitted", "or the record is completed");
  for (const st of ["Approved", "Released", "Active", "Overdue", "Closed"]) {
    assert.strictEqual(I.investigationState(app(st, { ciDecision: DECISION }), done), "record", st);
    assert.strictEqual(I.investigationState(app(st), done), "record", `${st}: a record alone is enough`);
    assert.strictEqual(I.investigationState(app(st, { ciDecision: DECISION }), null), "record", `${st}: so is the recommendation alone`);
    assert.strictEqual(I.investigationState(app(st), null), null, `${st}: with neither there is nothing to show`);
  }
  assert.strictEqual(I.investigationState(app("Rejected", { ciDecision: DECISION }), null), "record", "turned down after the investigation");
  assert.strictEqual(I.investigationState(app("Rejected"), null), null, "turned down at verification: it never reached one");
  for (const st of ["Pending", "Under Verification"]) {
    assert.strictEqual(I.investigationState(app(st), null), null, st);
    assert.strictEqual(I.investigationState(app(st), inv), null, `${st}: a stray record is not shown`);
    assert.strictEqual(I.investigationState(app(st, { ciDecision: DECISION }), done), null, `${st}: nor a stray recommendation`);
  }
  assert.strictEqual(I.investigationState(null, inv), null);
  assert.strictEqual(I.investigationState(undefined), null);
});

test("R3 who reads and who works on it, from the real role table: the Coop Officer edits an open one; the LGU Admin and Councilor only read", () => {
  const open = app("Under CI"), sub = app("Under CI", { ciDecision: DECISION }), rec = app("Approved", { ciDecision: DECISION });
  const r = (role, a) => { const x = I.investigationRights(a, null, { holds: holds(role) }); return [x.state, x.read, x.edit]; };
  assert.deepStrictEqual(r("coop_officer", open), ["open", true, true]);
  assert.deepStrictEqual(r("coop_officer", sub), ["submitted", true, false], "once the report is in there is nothing to edit: it recommends, the LGU Admin decides");
  assert.deepStrictEqual(r("coop_officer", rec), ["record", true, false]);
  for (const role of ["lgu_admin", "city_councilor"]) {
    assert.deepStrictEqual(r(role, open), ["open", true, false], role);
    assert.deepStrictEqual(r(role, sub), ["submitted", true, false], role);
    assert.deepStrictEqual(r(role, rec), ["record", true, false], role);
  }
  assert.deepStrictEqual(r("msme_borrower", open), ["open", false, false], "a borrower does not read the investigation of their own file");
  assert.deepStrictEqual(r("coop_officer", app("Pending")), [null, false, false], "nothing to read before it exists");
  assert.deepStrictEqual(I.investigationRights(open, null), { state: "open", read: false, edit: false }, "no rights given: nothing");
  // each capability alone is enough to read; only app.ci edits
  const only = (...caps) => ({ holds: (c) => caps.includes(c) });
  assert.deepStrictEqual(I.investigationRights(open, null, only("app.ci")), { state: "open", read: true, edit: true }, "the one who does it reads it");
  assert.deepStrictEqual(I.investigationRights(open, null, only("ci.report.view")), { state: "open", read: true, edit: false }, "the one who reads the reports reads it");
  assert.deepStrictEqual(I.investigationRights(open, null, only("view.program")), { state: "open", read: false, edit: false }, "other capabilities do not");
  // these are the capabilities the rule leans on; if the role table moves, this says so
  assert.ok(CAPS.coop_officer.includes("app.ci") && !CAPS.lgu_admin.includes("app.ci") && !CAPS.city_councilor.includes("app.ci"));
  assert.ok(CAPS.lgu_admin.includes("ci.report.view") && CAPS.city_councilor.includes("ci.report.view"));
  assert.ok(!CAPS.msme_borrower.includes("ci.report.view") && !CAPS.msme_borrower.includes("app.ci"));
});

test("R3 the report can be submitted only with an application, a reason for an override, and nothing in the gate against it", () => {
  const ok = { hasApp: true, override: "", reason: "", gate: [] };
  assert.strictEqual(I.reportReady(ok), true);
  assert.strictEqual(I.reportReady({ ...ok, hasApp: false }), false, "no application chosen");
  assert.strictEqual(I.reportReady({ ...ok, override: "Not Recommended" }), false, "an override needs its reason");
  assert.strictEqual(I.reportReady({ ...ok, override: "Not Recommended", reason: "   " }), false, "blank is not a reason");
  assert.strictEqual(I.reportReady({ ...ok, override: "Not Recommended", reason: "Income not confirmed" }), true);
  assert.strictEqual(I.reportReady({ ...ok, reason: "" , gate: [{ key: "documents" }] }), false, "the stage gate stands");
  assert.strictEqual(I.reportReady({ ...ok, override: "Not Recommended", reason: "x", gate: [{ key: "documents" }] }), false);
  assert.strictEqual(I.reportReady({ ...ok, reason: undefined }), true, "no reason given and none needed");
  assert.strictEqual(I.reportReady(), false, "nothing given: nothing");
});

test("R3 a score is shown to someone who only reads once the officer reached the assessment or the report is in", () => {
  const blank = { stage: "assigned", scores: { financial: 5, character: 5, viability: 5 } };
  assert.strictEqual(I.investigationScored(app("Under CI"), blank), false, "a new record starts at 5: that is no assessment");
  for (const stage of ["field", "employment"]) assert.strictEqual(I.investigationScored(app("Under CI"), { ...blank, stage }), false, stage);
  assert.strictEqual(I.investigationScored(app("Under CI"), { ...blank, stage: "scoring" }), true);
  assert.strictEqual(I.investigationScored(app("Under CI"), { ...blank, stage: "completed" }), true);
  assert.strictEqual(I.investigationScored(app("Under CI"), { ...blank, completedAt: "2026-12-01" }), true);
  assert.strictEqual(I.investigationScored(app("Under CI", { ciDecision: DECISION }), blank), true, "the recommendation is on the file");
  assert.strictEqual(I.investigationScored(app("Under CI"), null), false);
  assert.strictEqual(I.investigationScored(null, null), false);
});

test("R3 the tab: the stage while it is being done, report in once submitted, nothing after; none for who cannot read it", () => {
  const coop = { holds: holds("coop_officer"), stages: STAGES };
  const t = (a, inv, o = coop) => I.investigationTab(a, inv, o);
  assert.deepStrictEqual(t(app("Under CI"), { stage: "field" }), { sub: "Field visit", tone: "amber" });
  assert.deepStrictEqual(t(app("Under CI"), { stage: "assigned" }), { sub: "Assigned", tone: "amber" });
  assert.deepStrictEqual(t(app("Under CI"), null), { sub: null, tone: "amber" }, "no record yet: no stage to name");
  assert.deepStrictEqual(t(app("Under CI"), { stage: "unheard-of" }), { sub: null, tone: "amber" });
  assert.deepStrictEqual(t(app("Under CI", { ciDecision: DECISION }), { stage: "completed" }), { sub: "Report in", tone: "green" });
  assert.deepStrictEqual(t(app("Approved", { ciDecision: DECISION }), { stage: "completed" }), { sub: null, tone: null }, "a record is a tab with no badge");
  assert.strictEqual(t(app("Pending"), null), null);
  assert.strictEqual(t(app("Under CI"), { stage: "field" }, { holds: holds("msme_borrower"), stages: STAGES }), null, "a role that cannot read it has no tab");
  assert.deepStrictEqual(t(app("Under CI"), { stage: "field" }, { holds: holds("lgu_admin"), stages: STAGES }), { sub: "Field visit", tone: "amber" }, "the LGU Admin reads it");
  assert.deepStrictEqual(t(app("Under CI"), { stage: "field" }, { holds: holds("coop_officer") }), { sub: null, tone: "amber" }, "without the stage list it names none");
});

test("R3 the sentence above the investigation is for someone who is not working on it", () => {
  assert.strictEqual(I.investigationNote("open", true), null, "the officer at work is told nothing");
  assert.match(I.investigationNote("open", false), /^You can read this investigation\. The Coop Officer carries it out\.$/);
  assert.match(I.investigationNote("submitted", false), /^CI report submitted\. The LGU Admin now decides this application; it stays Under CI until then\.$/);
  assert.strictEqual(I.investigationNote("submitted", true), I.investigationNote("submitted", false), "submitted reads the same for everyone");
  assert.match(I.investigationNote("record", false), /^The investigation was done before this file moved on\. This is the record\.$/);
  assert.strictEqual(I.investigationNote(null, false), null);
  // the stages are what the tab names: the same ones the page uses
  assert.deepStrictEqual(STAGES.map((s) => s.key), ["assigned", "field", "employment", "scoring", "completed"]);
});

test("R3 the Next step for an application under investigation switches to the Investigation tab, for the one who carries it out", () => {
  const coop = { holds: holds("coop_officer"), holders: () => ["Coop Officer"], inMenu: () => true };
  const a = app("Under CI", { name: "X" });
  assert.deepStrictEqual(NS.nextStep(a, { ...coop, tabs: ["overview", "papers", "investigation"] }).action, { tab: "investigation", text: "Open the investigation" });
  const without = NS.nextStep(a, { ...coop, tabs: ["overview", "papers"] }).action;
  assert.strictEqual(without.page, "ci", "with no such tab it goes to the page, as it did");
  assert.deepStrictEqual(without.args, { refs: ["DP-1"], openRef: "DP-1", label: "Open the investigation: DP-1" });
  assert.strictEqual(NS.nextStep(a, coop).action.page, "ci");
  assert.strictEqual(NS.nextStep(a, { ...coop, holds: holds("lgu_admin"), tabs: ["investigation"] }).action, null, "someone who does not carry it out gets no button");
  assert.strictEqual(NS.stepOf(a).tab, "investigation");
  assert.strictEqual(NS.stepOf(app("Under CI", { ciDecision: DECISION })).tab, undefined, "after the report the step is the decision, taken in the Overview");
});

test("R3 one set of parts: the page and the window draw the investigation with the same components, and the page keeps none of its own", () => {
  const page = fnBody("CIPage");
  assert.match(page, /<InvestigationRecord key=\{app\.ref\} app=\{app\} store=\{store\} edit=\{rights\.edit\} \/>/);
  assert.match(page, /<InvestigationNote state=\{rights\.state\} edit=\{rights\.edit\} \/>/);
  assert.match(page, /<InvestigationAssessment key=\{app\.ref\} app=\{app\} store=\{store\} edit=\{rights\.edit\} \/>/);
  assert.match(page, /const rights = investigationRights\(app, inv, \{ holds: cap => can\(store\.user, cap\) \}\);/);
  assert.doesNotMatch(page, /setScores|setOverride|submitCI|advanceStage|setSubmitted|<EvidencePanel|<ContactChecks|CI_CRITERIA/, "the page keeps no copy of the scoring or the progress");
  const tab = fnBody("InvestigationTab");
  assert.match(tab, /const rights = investigationRights\(app, inv, \{ holds: cap => can\(store\.user, cap\) \}\);\s*if \(!rights\.read\) return null;/);
  assert.match(tab, /<InvestigationRecord key=\{`r-\$\{app\.ref\}`\} app=\{app\} store=\{store\} edit=\{rights\.edit\} \/>/);
  assert.match(tab, /<InvestigationAssessment key=\{`a-\$\{app\.ref\}`\} app=\{app\} store=\{store\} edit=\{rights\.edit\} \/>/);
  assert.match(tab, /<InvestigationNote state=\{rights\.state\} edit=\{rights\.edit\} \/>/);
  for (const text of ["Weighted Eligibility Assessment", "Submit CI Report —", "Investigation progress", "Home Visit Notes", "Character Assessment"])
    assert.strictEqual(JSX.split(text).length - 1, 1, `${text} is drawn in one place`);
});

test("R3 a person who only reads cannot change anything: every control follows edit, and the note says why", () => {
  const rec = fnBody("InvestigationRecord"), asm = fnBody("InvestigationAssessment");
  assert.strictEqual((rec.match(/readOnly=\{!edit\}/g) || []).length, 2, "both notes");
  assert.match(rec, /\{!visited && edit && \(/, "the hint to advance is for the one who advances");
  assert.match(asm, /<button key=\{st\.key\} type="button" disabled=\{!edit\} onClick=\{\(\)=>edit && advanceStage\?\.\(app\.ref, st\.key\)\}/);
  assert.match(asm, /<select value=\{inv\.employmentType\} disabled=\{!edit\}/);
  assert.match(asm, /<input value=\{inv\.employer\} readOnly=\{!edit\}/);
  assert.match(asm, /<input type="number" readOnly=\{!edit\} value=\{inv\.monthlyIncome\}/);
  assert.match(asm, /<select value=\{inv\.incomeFrequency\} disabled=\{!edit\}/);
  assert.match(asm, /aria-disabled=\{!edit\} tabIndex=\{edit \? 0 : -1\}\s*onClick=\{\(\)=>edit && setInvField\(\{ incomeVerified/);
  assert.match(asm, /if\(edit && \(e\.key==="Enter"\|\|e\.key===" "\)\)/);
  assert.match(asm, /<EvidencePanel store=\{store\} investigation=\{inv\} readOnly=\{!edit\} \/>/);
  assert.match(asm, /type="range" min=\{CI_MIN\} max=\{CI_MAX\} step=\{1\} value=\{scores\[c\.key\]\} disabled=\{!edit\}/);
  assert.match(asm, /\{edit \? \(\s*<div style=\{\{ marginBottom:14 \}\}>\s*<label htmlFor="ci-action"/, "the officer's action is the officer's");
  assert.match(asm, /\) : app\.ciDecision && \(\s*<CixNote tone=\{CIX_TONE\.blue\} role="status"[^>]*>\s*<b>CI recommendation:<\/b>/, "others read the recommendation as submitted");
  assert.match(asm, /\{edit && gate\.length > 0 && \(/);
  assert.match(asm, /\{edit && \(\s*<CixPillBtn solid/);
  assert.match(asm, /const scored    = edit \|\| investigationScored\(app, inv\);/, "a reader sees a score once there is one, not the starting values of the sliders");
  assert.match(asm, /\{!scored \? \(\s*<CixNote[^>]*>The Coop Officer has not scored this application yet\.<\/CixNote>/);
  const note = fnBody("InvestigationNote");
  assert.match(note, /const text = investigationNote\(state, edit\);\s*if \(!text\) return null;/);
  assert.match(note, /tone=\{state === "submitted" \? CIX_TONE\.green : CIX_TONE\.blue\} icon=\{state === "submitted" \? "check" : undefined\}/, "green and ticked once the report is in; plain blue otherwise");
});

test("R3 the report: submitted once, completes the record only if it was accepted, and the sliders are saved as they move", () => {
  const asm = fnBody("InvestigationAssessment");
  assert.match(asm, /const ready     = reportReady\(\{ hasApp: !!app\.id, override, reason: overrideReason, gate \}\);/);
  assert.match(asm, /disabled=\{!ready \|\| busy\}/);
  assert.match(asm, /if\(!ready \|\| busy\) return;\s*setBusy\(true\);\s*const done = await submitCI\(app\.id, finalRec, \{/);
  assert.match(asm, /setBusy\(false\);[\s\S]*?if \(done === true\) setInvField\(\{\s*scores, weightedTotal:\+total\.toFixed\(2\), recommendation:finalRec,\s*stage:"completed", completedAt:new Date\(\)\.toISOString\(\),/);
  assert.match(asm, /onChange=\{e=>\{ const next = \{ \.\.\.scores, \[c\.key\]:\+e\.target\.value \}; setScores\(next\); setInvField\(\{ scores: next \}\); \}\}/);
  assert.match(asm, /const \[scores, setScores\] = useState\(inv\?\.scores \|\| \{ financial:7, character:8, viability:5 \}\);/);
  assert.match(asm, /useEffect\(\(\) => \{ if \(inv\?\.scores\) setScores\(inv\.scores\); \}, \[inv\?\.applicationRef\]\);/);
  // submitCI says whether the report was accepted: it refuses without the capability, with an incomplete file, or when the server says no
  const sub = JSX.slice(JSX.indexOf("const submitCI = async"), JSX.indexOf("// ── REPAYMENTS"));
  assert.match(sub, /if \(!requireCap\("app\.ci", "submitting a CI report"\)\) return;/);
  assert.match(sub, /if \(!r\.ok\) return liveFail\(r\);/);
  assert.match(sub, /\n    return true;[^\n]*\n  \};\s*$/);
  assert.strictEqual((sub.match(/return true/g) || []).length, 1, "true only at the end, after the report is recorded");
});

test("R3 the window: an Investigation tab for whoever may read it, with the file's status followed; the papers check starts it from the window", () => {
  const win = fnBody("ApplicationsPage");
  assert.match(win, /const invTab = winLive && !isMsme \? investigationTab\(winLive, store\.investigationFor\?\.\(winLive\.ref\), \{ holds: cap => can\(user, cap\), stages: CI_STAGES \}\) : null;/);
  assert.match(win, /\.\.\.\(invTab \? \[\{ id:"investigation", label:"Investigation", sub: invTab\.sub, dot: invTab\.tone === "amber" \? "#F0A82B" : invTab\.tone === "green" \? "#2FA866" : null \}\] : \[\]\),/);
  assert.match(win, /winTab === "investigation" && !isMsme && invTab \? \(\s*<div role="tabpanel" id="aw-panel" aria-labelledby="aw-tab-investigation">\s*<InvestigationTab app=\{winLive\} store=\{store\} \/>/);
  assert.match(win, /useEffect\(\(\) => \{ if \(selected && winLive && winLive !== selected\) setSelected\(winLive\); \}, \[winLive\]\);/);
  assert.match(win, /const winLive = selected \? \(apps\.find\(x => x\.id === selected\.id\) \|\| selected\) : null;/, "the live file, or the snapshot when the store no longer has it");
  assert.match(win, /onStarted=\{\(\) => setWinTab\("investigation"\)\}/);
  // the tab list: Overview, Papers, then the investigation, and none for a borrower
  assert.ok(win.indexOf('id:"overview"') < win.indexOf('id:"papers"') && win.indexOf('id:"papers"') < win.indexOf('id:"investigation"'));
  assert.match(win, /const winTabs = isMsme \? \[\] : \[/);
  // the Next step card is given the tab ids, so its button can switch to this one
  assert.match(win, /<NextStepCard app=\{selected\} store=\{store\} tabs=\{winTabs\.map\(t => t\.id\)\} onTab=\{setWinTab\} \/>/);
  // the page that remains: the Verification list still sends the officer to the page, with the application chosen
  assert.match(fnBody("VerificationPage"), /<PapersCheck app=\{qaRow\} store=\{store\} onStarted=\{\(\) => \{ setOpenId\(null\); store\.nav\?\.\("ci"\); \}\} \/>/);
});
