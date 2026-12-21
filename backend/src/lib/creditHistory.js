"use strict";
/**
 * R11 · a person's repayment record (credit history), and whether two records are the same person.
 *
 * The code between the two markers is copied verbatim into the front end (src/dagdagpuhunan-system.jsx);
 * backend/tests/creditHistory.test.js fails if the two differ. Edit both together.
 * It depends on nameScore and LIMITS from verify.js (the front end gets them from KATUWANG).
 */
const { nameScore, LIMITS } = require("./verify");
// <credit-history>
// R11 (21 Dec): a person's repayment record, worked out from their loans and never typed in. Each
// instalment is judged by its due date and the date it was paid: paid on or before the due date is on time,
// after it is late (by that many days), unpaid past its due date is late and still open. The same code sits in
// backend/src/lib/creditHistory.js; tests keep the two copies identical.
//
// The label's limits are defaults for the City to confirm (D-K). The record is shown to the officer and the
// borrower; nothing here approves, rejects or blocks anything, and nothing decides eligibility to re-apply.
const CH_REPEATED_SHARE = 1 / 3;     // two or more late instalments, and more than this share of those due: "Repeated lateness"
const CH_LONG_LATE_DAYS = 30;        // any instalment later than this: "Repeated lateness"
const CREDIT_LABELS = Object.freeze({
  none:      Object.freeze({ tone: "grey",  en: "No earlier loan",         fil: "Wala pang nakaraang utang" }),
  new:       Object.freeze({ tone: "grey",  en: "Too early to tell",       fil: "Masyado pang maaga" }),
  clean:     Object.freeze({ tone: "green", en: "Clean",                   fil: "Malinis" }),
  some_late: Object.freeze({ tone: "amber", en: "Some late payments",      fil: "May ilang huling bayad" }),
  repeated:  Object.freeze({ tone: "red",   en: "Repeated lateness",       fil: "Madalas na huli" }),
});
const LOAN_OUTCOMES = Object.freeze({
  closed_on_time: Object.freeze({ tone: "green", en: "Paid in full, on time", fil: "Bayad na lahat, laging nasa oras" }),
  closed_late:    Object.freeze({ tone: "amber", en: "Paid in full, some late", fil: "Bayad na lahat, may huli" }),
  active:         Object.freeze({ tone: "blue",  en: "Being repaid",          fil: "Binabayaran" }),
  overdue:        Object.freeze({ tone: "red",   en: "Overdue now",           fil: "Lampas na sa petsa ngayon" }),
});
const chDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const chDay = (v) => (v ? String(v).slice(0, 10) : "");
const chRound = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** One instalment from today's side: { state: on_time | late | unknown | not_due | waived, daysLate, open }. */
function instalmentRecord(row, today) {
  if (!row || row.status === "Waived") return { state: "waived", daysLate: 0, open: false };
  const paid = row.status === "Paid" || (Number(row.amount) > 0 && Number(row.paidAmount) + 0.005 >= Number(row.amount));
  if (paid) {
    if (!row.paidOn) return { state: "unknown", daysLate: 0, open: false };          // paid, but the date was not recorded
    const d = Math.max(0, chDays(chDay(row.dueDate), chDay(row.paidOn)));
    return { state: d > 0 ? "late" : "on_time", daysLate: d, open: false };
  }
  if (chDay(row.dueDate) < today) return { state: "late", daysLate: chDays(chDay(row.dueDate), today), open: true };
  return { state: "not_due", daysLate: 0, open: false };
}

/** One loan: { ref, loaned, status, balance, releasedOn, termMonths, schedule, penalties, penaltyTotal, paymentHistory }. */
function loanRecord(loan, today) {
  const rows = (Array.isArray(loan.schedule) ? loan.schedule : []).filter(Boolean)
    .slice().sort((a, b) => (chDay(a.dueDate) < chDay(b.dueDate) ? -1 : chDay(a.dueDate) > chDay(b.dueDate) ? 1 : 0));
  const inst = rows.map((r) => ({ instalment: r.instalment ?? null, dueDate: chDay(r.dueDate), amount: Number(r.amount) || 0, paidOn: r.paidOn ? chDay(r.paidOn) : null, ...instalmentRecord(r, today) }));
  const late = inst.filter((x) => x.state === "late"), onTime = inst.filter((x) => x.state === "on_time");
  const closed = loan.status === "Closed" || !(Number(loan.balance) > 0);
  const openLate = late.filter((x) => x.open).length;
  const pens = Array.isArray(loan.penalties) ? loan.penalties : [];
  const penaltyAmount = pens.length ? pens.reduce((t, p) => t + (Number(p.amount) || 0), 0) : Number(loan.penaltyTotal) || 0;
  const pays = (Array.isArray(loan.paymentHistory) ? loan.paymentHistory : []).map((p) => chDay(p.date)).filter(Boolean).sort();
  return {
    ref: loan.ref, loaned: Number(loan.loaned) || 0, termMonths: Number(loan.termMonths) || rows.length || null,
    releasedOn: loan.releasedOn ? chDay(loan.releasedOn) : null, closedOn: closed && pays.length ? pays[pays.length - 1] : null, closed,
    instalments: inst, onTime: onTime.length, late: late.length, openLate, unknown: inst.filter((x) => x.state === "unknown").length,
    maxDaysLate: late.reduce((m, x) => Math.max(m, x.daysLate), 0),
    penaltyCount: pens.length || (penaltyAmount > 0 ? 1 : 0), penaltyAmount: chRound(penaltyAmount),
    outcome: closed ? (late.length > 0 || penaltyAmount > 0 ? "closed_late" : "closed_on_time") : (openLate > 0 ? "overdue" : "active"),
  };
}

