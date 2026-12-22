"use strict";
// R9 11.2.6: the stage tracker's sub-step for staff ("References checked: 1 of 2") and the borrower's wait, by name and nothing more
// (src/shell/references.js). The borrower never reads what the officer found, and no wording implies a co-maker pays (D-G, R9-A7).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { referencesProgress, CONTACT_ROLES } = require("../src/lib/contacts");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const fnBody = (name) => {
  const a = JSX.indexOf(`function ${name}(`);
  assert.ok(a > 0, name);
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class |\/\/ ─── )/);
  return rest.slice(0, next);
};
let R;
test.before(async () => { R = await import(pathToFileURL(path.join(ROOT, "src/shell/references.js")).href); });

const word = (role, l) => CONTACT_ROLES[role][l === "fil" ? "fil" : "en"].toLowerCase();
const person = (role, name, effect) => ({ applicationRef: "DP-1", role, name, check: effect ? { effect } : null });
const two = [person("comaker", "Ana Cruz", "strengthens"), person("trusted_contact", "Ben Lim", null)];
const staff = (status, list) => R.referencesLine({ status, contacts: list, progress: referencesProgress(list), audience: "staff" });
const borrower = (status, list, lang = "en") => R.referencesLine({ status, contacts: list, progress: referencesProgress(list), audience: "borrower", lang, word });

test("R9-A4 staff: no one named, or a rejected file, shows no sub-step", () => {
  for (const status of ["Pending", "Under CI", "Approved", "Active"]) assert.strictEqual(staff(status, []), null, status);
  assert.strictEqual(staff("Under CI", null), null);
  assert.strictEqual(staff("Rejected", two), null);
});

test("R9-A4 staff: the sub-step reads 'References checked: 1 of 2' and says when it is still to be done", () => {
  assert.deepStrictEqual(staff("Under CI", two), { text: "References checked: 1 of 2", tone: "amber" }, "during the investigation, with one left");
  assert.deepStrictEqual(staff("Under CI", [person("comaker", "Ana Cruz", "neutral")]), { text: "References checked: 1 of 1", tone: "green" });
  assert.deepStrictEqual(staff("Pending", two), { text: "References checked: 1 of 2 (done in the credit investigation)", tone: "grey" }, "named, not due yet");
  assert.strictEqual(staff("Under Verification", two).tone, "grey");
  assert.deepStrictEqual(staff("Approved", two), { text: "References checked: 1 of 2", tone: "grey" }, "after the investigation an unchecked reference is a fact, not a wait");
  assert.deepStrictEqual(staff("Active", [person("comaker", "Ana Cruz", "weakens")]), { text: "References checked: 1 of 1", tone: "green" });
});

test("R9-A4 borrower: the wait names the person and says nothing of what was found", () => {
  const one = [person("comaker", "Ana Cruz", "blocks")];   // a blocking check the borrower must never be able to tell from the line
  assert.strictEqual(borrower("Under CI", one).text, "Waiting for your co-maker, Ana Cruz, to be contacted.");
  assert.strictEqual(borrower("Under CI", one).text, borrower("Under CI", [person("comaker", "Ana Cruz", null)]).text, "the same line whatever the officer found");
  assert.strictEqual(borrower("Under CI", two).text, "Waiting for your co-maker, Ana Cruz and your trusted contact, Ben Lim, to be contacted.");
  assert.strictEqual(borrower("Pending", one).text, "Your co-maker, Ana Cruz, will be contacted during the credit investigation.");
  assert.strictEqual(borrower("Under Verification", one).tone, "grey");
  assert.strictEqual(borrower("Under CI", one).tone, "amber");
});

test("R9-A4 borrower: Filipino, and nothing once the investigation is over or the file is turned down", () => {
  const one = [person("comaker", "Ana Cruz", null)];
  assert.strictEqual(borrower("Under CI", one, "fil").text, "Hinihintay na makontak ang iyong kasamang magpapatunay, Ana Cruz.");
  assert.strictEqual(borrower("Pending", two, "fil").text, "Makokontak ang iyong kasamang magpapatunay, Ana Cruz at ang iyong taong mapagkakatiwalaan, Ben Lim, sa credit investigation.");
  for (const status of ["Approved", "Released", "Active", "Overdue", "Closed", "Rejected"]) assert.strictEqual(borrower(status, one), null, status);
  assert.strictEqual(borrower("Under CI", []), null);
});

test("R9-A7 no line implies that a co-maker pays", () => {
  const all = [];
  for (const status of ["Pending", "Under Verification", "Under CI", "Approved"]) for (const lang of ["en", "fil"]) {
    for (const l of [staff(status, two), borrower(status, two, lang)]) if (l) all.push(l.text);
  }
  assert.ok(all.length >= 8);
  for (const t of all) assert.doesNotMatch(t, /liab|guarant|responsib|must pay|pananagutan|magbayad|obligat/i, t);
});

test("R9-A4 wiring: the staff window shows it under the tracker, the borrower's panel gets the contacts and adds the line to the status note", () => {
  assert.match(JSX, /import \{ referencesLine \} from "\.\/shell\/references\.js";/);
  assert.match(JSX, /<StageTracker status=\{selected\.status\} \/>\s*\{!isMsme && <ReferencesStep app=\{selected\} store=\{store\} \/>\}/, "staff only, not the borrower's own window");
  const step = fnBody("ReferencesStep");
  assert.match(step, /audience: "staff"/);
  assert.match(step, /data-testid="references-step" data-tone=\{line\.tone\}/);
  const panels = fnBody("BorrowerPanels");
  assert.match(panels, /audience: "borrower", lang,/);
  assert.match(panels, /contacts\.filter\(c => c\.applicationRef === myApp\.ref\)/, "only this application's people");
  assert.match(panels, /if \(refLine\) note\.push\(refLine\.text\);/);
  assert.match(JSX, /<BorrowerPanels [^>]*contacts=\{store\.contacts \|\| \[\]\} \/>/);
});

test("R9-A2 the downloaded and printed CI report carries the references flag beside the score, and says it is not in it", () => {
  const report = JSX.slice(JSX.indexOf("const buildCIReportHTML = "), JSX.indexOf("const buildCIReportHTML = ") + 9000);
  assert.match(report, /const refFlag = ctx\.contacts && ctx\.contacts\.length \? contactFlag\(ctx\.contacts\) : null;/);
  assert.match(report, /References \(co-maker and trusted contact\): \$\{e\(refFlag\.effect \? refFlag\.label : "Not yet checked"\)\}/);
  assert.match(report, /\$\{e\(CONTACT_NOTE\.en\)\} This flag does not change the weighted total\./);
  assert.ok(report.indexOf("${refsHtml}") > report.indexOf("Recommendation: <b>") && report.indexOf("${refsHtml}") < report.indexOf("${noCollateralHtml(e)}"), "after the recommendation, before the collateral note");
  assert.match(JSX, /buildCIReportHTML\(rec, app, \{ by: user\?\.name, contacts: \(store\.contacts \|\| \[\]\)\.filter\(c => c\.applicationRef === rec\.applicationRef\) \}\)/, "both the print and the download use this");
});
