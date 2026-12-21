"use strict";
// R3-A2: every headline figure is worked out once, in the KPI registry, together with the rule for the list it opens.
// R3 5.2: Home opens with the journey strip, drawn from the same stage table as "How the program works".
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const BLOCK = JSX.match(/\/\/ <kpi-registry>\n([\s\S]*?)\/\/ <\/kpi-registry>/);
let N, R;
test.before(async () => {
  N = await import(pathToFileURL(path.join(ROOT, "src/shell/navMap.js")).href);
  R = new Function(`${BLOCK[1]}\nreturn { KPI_RULES, kpiRun, kpiAll, kpiJourney };`)();
});

const TODAY = "2026-12-22", TOMORROW = "2026-12-23", IN7 = "2026-12-29";
const rp = (ref, status, extra = {}) => ({ id: ref, ref, name: `Borrower ${ref}`, status, loaned: 10000, paid: 0, balance: 0, dueDate: null, ...extra });
const REPAY = [
  rp("R1", "Overdue", { loaned: 10000, paid: 6000, balance: 4000, dueDate: "2026-12-10" }),
  rp("R2", "Overdue", { loaned: 5000, paid: 4000, balance: 1000, dueDate: "2026-12-15" }),
  rp("R3", "Active", { paid: 5000, balance: 5000, dueDate: TODAY }),
  rp("R4", "Active", { paid: 5000, balance: 5000, dueDate: TOMORROW }),
  rp("R5", "Active", { paid: 5000, balance: 5000, dueDate: IN7 }),
  rp("R6", "Active", { paid: 5000, balance: 5000, dueDate: "2026-12-30" }),
  rp("R7", "Closed", { paid: 10000, balance: 0, dueDate: TODAY }),
  rp("R8", "Released", { paid: 7000, balance: 3000, dueDate: "2026-12-25" }),
  rp("R9", "Closed", { loaned: 2000, paid: 1500, balance: 500 }),          // closed with something left over: still not "active" or "outstanding"
  rp("R10", "Active", { loaned: 3000, paid: 3000, balance: 0 }),           // paid up but not yet closed: nothing to collect
];
const app = (ref, status, extra = {}) => ({ id: ref, ref, name: `Borrower ${ref}`, status, ...extra });
const APPS = [
  app("A1", "Pending"), app("A2", "Under Verification"), app("A3", "Under CI"), app("A4", "Under CI", { ciDecision: { recommendation: "Recommended for Approval" } }),
  app("A5", "Approved"), app("A6", "Released"), app("R3", "Active"), app("R4", "Active"), app("R1", "Overdue"), app("R2", "Overdue"), app("R7", "Closed"), app("A7", "Rejected"),
];
const X = { apps: APPS, repayments: REPAY, today: TODAY, tomorrow: TOMORROW, in7: IN7, rate: 86.04 };

// What the pages that open these lists do with the arguments (Loans: status, refs, from/to; Applications: statuses, ciDecision).
const listOf = ([page, a], x) => page === "accounts"
  ? x.repayments.filter((r) => (!a.status || r.status === a.status) && (!a.refs || a.refs.includes(r.ref)) && (!a.from || (r.status !== "Closed" && r.dueDate && r.dueDate >= a.from)) && (!a.to || (r.status !== "Closed" && r.dueDate && r.dueDate <= a.to)))
  : page === "applications" ? x.apps.filter((p) => (!a.statuses || a.statuses.includes(p.status)) && (!a.ciDecision || !!p.ciDecision)) : null;

