// R2 slice 2: what the page hands the Kausap engine so it can answer about follow-ups, co-makers, payment history and insights.
// The engine only words what it is given; these functions turn the page's own records into that plain data. The libraries they need
// (caseOf, the delinquency stages, contactObligations, ...) are passed in, so the page and the tests use the same functions on
// different copies of the libraries, and a test can check this mapping against the real ones.

const num = (v) => Number(v) || 0;

/** Works a value out the first time it is asked for, then keeps it: the heavy lists are built only when a question needs them. */
export const once = (f) => { let v, done = false; return () => (done ? v : ((done = true), (v = f()))); };

/** The borrower's most recent application by that name (the one their history is read from), or null. */
export const latestApplication = (apps, name) =>
  (apps || []).filter((a) => a.name === name).sort((x, y) => String(y.submitted || "").localeCompare(String(x.submitted || "")))[0] || null;

/**
 * The overdue loans, one record each, for "how late are they", "who promised to pay today" and "broken promises".
 * loans: the loan accounts the Loans page reads (with their schedule, payments and follow-up actions).
 * caseOf(loan, today) and stages (DELINQUENCY_STAGES) come from the collection-cases block.
 * penaltyOf(loan, today), when given, is the page's penaltyBreakdown: { total, posted, toPost, weeks, rows }; the penalty so far is said only
 * when there is some.
 */
export function kausapCases(loans, today, { caseOf, stages, penaltyOf }) {
  const out = [];
  for (const l of loans || []) {
    const c = caseOf(l, today), d = c.delinquency;
    if (!(d.daysLate > 0)) continue;   // a case's group (broken, promised today, follow-up) is only ever set on a late loan
    const st = (stages || []).find((s) => s.id === d.stage) || {};
    const pen = penaltyOf ? penaltyOf(l, today) : null;
    out.push({
      ref: l.ref, name: l.name, barangay: l.barangay || "", daysLate: d.daysLate, amountPastDue: num(d.amountPastDue),
      stage: d.stage, stageEn: st.en || "", stageFil: st.fil || "", stageFrom: st.from ?? 0, stageTo: st.to ?? null,
      missedCount: num(d.missedCount), firstMissedDue: d.firstMissedDue || null,
      group: c.group || null,
      penalty: pen && num(pen.total) > 0 ? { total: num(pen.total), posted: num(pen.posted), toPost: num(pen.toPost), weeks: num(pen.weeks), instalments: (pen.rows || []).length } : null,
      promise: c.promise ? { amount: num(c.promise.promisedAmount), date: c.promise.promisedDate, status: c.promiseStatus } : null,
    });
  }
  return out;
}

/**
 * The people named on applications, one record each, for "who vouches for X" and "co-makers in arrears".
 * contacts: store.contacts ({ applicationRef, role, name, relationship, phone, barangay, check }). apps: the applications.
 * obligations(contact, applicationRef): { overdueNow } from contactObligations(). effects: CONTACT_EFFECTS.
 */
export function kausapContacts(contacts, { apps, obligations, effects }) {
  const out = [];
  for (const c of contacts || []) {
    const app = (apps || []).find((a) => a.ref === c.applicationRef);
    if (!app) continue;
    const effect = c.check && c.check.effect ? c.check.effect : null;
    out.push({
      ref: app.ref, applicant: app.name, name: c.name, role: c.role, relationship: c.relationship || "",
      effect, effectLabel: effect && effects[effect] ? { en: effects[effect].en, fil: effects[effect].fil } : null,
      overdueNow: c.role === "comaker" ? num(obligations(c, app.ref).overdueNow) : 0,
    });
  }
  return out;
}

/** What the engine reads for one borrower's payment history. history: creditHistory(); found: earlierLoansFor(); labels: CREDIT_LABELS. */
export function kausapHistory(history, found, labels) {
  return {
    history, label: labels[history.label] || labels.none,
    refs: (found.counted || []).map((c) => c.loan.ref), possible: (found.possible || []).length,
  };
}

/** What the engine reads for "what stands out": the insight items worth a person's time (not the steady ones), most important first. */
export function kausapInsights(result, period, levels) {
  const rank = (x) => (levels[x.level] ?? 9);
  const items = (result && result.insights ? result.insights : []).filter((x) => rank(x) <= levels.watch)
    .slice().sort((a, b) => rank(a) - rank(b)).map((x) => ({ level: x.level, title: x.title, text: x.short || x.text || "" }));
  return { period, items };
}

/**
 * This month's insights for the engine: the month so far against the one before it, with the page's own insight rules.
 * rep: the report inputs; periodOf(preset, today), prevPeriod(period), programInsights(rep, period, previous, apps) and levels (INSIGHT_LEVELS) are passed in.
 */
export function kausapMonthInsights(rep, { periodOf, prevPeriod, programInsights, levels }) {
  const per = periodOf("month", rep.today), prev = prevPeriod(per);
  const label = new Date(`${rep.today}T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return kausapInsights(programInsights(rep, per, prev, rep.apps), label, levels);
}