/**
 * loans: as for loanRecord(); today: "YYYY-MM-DD". → the whole record, or { label: "none" } for no loans.
 * onTimeRate is the share of instalments already due, with a known date, that were paid on or before it.
 */
function creditHistory(loans, today) {
  const list = (Array.isArray(loans) ? loans : []).filter(Boolean).map((l) => loanRecord(l, today))
    .sort((a, b) => String(a.releasedOn || a.instalments[0]?.dueDate || "9").localeCompare(String(b.releasedOn || b.instalments[0]?.dueDate || "9")));
  const all = list.flatMap((l) => l.instalments).filter((x) => x.state === "on_time" || x.state === "late")
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  const due = all.length, onTime = all.filter((x) => x.state === "on_time").length, late = due - onTime;
  const lateOnes = all.filter((x) => x.state === "late");
  const maxDaysLate = lateOnes.reduce((m, x) => Math.max(m, x.daysLate), 0);
  let streak = 0; for (let i = all.length - 1; i >= 0 && all[i].state === "on_time"; i--) streak++;
  const penaltyCount = list.reduce((t, l) => t + l.penaltyCount, 0), penaltyAmount = chRound(list.reduce((t, l) => t + l.penaltyAmount, 0));
  const label = !list.length ? "none" : !due ? "new"
    : late === 0 && penaltyCount === 0 ? "clean"
    : (late >= 2 && late / due > CH_REPEATED_SHARE) || maxDaysLate > CH_LONG_LATE_DAYS ? "repeated" : "some_late";
  const released = list.map((l) => l.releasedOn).filter(Boolean).sort();
  return {
    label, loans: list, loanCount: list.length, closedCount: list.filter((l) => l.closed).length, borrowed: list.reduce((t, l) => t + l.loaned, 0),
    firstLoanOn: released[0] || null, lastLoanOn: released[released.length - 1] || null,
    dueCount: due, onTimeCount: onTime, lateCount: late, unknownCount: list.reduce((t, l) => t + l.unknown, 0),
    onTimeRate: due ? chRound(onTime / due, 4) : null,
    avgDaysLate: lateOnes.length ? chRound(lateOnes.reduce((t, x) => t + x.daysLate, 0) / lateOnes.length, 1) : null, maxDaysLate,
    lateLoans: list.filter((l) => l.late > 0).length, overdueNow: list.filter((l) => l.openLate > 0).length,
    penaltyCount, penaltyAmount, onTimeStreak: streak,
  };
}

/** True when the person has repaid an earlier loan in full, with no instalment late and no penalty: Bantay-Bayad's "clean history". */
const hasCleanEarlierLoan = (earlierLoans, today) => {
  const closed = (Array.isArray(earlierLoans) ? earlierLoans : []).filter((l) => l && (l.status === "Closed" || !(Number(l.balance) > 0)));
  return closed.length > 0 && creditHistory(closed, today).label === "clean";
};

const chDigits = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
const chText = (v) => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Do two records describe the same person? a, b: { name, contact, email, birthDate, barangay, borrowerId, borrowerUserId }.
 * → null, or { level, reasons }:
 *   confirmed  the same borrower record or the same online account
 *   strong     alike names AND a second thing agrees (birth date, contact number or email)
 *   possible   alike names in the same barangay and nothing else to go on: shown as a question, never counted
 * A name alone never links two records. Two different birth dates mean two people, whatever the names.
 */