test("R3-A2 the registry is in one marked block and lists every headline figure with its owner and its rule in words", () => {
  assert.ok(BLOCK, "the <kpi-registry> block is there");
  const ids = Object.keys(R.KPI_RULES);
  assert.deepStrictEqual(ids, ["applications", "pendingVerification", "underCI", "awaitingDecision", "readyForRelease", "activeLoans", "overdue", "dueToday", "due7", "disbursed", "collected", "outstanding", "repaymentRate"]);
  const items = Object.values(N.NAV_ITEMS).flatMap((groups) => groups.flatMap((g) => g.items));
  const pages = new Set(items.flatMap((i) => [i.id, ...(i.also || []), ...(i.tabs || []).map((t) => t.id)]));
  for (const id of ids) {
    const d = R.KPI_RULES[id];
    assert.ok(d.label && d.rule && d.rule.length > 25, `${id}: a label and a rule in words`);
    assert.ok(pages.has(d.owner), `${id}: owner page ${d.owner} is a page in the menus`);
    assert.ok(typeof d.open === "function" && (typeof d.rows === "function" || typeof d.value === "function"), id);
  }
  assert.strictEqual(new Set(ids.map((i) => R.KPI_RULES[i].label)).size, ids.length, "no two figures share a name");
});

test("R3-A2 each figure is worked out as its rule says", () => {
  const K = R.kpiAll(X);
  assert.strictEqual(K.applications.n, 12);
  assert.strictEqual(K.pendingVerification.n, 2, "Pending and Under Verification");
  assert.strictEqual(K.underCI.n, 2); assert.strictEqual(K.awaitingDecision.n, 1, "only the one with a recorded CI recommendation");
  assert.strictEqual(K.readyForRelease.n, 1);
  assert.strictEqual(K.overdue.n, 2); assert.strictEqual(K.overdue.amount, 5000, "their unpaid balance");
  assert.strictEqual(K.activeLoans.n, 7, "balance above zero and not Closed: R1 R2 R3 R4 R5 R6 R8 (overdue and Released included; not R9 closed, not R10 paid up)");
  assert.strictEqual(K.dueToday.n, 1, "R3 only: R7 is due today but Closed");
  assert.deepStrictEqual(K.due7.rows.map((r) => r.ref), ["R4", "R5"], "tomorrow through the seventh day, Active only: not today, not the eighth day, not Released");
  assert.strictEqual(K.disbursed.amount, 80000); assert.strictEqual(K.collected.amount, 51500); assert.strictEqual(K.outstanding.amount, 28000, "not R9 (closed) nor R10 (nothing owing)");
  assert.strictEqual(K.outstanding.n, 7);
  assert.strictEqual(K.repaymentRate.n, 86); assert.strictEqual(R.kpiAll({ ...X, rate: 86.04 }).repaymentRate.n, 86);
  assert.strictEqual(R.kpiAll({ ...X, rate: 86.06 }).repaymentRate.n, 86.1, "one decimal");
  assert.strictEqual(R.kpiAll({ ...X, rate: null }).repaymentRate.n, null, "nothing has fallen due: no rate, not 0");
  assert.strictEqual(R.kpiAll({ ...X, repayments: [], apps: [] }).overdue.n, 0);
  assert.strictEqual(R.kpiAll({ ...X, repayments: [], apps: [] }).disbursed.amount, 0);
});

test("R3-A2 every counted figure opens exactly the list it counted (the count and the filter are one rule)", () => {
  const K = R.kpiAll(X);
  let checked = 0;
  for (const id of Object.keys(K)) {
    const k = K[id];
    if (id === "collected" || id === "repaymentRate") continue;   // these open a report page, not a list of records
    const list = listOf(k.open, X);
    assert.ok(list, `${id}: opens a page of records`);
    if (id === "disbursed") { assert.strictEqual(list.length, X.repayments.length); checked++; continue; }
    assert.deepStrictEqual(list.map((r) => r.ref), k.rows.map((r) => r.ref), `${id}: the list it opens is the rows it counted`);
    checked++;
  }
  assert.ok(checked >= 10);
  assert.deepStrictEqual(K.overdue.open, ["accounts", { status: "Overdue", label: "Overdue accounts" }], "the same arguments the old tile sent");
  assert.deepStrictEqual(K.dueToday.open[1], { from: TODAY, to: TODAY, label: "Due today" });
  assert.deepStrictEqual(K.due7.open[1], { status: "Active", from: TOMORROW, to: IN7, label: "Due in the next 7 days" });
  assert.strictEqual(K.awaitingDecision.open[1].ciDecision, true);
});

