"use strict";
/**
 * R8 · how late a loan is: the stage, the days late and the amount past due.
 *
 * The code between each pair of markers (delinquency, collection-cases, reminders) is copied verbatim into the
 * front end (src/dagdagpuhunan-system.jsx); backend/tests/delinquency.test.js fails if they differ.
 * Edit both together. The reminders raised at sign-in (R8, section 10.3.3) use it on the server.
 */
// <delinquency>
// R8 (21 Dec): how late a loan is, in one place. The stage is derived from the days late; nothing
// is stored, so it can never disagree with the calendar. The same block sits in
// backend/src/lib/delinquency.js; tests keep the two copies identical.
//
// Stage boundaries and next steps are the spec's defaults (docs/IMPROVEMENT_SPEC.md, 10.3.1) and are
// for the City to confirm (D-J). Day 30 and day 90 are also the edges of the aging buckets used by
// the reports (1-30, 31-60, 61-90, 90+).
const DELINQUENCY_STAGES = Object.freeze([
  Object.freeze({ id: "late",    from: 1,  to: 7,        tone: "amber", en: "Late",              fil: "Huli",
    next: "Officer notified. Message the borrower and ask for a date they will pay." }),
  Object.freeze({ id: "overdue", from: 8,  to: 30,       tone: "amber", en: "Overdue",           fil: "Lampas na sa petsa",
    next: "Call or visit within 3 days, log the result, and ask for a promise to pay." }),
  Object.freeze({ id: "serious", from: 31, to: 90,       tone: "red",   en: "Seriously overdue", fil: "Matagal nang lampas",
    next: "Field visit with the barangay contact, formal notice, and a review for restructuring." }),
  Object.freeze({ id: "review",  from: 91, to: Infinity, tone: "red",   en: "For review",        fil: "Para sa pagsusuri",
    next: "The LGU Admin reviews the case: restructure, refer or hold, as City policy allows." }),
]);
const DUE_SOON_DAYS = 3;
const DUE_SOON_STAGE = Object.freeze({ id: "due_soon", from: -DUE_SOON_DAYS, to: 0, tone: "blue", en: "Due soon", fil: "Malapit nang bayaran",
  next: "Send a friendly reminder before the due date." });

const dlDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const dlRound2 = (n) => Math.round(n * 100) / 100;

/** The stage for a number of days late (1 and up), or null. */
const stageForDaysLate = (days) => DELINQUENCY_STAGES.find((s) => days >= s.from && days <= s.to) || null;
/** A stage by its id ("late", "overdue", "serious", "review", "due_soon"). */
const delinquencyStage = (id) => (id === "due_soon" ? DUE_SOON_STAGE : DELINQUENCY_STAGES.find((s) => s.id === id) || null);

/**
 * loan: { balance, schedule: [{ dueDate, amount, paidAmount, status }], dueDate, due }; today: "YYYY-MM-DD".
 * → { stage, daysLate, daysToDue, amountPastDue, missedCount, firstMissedDue, nextDue }
 *   stage: a stage id, or null for a loan that is up to date. amountPastDue: the unpaid part of every
 *   instalment due before today (penalties are separate). A loan with no schedule uses its next due date
 *   and instalment, as firstMissedDue() always has.
 */
function delinquencyOf(loan, today) {
  const none = { stage: null, daysLate: 0, daysToDue: null, amountPastDue: 0, missedCount: 0, firstMissedDue: null, nextDue: null };
  if (!loan || !(Number(loan.balance) > 0) || !today) return none;
  let rows = (Array.isArray(loan.schedule) ? loan.schedule : []).filter((x) => x && x.status !== "Paid" && x.dueDate)
    .map((x) => ({ dueDate: x.dueDate, unpaid: Math.max(0, (Number(x.amount) || 0) - (Number(x.paidAmount) || 0)) }));
  if (!(Array.isArray(loan.schedule) && loan.schedule.length) && loan.dueDate) {
    rows = [{ dueDate: loan.dueDate, unpaid: Math.min(Number(loan.due) || 0, Number(loan.balance) || 0) }];
  }
  rows.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  const missed = rows.filter((x) => x.dueDate < today);
  const next = rows.find((x) => x.dueDate >= today) || null;
  const daysLate = missed.length ? dlDays(missed[0].dueDate, today) : 0;
  const daysToDue = next ? dlDays(today, next.dueDate) : null;
  const stage = daysLate > 0 ? stageForDaysLate(daysLate).id : (daysToDue != null && daysToDue <= DUE_SOON_DAYS ? DUE_SOON_STAGE.id : null);
  return { stage, daysLate, daysToDue, amountPastDue: dlRound2(missed.reduce((t, x) => t + x.unpaid, 0)), missedCount: missed.length,
           firstMissedDue: missed.length ? missed[0].dueDate : null, nextDue: next ? next.dueDate : null };
}
// </delinquency>

