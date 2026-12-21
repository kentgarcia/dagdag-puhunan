"use strict";
// R3 5.2: every application says which step it waits for, who takes it, and (for someone who can) where to go, from the stage table.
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
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class )/);
  return rest.slice(0, next);
};

// The real role table and labels from the page file, so the matrix below cannot drift from what the roles may do.
const CAPS = new Function(`${JSX.match(/const ROLE_CAPABILITIES = \{[\s\S]*?\n\};/)[0]}\nreturn ROLE_CAPABILITIES;`)();
const LABELS = new Function(`${JSX.match(/const ROLE_LABELS = \{[\s\S]*?\n\};/)[0]}\nreturn ROLE_LABELS;`)();
const holdersOf = (cap) => [...new Set(Object.keys(CAPS).filter((r) => CAPS[r].includes(cap)).map((r) => LABELS[r] || "System"))];

let NAV, NS;
test.before(async () => { NAV = await load("navMap.js"); NS = await load("nextStep.js"); });
const ctx = (role) => ({ holds: (cap) => (CAPS[role] || []).includes(cap), holders: holdersOf, inMenu: (page) => !!NAV.whereIs(role, page) });
const app = (status, extra = {}) => ({ id: "x1", ref: "DP-2026-0099", name: "Test Borrower", status, ...extra });

test("R3 every status the stage table knows has a next step, in a stage of the table", () => {
  for (const status of Object.keys(NAV.STATUS_STAGE)) {
    const s = NS.stepOf(app(status, status === "Under CI" ? { ciDecision: { recommendation: "x" } } : {}));
    assert.ok(s, status);
    assert.ok(s.end || NAV.STAGES.includes(s.stage), `${status}: stage ${s.stage}`);
    assert.ok(s.headline, status);
  }
  assert.strictEqual(NS.stepOf(app("Nonsense")), null, "an unknown status says nothing rather than guessing");
  assert.strictEqual(NS.stepOf(null), null);
});

test("R3 the step follows the status: papers, investigation, decision, release, payments", () => {
  const stage = (status, extra) => NS.stepOf(app(status, extra)).stage;
  assert.strictEqual(stage("Pending"), "Verification");
  assert.strictEqual(stage("Under Verification"), "Verification");
  assert.strictEqual(stage("Under CI"), "CI");
  assert.strictEqual(stage("Under CI", { ciDecision: { recommendation: "Recommended for Approval" } }), "Approval", "once the investigation is recorded the next step is the decision");
  assert.strictEqual(stage("Approved"), "Release");
  for (const s of ["Released", "Active", "Overdue"]) assert.strictEqual(stage(s), "Active");
  assert.strictEqual(NS.stepOf(app("Closed")).end, true);
  assert.strictEqual(NS.stepOf(app("Rejected")).end, true);
  assert.strictEqual(NS.stepOf(app("Rejected")).stage, null);
});

test("R3 who takes a step and where it is taken come from the stage table, not from this module", () => {
  for (const [status, st] of [["Pending", "Verification"], ["Under CI", "CI"], ["Approved", "Release"], ["Active", "Active"]]) {
    const s = NS.stepOf(app(status));
    assert.strictEqual(s.cap, NAV.STAGE_GUIDE[st].cap, `${status}: capability`);
  }
  assert.strictEqual(NS.stepOf(app("Pending")).page, NAV.STAGE_GUIDE.Verification.page);
  assert.strictEqual(NS.stepOf(app("Under CI")).page, NAV.STAGE_GUIDE.CI.page);
  // the decision and the release are taken in the application window itself
  for (const [status, extra] of [["Under CI", { ciDecision: {} }], ["Approved", {}]]) {
    const s = NS.stepOf(app(status, extra)); assert.strictEqual(s.here, true, status); assert.strictEqual(s.page, "applications");
  }
  const n = NS.nextStep(app("Pending"), ctx("coop_officer"));
  assert.strictEqual(n.does, NAV.STAGE_GUIDE.Verification.does, "the description is the stage table's");
  assert.strictEqual(n.label, "Verification");
  assert.strictEqual(NS.nextStep(app("Under CI"), ctx("coop_officer")).label, "Credit investigation", "the display name of the stage");
});