test("R3 the journey strip has one cell per stage in the stage table's order; every application is in exactly one stage, or turned down", () => {
  const steps = R.kpiJourney({ apps: APPS }, N);
  assert.deepStrictEqual(steps.map((s) => s.stage), N.STAGES);
  assert.deepStrictEqual(steps.map((s) => s.n), [1, 1, 2, 1, 1, 2 + 2, 1], "Pending | Under Verification | Under CI x2 | Approved | Released | Active x2 + Overdue x2 | Closed");
  const rejected = APPS.filter((a) => N.STATUS_STAGE[a.status] === -1).length;
  assert.strictEqual(steps.reduce((t, s) => t + s.n, 0) + rejected, APPS.length);
  for (const s of steps) assert.deepStrictEqual(s.statuses, N.statusesAt(s.stage), `${s.stage}: the statuses are the stage table's`);
  steps.slice(0, 4).forEach((s) => { assert.strictEqual(s.open[0], "applications"); assert.deepStrictEqual(listOf(s.open, X).map((a) => a.ref), APPS.filter((a) => s.statuses.includes(a.status)).map((a) => a.ref), s.stage); });
  steps.slice(4).forEach((s) => { assert.strictEqual(s.open[0], "accounts"); assert.deepStrictEqual(s.open[1].refs, APPS.filter((a) => s.statuses.includes(a.status)).map((a) => a.ref), s.stage); });
  assert.deepStrictEqual(R.kpiJourney({ apps: [] }, N).map((s) => s.n), [0, 0, 0, 0, 0, 0, 0]);
});

test("R3 stage names: one display name per stage, used by the journey and by 'How the program works'", () => {
  assert.strictEqual(N.stageLabel("CI"), "Credit investigation");
  for (const s of N.STAGES.filter((x) => x !== "CI")) assert.strictEqual(N.stageLabel(s), s);
  assert.ok(!/STAGE_NAME/.test(JSX), "no second copy of the names");
  assert.ok(/\{stageLabel\(st\)\}/.test(JSX));
});

// ── no page counts a headline figure for itself ───────────────────────────────────────────────────────

const fnBody = (name) => {
  const a = JSX.indexOf(`function ${name}(`);
  assert.ok(a > 0, name);
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class )/);
  return rest.slice(0, next);
};
const COPIES = [
  [/\.filter\([^)]*"(Overdue|Under CI|Under Verification|Pending|Approved)"[^)]*\)/, "a status count"],
  [/\.includes\((a|r|x)\.status\)/, "a status-list count"],
  [/dueDate\s*(>=|<=)\s*(tomorrowISO|in7ISO)/, "the seven-day window"],
  [/\.reduce\(\(?\s*s\s*,\s*r\s*\)?\s*=>\s*s\s*\+\s*r\.(loaned|paid|balance)/, "a money total"],
  [/REPORTING\.snapshot\(/, "a repayment rate of its own"],
];
test("R3-A2 the pages that show headline figures read them from the registry and define no copy", () => {
  for (const page of ["LguDashboard", "CoopDashboard", "MonitoringPage", "DshStatusPanel", "StatusBreakdownPanel", "OvsStatusPanel"]) {
    // edit requests are not loan applications: their "Pending" is a different thing
    const body = fnBody(page).split("\n").filter((l) => !/editRequests/.test(l)).join("\n");
    assert.ok(/kpisOf\(store\)/.test(body), `${page} asks the registry`);
    for (const [re, what] of COPIES) assert.ok(!re.test(body), `${page} counts ${what} itself: ${(body.match(re) || [""])[0]}`);
  }
  const apps = fnBody("ApplicationsPage");
  assert.ok(/kpisOf\(store\)\.awaitingDecision\.rows/.test(apps));
  assert.ok(!/a\.status === "Under CI" && a\.ciDecision\)/.test(apps), "the approver's queue is the registry's rule");
  const coll = fnBody("CollectionsPage");
  assert.ok(/kpisOf\(store\)\.overdue\.n/.test(coll) && /kpisOf\(store\)\.outstanding\.amount/.test(coll));
  assert.ok(!/payments\.filter\(r=>r\.status==="Overdue"\)\.length/.test(coll));
});