// <collection-cases>
// R8 (21 Dec): the follow-up log. A contact (call, visit, message, note) or a promise to pay is an entry
// of its own, with who and when; entries are never edited, a correction is a new entry. Whether a promise
// was kept is worked out from the payments, not typed. The same block sits in
// backend/src/lib/delinquency.js (after the delinquency block); tests keep the two copies identical.
const ACTION_TYPES = Object.freeze({
  call:    Object.freeze({ en: "Call",           fil: "Tawag" }),
  visit:   Object.freeze({ en: "Visit",          fil: "Dalaw" }),
  message: Object.freeze({ en: "Message",        fil: "Mensahe" }),
  promise: Object.freeze({ en: "Promise to pay", fil: "Pangako na magbabayad" }),
  note:    Object.freeze({ en: "Note",           fil: "Tala" }),
});
const ACTION_OUTCOMES = Object.freeze({
  reached:      Object.freeze({ en: "Reached the borrower", fil: "Nakausap ang nanghiram" }),
  no_answer:    Object.freeze({ en: "No answer",            fil: "Walang sumagot" }),
  wrong_number: Object.freeze({ en: "Wrong number",         fil: "Maling numero" }),
  refused:      Object.freeze({ en: "Refused or disputes it", fil: "Tumanggi o hindi sang-ayon" }),
  other:        Object.freeze({ en: "Other",                fil: "Iba pa" }),
});
const CASE_GROUPS = Object.freeze({
  broken:         Object.freeze({ en: "Broken promises",       fil: "Nasirang pangako" }),
  promised_today: Object.freeze({ en: "Promised to pay today", fil: "Nangakong magbabayad ngayon" }),
  follow_up:      Object.freeze({ en: "Follow-up due",         fil: "Kailangang sundan" }),
});
const NEXT_CONTACT_DAYS = 3;        // when the officer sets no date, the case comes back after this many days
const MAX_PROMISE_AHEAD_DAYS = 90, MAX_NEXT_ACTION_AHEAD_DAYS = 180, MAX_PROMISE_PESOS = 100000;

const caAddDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const caIsDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && caAddDays(v, 0) === v;

/**
 * Checks one entry before it is saved: the same rules in the browser and on the server.
 * raw: { type, outcome, note, promisedDate, promisedAmount, nextActionDate }; today: "YYYY-MM-DD".
 * → { ok: true, value } with the date to come back filled in, or { ok: false, error }.
 */
