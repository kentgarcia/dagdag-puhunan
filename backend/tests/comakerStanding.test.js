"use strict";
// R9-A5 (11.2.7): a released loan whose co-maker has a loan of their own that is late carries an advisory flag, the day after that loan turns late,
// and the officer is told once. It changes no status and asks nothing of the co-maker (D-G, R9-A7). Worked out with a fake clock: `today` is an argument.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const C = require("../src/lib/contacts");

const JSX = fs.readFileSync(path.join(__dirname, "..", "..", "src", "dagdagpuhunan-system.jsx"), "utf8");
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const fnBody = (name) => {
  const a = JSX.indexOf(`function ${name}(`);
  assert.ok(a > 0, name);
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class |\/\/ ─── )/);
  return rest.slice(0, next);
};

/** A loan of 3 monthly instalments from `release`; paid[i]: the instalment was paid on its due date. */
function loan(ref, release, paid, extra = {}) {
  const schedule = paid.map((p, i) => { const dueDate = addMonths(release, i + 1);
    return p ? { instalment: i + 1, dueDate, amount: 1000, paidAmount: 1000, status: "Paid", paidOn: dueDate } : { instalment: i + 1, dueDate, amount: 1000, paidAmount: 0, status: "Pending", paidOn: null }; });
  const open = paid.some((p) => !p);
  return { ref, loaned: 3000, releasedOn: release, status: open ? "Active" : "Closed", balance: open ? 1000 * paid.filter((p) => !p).length : 0, schedule, paymentHistory: [], ...extra };
}
const apps = [
  { ref: "V1", name: "Pedro Cruz", contact: "09990000000", barangay: "Nueva" },
  { ref: "V2", name: "Rita Go", contact: "09123456789", barangay: "Nueva" },
  { ref: "A1", name: "Ana Lim", contact: "09171234567", barangay: "Landayan" },
  { ref: "A2", name: "Ben Tan", contact: "09181112222", barangay: "Landayan" },
];
const comaker = (ref, name, phone, role = "comaker") => ({ applicationRef: ref, role, name, phone });
const ANA = ["Ana Lim", "0917 123 4567"];
const RELEASE = "2026-09-01", DUE2 = addMonths(RELEASE, 2);          // Ana's second instalment falls due on 2026-11-01
const stand = (today, over = {}) => C.comakerStanding({
  contacts: [comaker("V1", ...ANA)], apps,
  loans: [loan("V1", "2026-10-01", [true, false, false]), loan("A1", RELEASE, [true, false, false])], today, ...over });

test("R9-A5 the flag appears the day after the co-maker's loan turns late, and not before", () => {
  assert.deepStrictEqual(stand(addDays(RELEASE, 1)), [], "nothing is late yet");
  assert.deepStrictEqual(stand(addMonths(RELEASE, 1)), [], "the first instalment was paid");
  assert.deepStrictEqual(stand(DUE2), [], "due today is not late");
  assert.deepStrictEqual(stand(addDays(DUE2, 1)), [{ ref: "V1", name: "Ana Lim", theirRefs: ["A1"], daysLate: 1 }], "late the next day: flagged within the day");
  assert.strictEqual(stand(addDays(DUE2, 10))[0].daysLate, 10, "and the count follows the clock");
});

test("R9-A5 the flag goes when the co-maker's loan is up to date or closed", () => {
  const late = addDays(DUE2, 5);
  assert.strictEqual(stand(late).length, 1);
  assert.deepStrictEqual(stand(late, { loans: [loan("V1", "2026-10-01", [true, false, false]), loan("A1", RELEASE, [true, true, false])] }), [], "caught up");
  assert.deepStrictEqual(stand(late, { loans: [loan("V1", "2026-10-01", [true, false, false]), loan("A1", RELEASE, [true, true, true])] }), [], "closed");
});

