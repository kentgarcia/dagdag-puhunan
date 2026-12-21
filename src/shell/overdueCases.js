// R3 5.2 / R8: Loans › Overdue cases. A late loan is a case with an owner of the next step, not a row in a payment list. These are the rules the
// tab follows, kept apart from the drawing so a test can run them. They work on plain rows, so they do not depend on how a loan is stored:
//   { id, daysLate, stage, group, amountPastDue }
// where stage is a delinquency stage id ("late", "overdue", "serious", "review") and group is the case's work today ("broken", "follow_up",
// "promised_today" or null), both worked out by the delinquency and collection-case rules the page already has.

/** The work of the day, in the order it is shown: a broken promise first, then a follow-up that is due, then a promise that falls due today. */
export const CASE_WORK = ["broken", "follow_up", "promised_today"];

const rank = (group) => { const i = CASE_WORK.indexOf(group); return i < 0 ? CASE_WORK.length : i; };

/** The cases in the order a collector works them: the day's work first, then the rest; the longest late first within each; the id to keep it steady. */
export function orderCases(rows) {
  return [...(rows || [])].sort((a, b) =>
    (rank(a.group) - rank(b.group)) || ((Number(b.daysLate) || 0) - (Number(a.daysLate) || 0)) || String(a.id).localeCompare(String(b.id)));
}

/**
 * The figures above the list: how many cases, how much is past due, the day's work (work is the three groups added up) and how many are
 * seriously overdue or for review (31 days late and more).
 */
export function caseTotals(rows) {
  const t = { late: 0, pastDue: 0, broken: 0, followUp: 0, promisedToday: 0, work: 0, serious: 0 };
  for (const r of rows || []) {
    t.late += 1;
    t.pastDue += Number(r.amountPastDue) || 0;
    if (r.stage === "serious" || r.stage === "review") t.serious += 1;
    if (r.group === "broken") t.broken += 1;
    else if (r.group === "follow_up") t.followUp += 1;
    else if (r.group === "promised_today") t.promisedToday += 1;
  }
  t.pastDue = Math.round(t.pastDue * 100) / 100;
  t.work = t.broken + t.followUp + t.promisedToday;
  return t;
}

/** Whether a case is at the stage the filter names ("all" is every case). */
export const caseInStage = (row, option) => option === "all" || row.stage === option;

/** Whether a case is in the group of work the filter names ("all" is every case). */
export const caseInGroup = (row, option) => option === "all" || row.group === option;

const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/**
 * What a case is waiting for, in a line, and how urgent that is: { text, tone } with tone "red" (broken promise), "amber" (needs
 * someone today) or "grey" (waiting on a date).
 * c: { group, last: { nextActionDate }|null, promise: { promisedDate }|null }; today: "YYYY-MM-DD"; fmt turns a date into text.
 */
export function caseWaiting(c, today, fmt = (d) => d) {
  const last = c?.last || null, promise = c?.promise || null;
  if (c?.group === "broken") return { text: "Promise broken. Follow up now.", tone: "red" };
  if (c?.group === "promised_today") return { text: "Promised to pay today.", tone: "amber" };
  if (c?.group === "follow_up") {
    if (!last) return { text: "Not contacted yet. Make the first contact.", tone: "amber" };
    const n = dayDiff(last.nextActionDate, today);
    return { text: n <= 0 ? "Follow-up is due today." : `Follow-up was due ${fmt(last.nextActionDate)} (${n} day${n === 1 ? "" : "s"} ago).`, tone: "amber" };
  }
  // up to date for today: waiting on a promise or on the date to come back
  if (promise && c?.promiseStatus === "open" && promise.promisedDate) return { text: `Promised to pay on ${fmt(promise.promisedDate)}.`, tone: "grey" };
  if (last?.nextActionDate) return { text: `Follow up on ${fmt(last.nextActionDate)}.`, tone: "grey" };
  return { text: "No next step recorded.", tone: "grey" };
}