function checkCollectionAction(raw, today) {
  const r = raw || {};
  const type = String(r.type || "");
  if (!ACTION_TYPES[type]) return { ok: false, error: "Choose what was done: call, visit, message, promise to pay or note." };
  const note = String(r.note == null ? "" : r.note).trim();
  if (note.length > 500) return { ok: false, error: "Keep the note to 500 characters." };
  let outcome = null, promisedDate = null, promisedAmount = null;
  if (type === "call" || type === "visit" || type === "message") {
    outcome = String(r.outcome || "");
    if (!ACTION_OUTCOMES[outcome]) return { ok: false, error: "Choose what happened." };
    if ((outcome === "refused" || outcome === "other") && note.length < 3) return { ok: false, error: "Add a short note about what was said." };
  } else if (type === "note") {
    if (note.length < 3) return { ok: false, error: "Write the note (at least 3 characters)." };
  } else {
    promisedDate = String(r.promisedDate || "");
    if (!caIsDate(promisedDate)) return { ok: false, error: "Enter the date the borrower promised to pay." };
    if (promisedDate < today) return { ok: false, error: "The promised date cannot be in the past." };
    if (promisedDate > caAddDays(today, MAX_PROMISE_AHEAD_DAYS)) return { ok: false, error: `A promise more than ${MAX_PROMISE_AHEAD_DAYS} days away is not a promise to follow up. Choose a nearer date.` };
    promisedAmount = Math.round(Number(r.promisedAmount) * 100) / 100;
    if (!(promisedAmount > 0) || promisedAmount > MAX_PROMISE_PESOS) return { ok: false, error: "Enter the amount the borrower promised to pay." };
  }
  let nextActionDate = r.nextActionDate ? String(r.nextActionDate) : "";
  if (nextActionDate) {
    if (!caIsDate(nextActionDate)) return { ok: false, error: "Enter the follow-up date as a date." };
    if (nextActionDate < today) return { ok: false, error: "The follow-up date cannot be in the past." };
    if (nextActionDate > caAddDays(today, MAX_NEXT_ACTION_AHEAD_DAYS)) return { ok: false, error: "Choose a nearer follow-up date." };
  } else {
    // Every entry says when the case comes back, so a loan never drops off the list after one call.
    nextActionDate = type === "promise" ? caAddDays(promisedDate, 1) : caAddDays(today, NEXT_CONTACT_DAYS);
  }
  return { ok: true, value: { type, outcome, note: note || null, promisedDate, promisedAmount, nextActionDate } };
}

/**
 * The checks waive_penalty() (migration 029) makes, so the screen, the API and the database refuse in the same words.
 * raw: { amount, reason }; loan: { penaltyTotal (posted), penaltyWaived, balance, status }.
 * Only the LGU Admin may waive (the owner's default for D-I, until the City confirms it); who is asking is the caller's check.
 */
function checkPenaltyWaiver(raw, loan) {
  const r = raw || {}, l = loan || {};
  const money = (n) => "\u20B1" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amount = Math.round(Number(r.amount) * 100) / 100;
  const reason = String(r.reason == null ? "" : r.reason).trim();
  const charged = Math.round(((Number(l.penaltyTotal) || 0) - (Number(l.penaltyWaived) || 0)) * 100) / 100;
  if (!(amount > 0) || amount > 100000) return { ok: false, error: "Enter the amount to waive, between \u20B10.01 and \u20B1100,000." };
  if (reason.length < 5) return { ok: false, error: "Say why the penalty is waived (at least 5 characters)." };
  if (reason.length > 300) return { ok: false, error: "Keep the reason to 300 characters." };
  if (l.status === "Closed" || !(Number(l.balance) > 0)) return { ok: false, error: "This loan is paid in full. There is no penalty to waive." };
  if (charged <= 0) return { ok: false, error: "No penalty is charged on this loan, or all of it is already waived." };
  if (amount > charged) return { ok: false, error: `Only ${money(charged)} of penalty is still charged on this loan; that is the most that can be waived.` };
  if (amount > Number(l.balance)) return { ok: false, error: `The loan balance is ${money(l.balance)} now; a waiver cannot be more than that.` };
  return { ok: true, value: { amount, reason } };
}

// R8-A6 (migration 030): "I need help paying". The kinds of help a borrower can ask for, and the answers the office can give.
// An answer is a message to the borrower, not a new schedule: nothing here changes a due date or stops the penalty.
const HARDSHIP_HELP = Object.freeze({
  more_time:        Object.freeze({ en: "More time to pay",       fil: "Dagdag na panahon sa pagbabayad" }),
  smaller_payments: Object.freeze({ en: "Smaller payments",       fil: "Mas maliliit na hulog" }),
  cannot_pay_now:   Object.freeze({ en: "I cannot pay right now", fil: "Hindi pa ako makakabayad ngayon" }),
  other:            Object.freeze({ en: "Something else",         fil: "Iba pa" }),
});
const HARDSHIP_ANSWERS = Object.freeze({
  will_contact: Object.freeze({ en: "We will contact you",                                   fil: "Kokontakin ka namin",                                     short: "We will contact" }),
  agreed:       Object.freeze({ en: "Agreed: the office will arrange new payments with you", fil: "Pumayag: aayusin ng opisina ang bagong hulog kasama ka", short: "Agreed" }),
  declined:     Object.freeze({ en: "Not approved",                                          fil: "Hindi naaprubahan",                                       short: "Not approved" }),
});
/** The checks request_hardship() makes, in the same words. raw: { help, message }. */
function checkHardshipRequest(raw) {
  const r = raw || {};
  const help = String(r.help || "");
  if (!HARDSHIP_HELP[help]) return { ok: false, error: "Choose the kind of help you need." };
  const message = String(r.message == null ? "" : r.message).trim();
  if (message.length > 500) return { ok: false, error: "Keep the message to 500 characters." };
  if (help === "other" && message.length < 3) return { ok: false, error: "Tell the office what kind of help you need (at least 3 characters)." };
  return { ok: true, value: { help, message: message || null } };
}
/** The checks answer_hardship() makes, in the same words. raw: { response, note }. */
function checkHardshipAnswer(raw) {
  const r = raw || {};
  const response = String(r.response || "");
  if (!HARDSHIP_ANSWERS[response]) return { ok: false, error: "Choose the answer: we will contact you, agreed, or not approved." };
  const note = String(r.note == null ? "" : r.note).trim();
  if (note.length < 5) return { ok: false, error: "Write the reason or the next step the borrower will read (at least 5 characters)." };
  if (note.length > 500) return { ok: false, error: "Keep the answer to 500 characters." };
  return { ok: true, value: { response, note } };
}