test("R9-A5 only a released, open loan with a co-maker is flagged: not a trusted contact, a closed loan, or the loan itself", () => {
  const late = addDays(DUE2, 5), both = [loan("V1", "2026-10-01", [true, false, false]), loan("A1", RELEASE, [true, false, false])];
  assert.deepStrictEqual(stand(late, { contacts: [comaker("V1", ...ANA, "trusted_contact")] }), [], "a trusted contact vouches for nothing");
  assert.deepStrictEqual(stand(late, { loans: [loan("V1", "2026-06-01", [true, true, true]), loan("A1", RELEASE, [true, false, false])] }), [], "the vouched loan is closed");
  assert.deepStrictEqual(stand(late, { contacts: [comaker("A1", ...ANA)] }), [], "a person's own loan is not weighed against itself");
  assert.deepStrictEqual(stand(late, { contacts: [comaker("V2", ...ANA)], loans: both }), [], "V2 is not a released loan");
  assert.deepStrictEqual(stand(late, { contacts: [comaker("V1", "Someone Else", "0999 888 7777")] }), [], "another person");
  assert.deepStrictEqual(stand(late, { contacts: [], loans: both }), []);
  assert.deepStrictEqual(C.comakerStanding(null), []);
  assert.deepStrictEqual(C.comakerStanding({}), []);
});

test("R9-A5 two vouched loans are both flagged, the longest wait first, and the flag says nothing of what to do", () => {
  const today = addDays(DUE2, 8);
  const loans = [loan("V1", "2026-10-01", [true, false, false]), loan("V2", "2026-10-05", [true, false, false]), loan("A1", RELEASE, [true, false, false])];
  const flags = stand(today, { contacts: [comaker("V1", ...ANA), comaker("V2", ...ANA)], loans });
  assert.deepStrictEqual(flags.map((f) => f.ref), ["V1", "V2"]);
  assert.ok(flags.every((f) => f.theirRefs.length === 1 && f.theirRefs[0] === "A1" && f.daysLate === 8));
  // a longer-late co-maker goes first
  const ben = comaker("V2", "Ben Tan", "0918 111 2222");
  const first = stand(today, { contacts: [comaker("V1", ...ANA), ben], loans: [...loans, loan("A2", "2026-08-01", [true, false, false])] });
  assert.deepStrictEqual(first.map((f) => f.name), ["Ben Tan", "Ana Lim"], "Ben's instalment fell due on 2026-10-01");
});

test("R9-A5 and R9-A7 wiring: the store holds the flags, the rows and the summary show them, and the notice is raised once and asks nothing", () => {
  assert.match(JSX, /const comakerFlags = useMemo\(\(\) => \(currentUser && currentUser\.role !== "msme_borrower" && contacts\.some\(c => c\.role === "comaker"\)\)\s+\? comakerStanding\(\{ contacts, loans: historyInput\(repayments\), apps, today: dayTick \}\) : \[\]/, "the flags are worked out from the records and the clock, for staff");
  assert.match(JSX, /recordContactCheck, comakerFlags,   \/\/ R9/, "in the store bundle");
  const rows = (JSX.match(/<ComakerStandingFlag loanRef=\{r\.ref\} store=\{store\} compact \/>/g) || []).length;
  assert.strictEqual(rows, 2, "the account card and the account table row");
  assert.match(fnBody("ContactSummary"), /<ComakerStandingFlag loanRef=\{app\?\.ref\} store=\{store\} \/>/);
  const flag = fnBody("ComakerStandingFlag");
  assert.match(flag, /data-testid="comaker-flag"/);
  assert.match(flag, /it changes nothing on this loan, and nothing is asked of the co-maker/);
  // the notice: demo mode only, once per loan and co-maker loan, for the people who record payments
  assert.match(JSX, /if \(!currentUser \|\| loading \|\| live\(\) \|\| !can\(currentUser, "payment\.record"\) \|\| !comakerFlags\.length\) return;/);
  assert.match(JSX, /const id = `\$\{f\.ref\}\|comaker\|\$\{f\.theirRefs\.join\(","\)\}`;\s+if \(seen\.has\(id\)\) continue;/);
  assert.match(JSX, /pushNotif\("A co-maker's loan is overdue"/);
  for (const text of [flag, JSX.slice(JSX.indexOf('pushNotif("A co-maker'), JSX.indexOf('pushNotif("A co-maker') + 420)]) assert.doesNotMatch(text, /liab|guarant|must pay|responsible for/i);
});