test("R3 each role sees its own next step: a button where it can act, the name of who acts where it cannot", () => {
  // Coop Officer: checks papers and investigates, opens the right tool on this application
  let n = NS.nextStep(app("Pending"), ctx("coop_officer"));
  assert.strictEqual(n.mine, true); assert.deepStrictEqual(n.action, { page: "applications", args: { refs: ["DP-2026-0099"], openRef: "DP-2026-0099", label: "Check the papers: DP-2026-0099" }, text: "Check the papers" });
  n = NS.nextStep(app("Under CI"), ctx("coop_officer"));
  assert.strictEqual(n.action.page, "ci"); assert.strictEqual(n.action.args.openRef, "DP-2026-0099");
  // LGU Admin cannot check papers or investigate: no button, and the card names the Coop Officer
  for (const status of ["Pending", "Under Verification", "Under CI"]) {
    n = NS.nextStep(app(status), ctx("lgu_admin"));
    assert.strictEqual(n.mine, false, status); assert.strictEqual(n.action, null, status); assert.deepStrictEqual(n.who, ["Coop Officer"], status);
  }
  // the decision and the release are the LGU Admin's, taken in the window, so there is no button to another page
  n = NS.nextStep(app("Under CI", { ciDecision: {} }), ctx("lgu_admin"));
  assert.strictEqual(n.mine, true); assert.strictEqual(n.here, true); assert.strictEqual(n.action, null);
  n = NS.nextStep(app("Under CI", { ciDecision: {} }), ctx("coop_officer"));
  assert.strictEqual(n.mine, false); assert.deepStrictEqual(n.who, ["LGU Admin"], "only the LGU Admin decides");
  n = NS.nextStep(app("Approved"), ctx("lgu_admin")); assert.strictEqual(n.mine, true); assert.strictEqual(n.here, true);
  assert.deepStrictEqual(NS.nextStep(app("Approved"), ctx("coop_officer")).who, ["LGU Admin"]);
  // the Councilor reads, and never gets a button
  for (const status of ["Pending", "Under CI", "Approved", "Active", "Overdue"]) {
    n = NS.nextStep(app(status), ctx("city_councilor")); assert.strictEqual(n.mine, false, status); assert.strictEqual(n.action, null, status);
  }
  // loans: both collecting roles open the loan in Loans
  for (const role of ["lgu_admin", "coop_officer"]) {
    n = NS.nextStep(app("Overdue"), ctx(role));
    assert.deepStrictEqual(n.action, { page: "accounts", args: { refs: ["DP-2026-0099"], label: "Loan account DP-2026-0099" }, text: "Open the loan" }, role);
  }
  assert.deepStrictEqual(NS.nextStep(app("Active"), ctx("city_councilor")).who.sort(), ["Coop Officer", "LGU Admin"]);
});

test("R3 a button appears only for a page that is in the person's menu", () => {
  // a role that holds the capability but whose menu lacks the page gets the words, not a dead link
  const noMenu = { holds: () => true, holders: holdersOf, inMenu: () => false };
  const n = NS.nextStep(app("Pending"), noMenu);
  assert.strictEqual(n.mine, true); assert.strictEqual(n.action, null);
});

test("R3 an application that has ended says so and offers nothing to do", () => {
  for (const status of ["Closed", "Rejected"]) {
    const n = NS.nextStep(app(status), ctx("lgu_admin"));
    assert.strictEqual(n.end, true); assert.strictEqual(n.action, null); assert.deepStrictEqual(n.who, []); assert.strictEqual(n.mine, false);
  }
  assert.strictEqual(NS.nextStep(app("Closed"), ctx("lgu_admin")).headline, "Paid in full");
});

test("R3 the card is in the application window for staff, and not for a borrower", () => {
  assert.match(JSX, /\{!isMsme && <NextStepCard app=\{selected\} store=\{store\} tabs=\{winTabs\.map\(t => t\.id\)\} onTab=\{setWinTab\} \/>\}/);
  const card = fnBody("NextStepCard");
  assert.match(card, /nextStep\(app, \{ holds: cap => can\(user, cap\), holders: holdersOf, inMenu: page => !!whereIs\(user\.role, page\), tabs: onTab \? tabs : \[\] \}\)/);
  assert.match(card, /data-testid="next-step-go"/);
  assert.match(card, /n\.action\.tab \? onTab\?\.\(n\.action\.tab\) : store\.nav\?\.\(n\.action\.page, n\.action\.args\)/);
});

test("R3 'who does what' is read from one place: How the program works and the card use the same holdersOf", () => {
  assert.strictEqual((JSX.match(/const holdersOf = /g) || []).length, 1);
  assert.doesNotMatch(JSX, /const holders = cap =>/, "no second copy in How the program works");
  assert.match(fnBody("HowItWorksPage"), /holdersOf\(g\.cap\)/);
});

test("R3 the Applications list and the credit investigation open the application they are sent", () => {
  const apps = fnBody("ApplicationsPage"), ci = fnBody("CIPage");
  assert.match(apps, /const ref = store\.navFilter\?\.page === "applications" && store\.navFilter\.openRef;/);
  assert.match(apps, /if \(a\) setSelected\(a\);/);
  assert.match(ci, /nf\?\.page === "ci" && nf\.openRef\) setSelectedRef\(nf\.openRef\)/);
  // what the card sends is what those pages read: the page ids the stage table names (the papers check is taken in the Applications page)
  assert.strictEqual(NAV.STAGE_GUIDE.Verification.page, "applications"); assert.strictEqual(NAV.STAGE_GUIDE.CI.page, "ci");
});