/**
 * "kept" once the payments made since the promise was logged add up to the amount promised;
 * otherwise "open" up to and including the promised date, "broken" after it.
 * promise: { date, promisedDate, promisedAmount }; payments: [{ date, amount }].
 */
function promiseStatusOf(promise, payments, today) {
  const since = String(promise.date || "");
  const paid = (Array.isArray(payments) ? payments : []).filter((p) => p && String(p.date) >= since).reduce((t, p) => t + (Number(p.amount) || 0), 0);
  if (paid + 0.005 >= Number(promise.promisedAmount)) return "kept";
  return promise.promisedDate < today ? "broken" : "open";
}

/**
 * One loan as a case: its lateness, the last entry, the latest promise and whether it needs work today.
 * loan: the delinquencyOf() fields plus actions [{ id, type, date, at, nextActionDate, promisedDate, promisedAmount }]
 * and paymentHistory [{ date, amount }].
 * group: "broken" (a promise passed with no payment and nobody has been in touch since), "promised_today",
 * "follow_up" (never contacted, or the date to come back has arrived), or null (up to date, or waiting on a promise).
 */
function caseOf(loan, today) {
  const delinquency = delinquencyOf(loan, today);
  const actions = (Array.isArray(loan && loan.actions) ? loan.actions : []).slice()
    .sort((a, b) => String(b.at || b.date || "").localeCompare(String(a.at || a.date || "")) || (Number(b.id) || 0) - (Number(a.id) || 0));
  const last = actions[0] || null;
  const promise = actions.find((a) => a.type === "promise") || null;
  const promiseStatus = promise ? promiseStatusOf(promise, loan.paymentHistory, today) : null;
  let group = null;
  if (delinquency.daysLate > 0) {
    const handled = promise && actions.some((a) => a !== promise && String(a.date) > promise.promisedDate);   // someone got in touch after it broke
    if (promiseStatus === "broken" && !handled) group = "broken";
    else if (promiseStatus === "open") group = promise.promisedDate === today ? "promised_today" : null;
    else if (!last || (last.nextActionDate && last.nextActionDate <= today)) group = "follow_up";
  }
  return { delinquency, actions, last, promise, promiseStatus, group };
}

/** A reminder an officer can send from their own phone. amount and date arrive already formatted. */
function collectionMessage(lang, { name, amount, date }) {
  return lang === "fil"
    ? `Magandang araw po, ${name}. Paalala mula sa Dagdag Puhunan (Lungsod ng San Pedro): ang bayad ninyong ${amount} ay dapat noong ${date}. Mangyaring magbayad sa opisina ng kooperatiba o sa inyong collector. Kung kailangan ninyo kaming makausap, mag-reply o tumawag po. Salamat po.`
    : `Hello ${name}. This is a reminder from Dagdag Puhunan (City of San Pedro): your payment of ${amount} was due on ${date}. Please pay at the cooperative office or to your collector. If you need to talk to us, please reply or call. Thank you.`;
}
// </collection-cases>