test("R3-A2 nowhere in the page adds up overdue balances or counts the awaiting-decision queue on its own", () => {
  const outside = JSX.replace(BLOCK[1], "");
  assert.ok(!/\.filter\(r => r\.status === "Overdue"\)\.reduce\(/.test(outside), "the overdue balance comes from the registry");
  assert.ok(!/a\.status === "Under CI" && a\.ciDecision/.test(outside), "the awaiting-decision rule is written once");
});

test("R3-A2 the registry itself is not repeated: one definition of KPI_RULES and no figure's rule written out elsewhere under another name", () => {
  assert.strictEqual((JSX.match(/const KPI_RULES = \{/g) || []).length, 1);
  assert.strictEqual((JSX.match(/const kpisOf = /g) || []).length, 1);
  assert.ok(/<kpi-registry>/.test(JSX) && /<\/kpi-registry>/.test(JSX));
  for (const id of Object.keys(R.KPI_RULES)) assert.ok(new RegExp(`kpisOf\\([^)]*\\)\\.${id}\\b|K\\.${id}\\b`).test(JSX.replace(BLOCK[1], "")), `${id} is used by some page`);
});

// ── Home ──────────────────────────────────────────────────────────────────────────────────────────────

test("R3 Home: the LGU Admin page (also the Councilor's Program dashboard tab) and the Coop Officer page open with the journey strip, and numbers are not shown twice", () => {
  for (const page of ["LguDashboard", "CoopDashboard"]) assert.ok(/<JourneyStrip store=\{store\} isMobile=\{isMobile\} \/>/.test(fnBody(page)), page);
  const lgu = fnBody("LguDashboard");
  assert.ok(!/label:"Pending Verification"/.test(lgu) && !/label:"Under Credit Investigation"/.test(lgu), "the strip carries those two; the alerts do not repeat them");
  assert.deepStrictEqual([...lgu.matchAll(/label:K\.(\w+)\.label/g)].map((m) => m[1]), ["disbursed", "collected", "repaymentRate"], "at most four headline figures: three tiles");
  assert.ok(!/Awaiting your decision.*\n.*Overdue accounts/.test(lgu) && !/label:"Overdue accounts"/.test(lgu), "overdue is not repeated in 'Your work today'");
  assert.ok(!/coop-tile|label:"Total Apps"/.test(fnBody("CoopDashboard")), "the Coop tiles that repeated the strip and the alerts are gone");
  const strip = fnBody("JourneyStrip");
  assert.ok(/journeyOf\(store\)/.test(strip) && /data-testid=\{`journey-\$\{s\.stage\}`\}/.test(strip));
  assert.ok(/disabled=\{!s\.n\}/.test(strip), "an empty stage is not a button");
  assert.ok(/\{stageLabel\(s\.stage\)\}<\/span>/.test(strip), "the stage is shown under its one display name");
  assert.ok(/<ol /.test(strip) && /aria-label=\{`\$\{stageLabel\(s\.stage\)\}/.test(strip), "a list, each cell named for a screen reader");
  assert.ok(/journeyOf = \(store = \{\}\) => kpiJourney\(\{ apps: store\.apps \|\| \[\] \}, \{ STAGES, STATUS_STAGE, statusesAt \}\)/.test(JSX), "from the stage table");
});

test("R3 the Home tours point at things that are on the page", () => {
  assert.ok(/heading:\/\^Where everything stands\//.test(JSX) && /Where everything stands<\/h3>/.test(JSX));
  assert.ok(/button:\/Total disbursed\//.test(JSX), "a tile's text starts with its value, so the tour matches the label anywhere in it");
  assert.ok(!/button:\/Applications ›\//.test(JSX), "the old 'Applications' tile is not a tour target any more");
});