function personMatch(a, b) {
  if (!a || !b) return null;
  if (a.borrowerId != null && a.borrowerId === b.borrowerId) return { level: "confirmed", reasons: ["same borrower record"] };
  if (a.borrowerUserId != null && a.borrowerUserId === b.borrowerUserId) return { level: "confirmed", reasons: ["same online account"] };
  const score = nameScore(a.name, b.name);
  if (score < LIMITS.nameLike) return null;
  if (a.birthDate && b.birthDate && chDay(a.birthDate) !== chDay(b.birthDate)) return null;
  const reasons = [score >= LIMITS.nameSame ? "same name" : "alike names"];
  const sameBirth = !!(a.birthDate && b.birthDate), sameContact = !!chDigits(a.contact) && chDigits(a.contact) === chDigits(b.contact),
        sameEmail = !!chText(a.email) && chText(a.email) === chText(b.email);
  if (sameBirth) reasons.push("same birth date");
  if (sameContact) reasons.push("same contact number");
  if (sameEmail) reasons.push("same email");
  if (sameBirth || sameContact || sameEmail) return { level: "strong", reasons };
  if (score >= LIMITS.nameSame && a.barangay && chText(a.barangay) === chText(b.barangay)) return { level: "possible", reasons: [...reasons, "same barangay"] };
  return null;
}

/** The fields personMatch() compares, read from an application (the birth date lives on the Pagtatasa form). */
const chIdentity = (a) => ({
  name: a.name, contact: a.contact, email: a.email, barangay: a.barangay,
  birthDate: (a.forms && a.forms.assessment && a.forms.assessment.birthDate) || a.birthDate || "",
  borrowerId: a.borrowerId || null, borrowerUserId: a.borrowerUserId == null ? null : a.borrowerUserId,
});

/** The officer's answer for this pair of applications, whichever way round it was recorded. decisions: [{ applicationRef, otherRef, decision }]. */
const chAnswer = (decisions, a, b) => (decisions || []).find((d) => d && ((d.applicationRef === a && d.otherRef === b) || (d.applicationRef === b && d.otherRef === a)));

/**
 * The person's other loans, for the application `app`. apps: every application; loans: every loan (joined to its
 * application by ref); decisions: officer answers [{ applicationRef, otherRef, decision: "same" | "different" }].
 * → { counted: [{ loan, level, reasons }], possible: [{ loan, level, reasons }] }. "different" removes a loan; "same" confirms
 * it; otherwise personMatch decides, and a "possible" match is listed apart and never counted.
 */
function earlierLoansFor(app, apps, loans, decisions) {
  const me = chIdentity(app), counted = [], possible = [];
  for (const loan of loans || []) {
    if (!loan || loan.ref === app.ref) continue;
    const other = (apps || []).find((x) => x.ref === loan.ref);
    if (!other) continue;
    const said = chAnswer(decisions, app.ref, loan.ref);
    if (said && said.decision === "different") continue;
    if (said && said.decision === "same") { counted.push({ loan, level: "confirmed", reasons: ["confirmed by an officer"] }); continue; }
    const m = personMatch(me, chIdentity(other));
    if (m) (m.level === "possible" ? possible : counted).push({ loan, level: m.level, reasons: m.reasons });
  }
  return { counted, possible };
}

/**
 * Which borrower record an application belongs to, for approval. app, others: records with { ref, name, contact, email,
 * barangay, birthDate, borrowerId, borrowerUserId }; others are earlier applications. An application already linked keeps
 * its link; otherwise it joins the one borrower record that the officer confirmed or that personMatch finds ("confirmed" or
 * "strong"), and never one on the name alone. → { borrowerId, reason }, or { borrowerId: null, ambiguous } when nothing, or more
 * than one record, fits (a new record is made).
 */
function chooseBorrower(app, others, decisions) {
  if (app.borrowerId != null) return { borrowerId: app.borrowerId, reason: "already linked" };
  const fits = new Map();
  for (const o of others || []) {
    if (!o || o.ref === app.ref || o.borrowerId == null) continue;
    const said = chAnswer(decisions, app.ref, o.ref);
    if (said && said.decision === "different") continue;
    let why = null;
    if (said && said.decision === "same") why = "confirmed by an officer";
    else { const m = personMatch(chIdentity(app), chIdentity(o)); if (m && (m.level === "confirmed" || m.level === "strong")) why = m.reasons.join(", "); }
    if (why && !fits.has(o.borrowerId)) fits.set(o.borrowerId, why);
  }
  if (fits.size === 1) { const [[borrowerId, reason]] = [...fits]; return { borrowerId, reason }; }
  return { borrowerId: null, ambiguous: fits.size > 1 };
}
// </credit-history>

module.exports = { CREDIT_LABELS, LOAN_OUTCOMES, CH_REPEATED_SHARE, CH_LONG_LATE_DAYS, instalmentRecord, loanRecord, creditHistory, hasCleanEarlierLoan, personMatch, chIdentity, chAnswer, earlierLoansFor, chooseBorrower, chDigits, chText, chDay };