// <reminders>
// R8 (21 Dec): what a loan has to say today, for the reminders raised when staff sign in. A loan says one
// thing at a time: how late it is (its stage), or that a payment is coming. Each event has a kind and a key
// that name it for good, so it is raised once however many people sign in and however many days pass between
// sign-ins. The same block sits in backend/src/lib/delinquency.js; tests keep the two copies identical.
//   due_soon  a payment falls due in 1 to 3 days        key: the due date
//   due_today a payment falls due today                 key: the due date
//   stage     a late loan has reached a stage           key: the stage and the first missed due date
// A stage reached more than STAGE_NOTICE_DAYS ago is recorded without a notice: the first sign-in after this
// ships, or after a long break, must not announce every loan that has been late for months.
const STAGE_NOTICE_DAYS = 14;
const REMINDER_DIGEST = Object.freeze({
  title: "Payment reminders",
  order: Object.freeze(["due_today", "due_soon", "stage_serious", "stage_new"]),
  lines: Object.freeze({
    due_today:     Object.freeze(["1 instalment is due today", "{n} instalments are due today"]),
    due_soon:      Object.freeze(["1 payment falls due in the next 3 days", "{n} payments fall due in the next 3 days"]),
    stage_serious: Object.freeze(["1 loan is now seriously overdue or for review", "{n} loans are now seriously overdue or for review"]),
    stage_new:     Object.freeze(["1 loan has just become late or overdue", "{n} loans have just become late or overdue"]),
  }),
});
const rmDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : String(iso || ""); };
const rmPeso = (n) => "\u20B1" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** loan: as for delinquencyOf(). → [{ kind, key, bucket, announce, dueDate?, daysToDue?, stage?, daysLate? }] (none, or one). */
function reminderEventsOf(loan, today) {
  const d = delinquencyOf(loan, today);
  if (d.daysLate > 0) {
    const stage = delinquencyStage(d.stage);
    const reachedOn = caAddDays(d.firstMissedDue, stage.from);
    return [{ kind: "stage", key: `${stage.id}:${d.firstMissedDue}`, stage: stage.id, daysLate: d.daysLate,
             bucket: stage.id === "serious" || stage.id === "review" ? "stage_serious" : "stage_new",
             announce: (Date.parse(today) - Date.parse(reachedOn)) / 86400000 <= STAGE_NOTICE_DAYS }];
  }
  if (d.stage === "due_soon" && d.nextDue) {
    const kind = d.daysToDue === 0 ? "due_today" : "due_soon";
    return [{ kind, key: d.nextDue, bucket: kind, announce: true, dueDate: d.nextDue, daysToDue: d.daysToDue }];
  }
  return [];
}

/** The borrower's own notice for a due_soon or due_today event; null for events only staff hear about. */
function reminderNotice(event, { ref, amount }) {
  if (event.kind === "due_today") return { title: "Payment due today", message: `${ref} \u2014 your payment of ${rmPeso(amount)} is due today.` };
  if (event.kind === "due_soon") return { title: "Payment due soon", message: `${ref} \u2014 your payment of ${rmPeso(amount)} is due on ${rmDate(event.dueDate)}, in ${event.daysToDue} day${event.daysToDue === 1 ? "" : "s"}.` };
  return null;
}

/** The staff summary for the events raised in one run: { bucket: count } → text, or null when there is nothing to say. */
function reminderDigestText(counts) {
  const parts = REMINDER_DIGEST.order.filter((b) => counts && counts[b] > 0)
    .map((b) => REMINDER_DIGEST.lines[b][counts[b] === 1 ? 0 : 1].replace("{n}", counts[b]));
  return parts.length ? parts.join("; ") + "." : null;
}
// </reminders>

module.exports = { DELINQUENCY_STAGES, DUE_SOON_STAGE, DUE_SOON_DAYS, stageForDaysLate, delinquencyStage, delinquencyOf,
  ACTION_TYPES, ACTION_OUTCOMES, CASE_GROUPS, NEXT_CONTACT_DAYS, checkCollectionAction, checkPenaltyWaiver, HARDSHIP_HELP, HARDSHIP_ANSWERS, checkHardshipRequest, checkHardshipAnswer, promiseStatusOf, caseOf, collectionMessage,
  STAGE_NOTICE_DAYS, REMINDER_DIGEST, reminderEventsOf, reminderNotice, reminderDigestText };
