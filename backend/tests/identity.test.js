"use strict";
// R11 · which borrower record an application joins: never by the name alone.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { chooseBorrower, checkIdentityAnswer, identityOf, nameCouldMatch } = require("../src/lib/identity");

const row = (ref, o = {}) => ({ ref, full_name: "Maria Santos", contact: "", email: "", barangay: "Landayan", borrower_id: null, borrower_user_id: null, ...o });
const id = (r, birth) => identityOf(r, birth);
const pick = (app, others, decisions = []) => chooseBorrower(id(app), others.map((o) => id(o)), decisions);

test("R11 two people with the same name get two borrower records", () => {
  const app = row("NEW", { barangay: "Landayan", contact: "09171111111" });
  const earlier = row("OLD", { borrower_id: 5, barangay: "Landayan", contact: "09992222222" });
  assert.equal(pick(app, [earlier]).borrowerId, null, "same name and barangay, nothing else: a question, not a link");
  assert.equal(pick(row("N2", { barangay: "Nueva" }), [earlier]).borrowerId, null, "same name, other barangay");
});

test("R11 the same person is found when a second thing agrees, even with another spelling", () => {
  const earlier = row("OLD", { full_name: "Maria Dela Cruz", borrower_id: 5, contact: "0917 123 4567" });
  const hit = pick(row("NEW", { full_name: "Maria Delacruz", contact: "+63 917 123 4567" }), [earlier]);
  assert.equal(hit.borrowerId, 5); assert.match(hit.reason, /same contact number/);
  const byBirth = chooseBorrower(id(row("NEW", { full_name: "Jose Reyes" }), "1990-04-04"), [id(row("OLD", { full_name: "José Reyes", borrower_id: 8 }), "1990-04-04")], []);
  assert.equal(byBirth.borrowerId, 8);
  const otherBirth = chooseBorrower(id(row("NEW", { full_name: "Jose Reyes", contact: "09171234567" }), "1990-04-04"), [id(row("OLD", { full_name: "Jose Reyes", borrower_id: 8, contact: "09171234567" }), "1985-01-01")], []);
  assert.equal(otherBirth.borrowerId, null, "different birth dates mean different people");
});

test("R11 an officer's answer decides, in either direction", () => {
  const app = row("NEW", { full_name: "Ma. Teresa Santos-Cruz" }), earlier = row("OLD", { borrower_id: 5, full_name: "Maria Santos" });
  assert.equal(pick(app, [earlier]).borrowerId, null);
  const same = pick(app, [earlier], [{ applicationRef: "NEW", otherRef: "OLD", decision: "same" }]);
  assert.equal(same.borrowerId, 5); assert.equal(same.reason, "confirmed by an officer");
  assert.equal(pick(app, [earlier], [{ applicationRef: "OLD", otherRef: "NEW", decision: "same" }]).borrowerId, 5);
  const alike = row("NEW", { contact: "09171234567" }), likeOld = row("OLD", { borrower_id: 5, contact: "09171234567" });
  assert.equal(pick(alike, [likeOld]).borrowerId, 5);
  assert.equal(pick(alike, [likeOld], [{ applicationRef: "NEW", otherRef: "OLD", decision: "different" }]).borrowerId, null, "an officer said no");
});

test("R11 an application already linked keeps its link; two possible records are not guessed between", () => {
  assert.deepEqual(chooseBorrower({ ref: "A", borrowerId: 9, name: "x" }, [], []), { borrowerId: 9, reason: "already linked" });
  const app = row("NEW", { contact: "09171234567" });
  const two = pick(app, [row("O1", { borrower_id: 1, contact: "09171234567" }), row("O2", { borrower_id: 2, contact: "09171234567" })]);
  assert.equal(two.borrowerId, null); assert.equal(two.ambiguous, true);
  const one = pick(app, [row("O1", { borrower_id: 1, contact: "09171234567" }), row("O1b", { borrower_id: 1, contact: "09171234567" })]);
  assert.equal(one.borrowerId, 1, "two applications of one borrower record are not a conflict");
  assert.equal(pick(app, [row("O3", { borrower_id: null, contact: "09171234567" })]).borrowerId, null, "an earlier application without a borrower record has nothing to join");
  assert.equal(pick(row("NEW", { borrower_user_id: 7 }), [row("O4", { full_name: "Someone Else", borrower_id: 4, borrower_user_id: 7 })]).borrowerId, 4, "the same online account is the same person, whatever name was typed");
  assert.equal(pick(row("NEW", { borrower_user_id: 7 }), [row("O5", { full_name: "Someone Else", borrower_id: 4, borrower_user_id: 8 })]).borrowerId, null, "another account, another name: nothing");
});

test("R11 names too different are skipped before anything is read", () => {
  assert.equal(nameCouldMatch(row("A"), row("B", { full_name: "Maria Santos" })), true);
  assert.equal(nameCouldMatch(row("A"), row("B", { full_name: "Pedro Reyes" })), false);
});

test("R11 the answer's body is checked", () => {
  assert.deepEqual(checkIdentityAnswer({ other_ref: " DP-1 ", decision: "same" }, "DP-2"), { ok: true, other: "DP-1", decision: "same" });
  for (const [b, why] of [[{ decision: "same" }, /which earlier/], [{ other_ref: "DP-2", decision: "same" }, /different application/], [{ other_ref: "DP-1", decision: "maybe" }, /same person or different/], [null, /which earlier/]])
    { const r = checkIdentityAnswer(b, "DP-2"); assert.equal(r.ok, false); assert.match(r.error, why); }
});

test("R11 approval no longer joins a borrower by the name alone", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "routes", "applications.js"), "utf8");
  assert.ok(!/from\("borrowers"\)\s*\.select\("\*"\)\s*\.ilike\("full_name"/.test(src), "the old name-only lookup is gone");
  assert.match(src, /findBorrowerFor\(db, app\)/);
  assert.match(src, /decide_identity/);
});
