"use strict";
/**
 * R4: the insight engine. What changed, how big, which segments sit behind it, how sure we are, what to do.
 *
 * Pure: it reads loans (with their schedule and payments) and applications, and returns the checks, the numbers behind
 * them and a three-sentence summary. It decides nothing: no approval, rejection, price or penalty depends on it.
 *
 * Wording rules (tests enforce them): never causal ("because", "due to"); every percentage carries the count behind it;
 * a segment with fewer than INSIGHT_RULES.minSegment loans is never named as a driver; the score calibration appears
 * only above INSIGHT_RULES.minOutcomes loans with a known outcome.
 *
 * The same block sits in src/dagdagpuhunan-system.jsx; tests/insights.test.js fails if the two copies differ. It uses
 * REPORTING (reporting.js) for daysPastDue, snapshot, flows, monthly and groups, which the front end already holds.
 */
const REPORTING = require("./reporting");

// <program-insights>
// R4 (21 Dec 2026). The limits are defaults for the owner to confirm; each one is a named number here and nowhere else.
const INSIGHT_RULES = Object.freeze({
  collectionRateLow: 80,   // % collected of what fell due, below which collections are "behind"
  agingDays: 90,           // days past due that count as long overdue
  repaymentMove: 1,        // points of repayment rate that count as a move
  demandMove: 0.25,        // share by which applications must change to be reported
  recentDays: 60,          // the "recent changes" list
  minSegment: 10,          // loans a segment needs before it is named as a driver or compared
  minOutcomes: 30,         // loans with a known outcome before a score calibration is shown
  noiseLoans: 2,           // a move of this many loans or fewer, in a book smaller than noiseBook, is not called a trend
  noiseBook: 100,
  driverShare: 30,         // % of a change a segment must account for to be named
  concentrationShare: 40,  // % of outstanding principal in one barangay or business type
  rollWatch: 15,           // % of current loans that slipped, with at least minSegment loans behind it
  cureLow: 30,             // % of overdue loans that are current again within cureDays
  cureDays: 30,
  cohortGap: 10,           // points more late first instalments in the newest cohort than in the older ones
  lateOutcomeDays: 30,     // an instalment this late counts as a bad outcome for calibration
});
const INSIGHT_LEVELS = Object.freeze({ attention: 0, waiting: 1, watch: 2, info: 3, steady: 4 });
const AGING_BUCKETS = Object.freeze([["1–30", 1, 30], ["31–60", 31, 60], ["61–90", 61, 90], ["90+", 91, Infinity]]);

const insIso = (d) => String(d || "").slice(0, 10);
const insAdd = (d, k) => new Date(Date.parse(insIso(d)) + k * 86400000).toISOString().slice(0, 10);
const insDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const insR1 = (n) => Math.round(n * 10) / 10;
const insPct = (v) => (v == null ? "—" : `${insR1(v)}%`);
const insPeso = (n) => (n < 0 ? "−" : "") + "₱" + Math.round(Math.abs(n)).toLocaleString("en-US");
const insN = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const insLong = (d) => { try { return new Date(d + "T00:00:00").toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" }); } catch { return d; } };
const insMean = (a) => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);
const insMedian = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const insPaid = (l, D) => (l.payments || []).reduce((t, p) => t + (insIso(p.date) <= D ? Number(p.amount) || 0 : 0), 0);
const insReleased = (l, D) => !!l.releasedOn && insIso(l.releasedOn) <= D;
const insOwing = (l, D) => insReleased(l, D) && (Number(l.loaned) || 0) - insPaid(l, D) > 0.005;

/** How sure: the count behind a figure against the minimum. */
function insSure(n, min = INSIGHT_RULES.minSegment) {
  return n >= min ? { level: "enough", n, min, text: `Enough data: ${insN(n, "loan", "loans")} behind it.` }
    : { level: "small", n, min, text: `Small numbers: only ${insN(n, "loan", "loans")} behind it, so read it as a hint, not a trend.` };
}

/** A count that is a fact about the records, not an estimate from a sample. */
const insExact = (n, noun = "loan") => ({ level: "exact", n, min: 0, text: `Exact count from the records: ${insN(n, noun, noun + "s")}.` });

/** Instalments as they stood on D: [{ dueDate, amount, paidOn, daysLate, state: on_time | late | pending, open }]. Payments go to the earliest instalment first. */
function insInstalments(l, D) {
  const rows = (l.schedule || []).map((s) => ({ dueDate: insIso(s.dueDate), amount: Number(s.amount) || 0 })).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const pays = (l.payments || []).map((p) => ({ date: insIso(p.date), amount: Number(p.amount) || 0 })).filter((p) => p.date && p.date <= D).sort((a, b) => a.date.localeCompare(b.date));
  let i = 0, paid = 0, due = 0, last = null;
  return rows.map((r) => {
    due += r.amount;
    while (paid + 0.005 < due && i < pays.length) { paid += pays[i].amount; last = pays[i].date; i++; }
    if (paid + 0.005 >= due) {
      const d = Math.max(0, insDiff(r.dueDate, last || r.dueDate));
      return { ...r, paidOn: last, daysLate: d, state: d > 0 ? "late" : "on_time", open: false };
    }
    if (r.dueDate < D) return { ...r, paidOn: null, daysLate: insDiff(r.dueDate, D), state: "late", open: true };
    return { ...r, paidOn: null, daysLate: 0, state: "pending", open: false };
  });
}

/**
 * Of the loans current on `from` (released, something still owed, nothing late), how many are late on `to`; of those 1 to 30
 * days late on `from`, how many reached 31 or more, caught up, or stayed in the same band.
 */
function insRoll(loans, from, to) {
  const cur = { n: 0, slipped: 0, within30: 0, beyond30: 0, refs: [] }, late = { n: 0, worse: 0, cured: 0, same: 0, refs: [] };
  for (const l of loans) {
    if (!insOwing(l, from)) continue;
    const d0 = REPORTING.daysPastDue(l, from), d1 = REPORTING.daysPastDue(l, to);
    if (d0 === 0) {
      cur.n++;
      if (d1 > 0) { cur.slipped++; cur.refs.push(l.ref); if (d1 <= 30) cur.within30++; else cur.beyond30++; }
    } else if (d0 <= 30) {
      late.n++;
      if (d1 === 0) late.cured++; else if (d1 > 30) { late.worse++; late.refs.push(l.ref); } else late.same++;
    }
  }
  return { from, to, current: { ...cur, rate: cur.n ? insR1(cur.slipped / cur.n * 100) : null }, late: { ...late, worseRate: late.n ? insR1(late.worse / late.n * 100) : null } };
}

/** Of the loans overdue `days` before `to`, how many are current on `to`, and how long the median one took. */
function insCure(loans, to, days) {
  const start = insAdd(to, -days), rows = [];
  for (const l of loans) {
    if (!insReleased(l, start) || REPORTING.daysPastDue(l, start) === 0) continue;
    const cured = REPORTING.daysPastDue(l, to) === 0;
    let took = null;
    if (cured) {
      const dates = (l.payments || []).map((p) => insIso(p.date)).filter((d) => d > start && d <= to).sort();
      const hit = dates.find((d) => REPORTING.daysPastDue(l, d) === 0);
      took = hit ? insDiff(start, hit) : null;
    }
    rows.push({ ref: l.ref, cured, took });
  }
  const n = rows.length, cured = rows.filter((r) => r.cured).length;
  return { start, to, days, n, cured, rate: n ? insR1(cured / n * 100) : null, medianDays: insMedian(rows.filter((r) => r.took != null).map((r) => r.took)), refs: rows.filter((r) => !r.cured).map((r) => r.ref) };
}

/**
 * Release cohorts, newest first, each with enough loans to compare: months are added from the newest backwards until a cohort
 * holds minSegment loans; a short remainder joins the oldest cohort. The measure is the share of each loan's first three
 * instalments that were paid late or not at all, so cohorts are compared at the same age, not at the same date.
 */
function insCohorts(loans, D, min = INSIGHT_RULES.minSegment) {
  const by = new Map();
  for (const l of loans) {
    if (!insReleased(l, D)) continue;
    const first = insInstalments(l, D).filter((x) => x.state !== "pending").slice(0, 3);
    if (!first.length) continue;
    const m = insIso(l.releasedOn).slice(0, 7);
    if (!by.has(m)) by.set(m, []);
    by.get(m).push({ ref: l.ref, n: first.length, late: first.filter((x) => x.state === "late").length });
  }
  const cohorts = []; let open = null;
  for (const m of [...by.keys()].sort().reverse()) {
    open = open || { to: m, from: m, rows: [] };
    open.from = m; open.rows.push(...by.get(m));
    if (open.rows.length >= min) { cohorts.push(open); open = null; }
  }
  if (open) { if (cohorts.length) { const last = cohorts[cohorts.length - 1]; last.rows.push(...open.rows); last.from = open.from; } else cohorts.push(open); }
  const out = cohorts.map((c) => {
    const n = c.rows.reduce((t, r) => t + r.n, 0), late = c.rows.reduce((t, r) => t + r.late, 0);
    return { from: c.from, to: c.to, label: c.from === c.to ? REPORTING.monthLabel(c.from) : `${REPORTING.monthLabel(c.from)} to ${REPORTING.monthLabel(c.to)}`,
             loans: c.rows.length, instalments: n, late, lateShare: n ? insR1(late / n * 100) : null, refs: c.rows.map((r) => r.ref) };
  });
  const older = out.slice(1), on = older.reduce((t, c) => t + c.instalments, 0), ol = older.reduce((t, c) => t + c.late, 0);
  const olderShare = on ? insR1(ol / on * 100) : null;
  const enough = out.length >= 2 && out.every((c) => c.loans >= min);
  return { cohorts: out, enough, newest: out[0] || null, older: { loans: older.reduce((t, c) => t + c.loans, 0), instalments: on, late: ol, lateShare: olderShare },
           gap: enough && out[0].lateShare != null && olderShare != null ? insR1(out[0].lateShare - olderShare) : null };
}

/** Instalments that fell due in [from, to] and were settled or are late on `to`: how many were paid on or before the due date. */
function insBehaviour(loans, from, to) {
  let n = 0, onTime = 0, late = 0, days = 0, lateLoans = new Set(), loansIn = new Set();
  for (const l of loans) {
    if (!insReleased(l, to)) continue;
    for (const x of insInstalments(l, to)) {
      if (x.state === "pending" || x.dueDate < from || x.dueDate > to) continue;
      n++; loansIn.add(l.ref);
      if (x.state === "on_time") onTime++; else { late++; days += x.daysLate; lateLoans.add(l.ref); }
    }
  }
  return { from, to, n, onTime, late, loans: loansIn.size, rate: n ? insR1(onTime / n * 100) : null, avgDaysLate: late ? insR1(days / late) : null, lateRefs: [...lateLoans] };
}

/** The largest barangay or business type by outstanding principal on D. */
function insConcentration(loans, apps, D) {
  const out = [];
  for (const by of ["barangay", "category"]) {
    const g = REPORTING.groups(loans, apps, by, D).filter((x) => x.outstanding > 0.005).sort((a, b) => b.outstanding - a.outstanding);
    const total = g.reduce((t, x) => t + x.outstanding, 0);
    if (g.length && total > 0) out.push({ by, key: g[0].key, share: insR1(g[0].outstanding / total * 100), amount: g[0].outstanding, total, loans: g[0].loans, refs: g[0].refs, segments: g.length });
  }
  return out;
}

/**
 * Does the CI band say anything about what happened later? Loans with a band and at least one instalment due are the
 * outcomes; a bad one is any instalment paid or still unpaid lateOutcomeDays or more after its due date. Below minOutcomes
 * nothing is shown but how many more are needed. Observational: the band was set before the loan was released.
 */
function insCalibration(loans, D, opts = {}) {
  const min = opts.minOutcomes || INSIGHT_RULES.minOutcomes, bad = opts.lateDays || INSIGHT_RULES.lateOutcomeDays, seg = opts.minSegment || INSIGHT_RULES.minSegment;
  const rows = [];
  for (const l of loans) {
    if (!l.ci || !insReleased(l, D)) continue;
    const ins = insInstalments(l, D).filter((x) => x.state !== "pending");
    if (!ins.length) continue;
    rows.push({ band: l.ci, bad: ins.some((x) => x.daysLate >= bad), ref: l.ref });
  }
  if (rows.length < min) return { enough: false, have: rows.length, need: min - rows.length, min, lateDays: bad };
  const bands = new Map();
  for (const r of rows) { const b = bands.get(r.band) || bands.set(r.band, { band: r.band, loans: 0, bad: 0 }).get(r.band); b.loans++; if (r.bad) b.bad++; }
  return { enough: true, have: rows.length, min, lateDays: bad,
           bands: [...bands.values()].map((b) => ({ ...b, share: insR1(b.bad / b.loans * 100), small: b.loans < seg })).sort((a, b) => b.loans - a.loans || a.band.localeCompare(b.band)) };
}

/**
 * Which segments sit behind a change. rows: [{ loan, v }] where v is the loan's part of the change (all of one sign for
 * a clear picture). dims: [["barangay", l => l.barangay], ...]. size: loans in the segment. A segment is named only with
 * minSegment loans and at least driverShare % of the change; the rest are counted together and never named.
 */
function insDrivers(rows, dims, total, min = INSIGHT_RULES.minSegment) {
  const named = [];
  let tooFew = 0;
  // one or two loans moving it: whichever segment holds them would get "100%", which is not a pattern
  const movers = rows.filter((r) => r.v !== 0).length;
  if (total !== 0 && movers <= INSIGHT_RULES.noiseLoans)
    return { drivers: [], tooFew: 0, note: `Only ${insN(movers, "loan", "loans")} made up this change, too few to say where it sits.` };
  for (const [dim, keyOf] of dims) {
    const seg = new Map();
    for (const r of rows) { const k = keyOf(r.loan) || "Not recorded"; const s = seg.get(k) || seg.set(k, { key: k, size: 0, part: 0 }).get(k); s.size++; s.part += r.v; }
    const all = [...seg.values()];
    if (all.length < 2) continue;   // one value for everyone (all "Food", one officer) says nothing about where
    const eligible = all.filter((s) => s.size >= min);
    tooFew += all.filter((s) => s.size < min && s.part !== 0).length;
    const top = eligible.filter((s) => (total > 0 ? s.part > 0 : s.part < 0)).sort((a, b) => Math.abs(b.part) - Math.abs(a.part))[0];
    if (top && total !== 0) {
      const share = insR1(Math.abs(top.part) / Math.abs(total) * 100);
      if (share >= INSIGHT_RULES.driverShare) named.push({ dim, key: top.key, part: insR1(top.part), whole: insR1(total), share, loans: top.size, of: rows.length });
    }
  }
  named.sort((a, b) => b.share - a.share);
  const ranked = named.slice(0, 3);
  return { drivers: ranked, tooFew,
           note: ranked.length ? "" : total === 0 ? "Nothing moved, so there is nothing to explain."
             : `No barangay, business type, officer or release quarter with ${min} or more loans accounts for ${INSIGHT_RULES.driverShare}% or more of this, so none is named.` };
}
const insDriverText = (d) => `${d.key} (${{ barangay: "barangay", category: "business type", officer: "officer", quarter: "release quarter" }[d.dim] || d.dim}): ${d.share}% of the change, ${d.loans}${d.of ? ` of ${d.of}` : ""} ${d.loans === 1 && !d.of ? "loan" : "loans"} there`;
const insQuarter = (iso) => { const s = insIso(iso); return s ? `${s.slice(0, 4)} Q${Math.floor((Number(s.slice(5, 7)) - 1) / 3) + 1}` : ""; };
const INSIGHT_DIMS = [["barangay", (l) => l.barangay], ["category", (l) => l.category], ["officer", (l) => l.officer], ["quarter", (l) => insQuarter(l.releasedOn)]];

/**
 * The checks and the figures behind the Insights page. rep: { loans, apps, today }; per, prev: { from, to }; allApps: every
 * application (the funnel is not limited to the loans in view). → { insights, summary, ... } (see the end).
 */
function programInsights(rep, per, prev, allApps = rep.apps) {
  const R = REPORTING, peso = insPeso, pct = insPct, long = insLong;
  const cur = R.flows(rep.loans, rep.apps, per.from, per.to), was = R.flows(rep.loans, rep.apps, prev.from, prev.to);
  const sn = R.snapshot(rep.loans, per.to), sp = R.snapshot(rep.loans, prev.to);
  const months = R.monthly(rep.loans, rep.apps, per.to, 6), fullMonths = months.filter((m) => !m.partial);
  const avg6 = (f) => (fullMonths.length >= 3 ? insMean(fullMonths.map(f).filter((v) => v != null)) : null);
  const six = (v, kind) => (v == null ? "" : ` 6-month average: ${kind === "pct" ? pct(v) : kind === "peso" ? peso(v) : insR1(v)}.`);
  const paid = (l, D) => insPaid(l, D);
  const balance = (l, D) => Math.max(0, (Number(l.loaned) || 0) - paid(l, D));
  const byRef = Object.fromEntries(rep.loans.map((l) => [l.ref, l]));
  const book = rep.loans.filter((l) => insReleased(l, per.to)).length;
  const aging = AGING_BUCKETS.map(([label, lo, hi]) => ({ label, lo, hi, count: 0, pastDue: 0, balance: 0, refs: [] }));
  for (const ref of sn.overdue.refs) {
    const l = byRef[ref], d = R.daysPastDue(l, per.to), b = aging.find((x) => d >= x.lo && d <= x.hi) || aging[0];
    b.count++; b.balance += balance(l, per.to); b.refs.push(ref);
    b.pastDue += Math.max(0, (l.schedule || []).reduce((t, s) => t + (insIso(s.dueDate) < per.to ? Number(s.amount) || 0 : 0), 0) - paid(l, per.to));
  }
  const overdueBalance = aging.reduce((t, b) => t + b.balance, 0);
  const byType = R.groups(rep.loans, rep.apps, "category", per.to).filter((g) => g.outstanding > 0.005).sort((a, b) => b.outstanding - a.outstanding);
  const byBrgy = R.groups(rep.loans, rep.apps, "barangay", per.to).filter((g) => g.overdueAmount > 0.005).sort((a, b) => b.overdueAmount - a.overdueAmount);
  const nm = R.addMonths(rep.today.slice(0, 7), 1);
  const scheduled = rep.loans.reduce((t, l) => t + (l.schedule || []).filter((s) => insIso(s.dueDate).startsWith(nm)).reduce((u, s) => u + (Number(s.amount) || 0), 0), 0);
  const full = R.monthly(rep.loans, rep.apps, rep.today, 4).filter((m) => !m.partial && m.collectionRate != null).map((m) => m.collectionRate);
  const next = { month: nm, label: R.monthLabel(nm), scheduled: Math.round(scheduled), rates: full,
    low: full.length >= 2 ? Math.round(scheduled * Math.min(...full) / 100) : null, high: full.length >= 2 ? Math.round(scheduled * Math.max(...full) / 100) : null,
    estimated: rep.loans.filter((l) => l.estimated).length };

  const out = [];
  const range = `${long(per.from)} to ${long(per.to)}`, before = `${long(prev.from)} to ${long(prev.to)}`;
  const add = (x) => out.push({ drivers: [], driverNote: "", owner: "Coop Officer", ...x });

  // 1 · collections against what fell due
  if (cur.due > 0) {
    const low = cur.collectionRate < INSIGHT_RULES.collectionRateLow;
    const dueLoans = rep.loans.filter((l) => (l.schedule || []).some((s) => insIso(s.dueDate) >= per.from && insIso(s.dueDate) <= per.to));
    const shortfall = (l) => Math.max(0, (l.schedule || []).reduce((t, s) => t + (insIso(s.dueDate) >= per.from && insIso(s.dueDate) <= per.to ? Number(s.amount) || 0 : 0), 0)
      - (l.payments || []).reduce((t, p) => t + (insIso(p.date) >= per.from && insIso(p.date) <= per.to ? Number(p.amount) || 0 : 0), 0));
    const rows = dueLoans.map((l) => ({ loan: l, v: shortfall(l) })), totalShort = rows.reduce((t, r) => t + r.v, 0);
    const dr = low ? insDrivers(rows, INSIGHT_DIMS, totalShort) : { drivers: [], note: "" };
    add({ id: "collections", family: "collections", level: low ? "attention" : "steady", tag: "Collections", owner: "Coop Officer",
      title: low ? "Collections are behind what fell due" : "Collections are keeping up with what fell due",
      short: `${peso(cur.collected.amount)} collected against ${peso(cur.due)} due (${pct(cur.collectionRate)}), from ${insN(dueLoans.length, "loan", "loans")} with an instalment due.`,
      evidence: `${peso(cur.collected.amount)} collected against ${peso(cur.due)} due, ${range} (collection rate ${pct(cur.collectionRate)}, from ${insN(dueLoans.length, "loan", "loans")} with an instalment due).`,
      compare: `Previous period (${before}): ${pct(was.collectionRate)}.${six(avg6((m) => m.collectionRate), "pct")}`,
      drivers: dr.drivers, driverNote: low ? dr.note : "",
      sure: insSure(dueLoans.length),
      implication: low ? "Instalments left unpaid become overdue accounts." : "No collection shortfall needs action this period.",
      action: low ? "Follow up the loans that are due and overdue now." : "None; keep monitoring.",
      link: low ? { page: "collections", filter: { label: "Due and overdue" }, label: "Open Loans & Collections › To collect" } : { page: "reports", filter: { tab: "generate", type: "collection", from: per.from, to: per.to }, label: "Open the Collection and Repayment Report" } });
  }

  // 2 · long overdue
  const old = aging[3];
  if (old.count) add({ id: "aging", family: "aging", level: "attention", tag: "Aging", owner: "Coop Officer and LGU Admin",
    title: `${insN(old.count, "loan is", "loans are")} more than ${INSIGHT_RULES.agingDays} days past due`,
    short: `${peso(old.balance)} is still owed on ${old.count === 1 ? "it" : "them"}.`,
    evidence: `${peso(old.balance)} of the ${peso(overdueBalance)} still owed on overdue loans (${pct(overdueBalance ? old.balance / overdueBalance * 100 : null)}) is in ${insN(old.count, "loan", "loans")} over ${INSIGHT_RULES.agingDays} days past due, as of ${long(per.to)}.`,
    compare: `All overdue loans: ${sn.overdue.count} now, ${sp.overdue.count} on ${long(prev.to)}.`,
    sure: insExact(old.count),
    implication: "The longer a loan stays overdue, the harder it is to recover.",
    action: "Review these accounts with the Coop Officer and agree a visit or a payment plan.",
    link: { page: "accounts", filter: { refs: old.refs, label: `Over ${INSIGHT_RULES.agingDays} days past due` }, label: `Open the ${insN(old.count, "loan", "loans")}` } });

  // 3 · approved, not released, against next month's expected collections (fund capacity)
  const appr = allApps.filter((a) => a.status === "Approved");
  if (appr.length) {
    const ds = appr.map((a) => Math.max(0, Math.round((Date.parse(rep.today) - Date.parse(insIso(a.submitted))) / 86400000))).filter((n) => !isNaN(n));
    const waiting = appr.reduce((t, a) => t + (Number(a.amount) || 0), 0);
    const range2 = next.low != null ? (next.low === next.high ? `about ${peso(next.high)}` : `${peso(next.low)} to ${peso(next.high)}`) : "";
    const cover = next.low != null ? ` Next month's expected collections are ${range2} (an estimate), so releasing ${appr.length === 1 ? "it" : `all ${appr.length}`} would use ${Math.round(waiting / Math.max(1, next.high) * 100)}% of the high estimate.` : "";
    add({ id: "release", family: "fund", level: "waiting", tag: "Releases", owner: "LGU Admin",
      title: `${insN(appr.length, "approved loan is", "approved loans are")} not yet released`,
      short: `${peso(waiting)} is waiting for release.`,
      evidence: `${peso(waiting)} approved across ${insN(appr.length, "loan", "loans")}${ds.length ? `; these borrowers applied ${Math.min(...ds)}${Math.min(...ds) !== Math.max(...ds) ? ` to ${Math.max(...ds)}` : ""} days ago` : ""}.${cover}`,
      compare: "Applications keep no approval date, so the wait is counted from the application date.",
      sure: insExact(appr.length, "approved loan"),
      implication: "Approved borrowers are waiting for funds they were promised.",
      action: "Release them, or record why they are held.",
      link: { page: "applications", filter: { statuses: ["Approved"], label: "Approved, not yet released" }, label: "Open approved applications" } });
  }

  // 4 · change in overdue loans, with the segments behind it
  const newly = sn.overdue.refs.filter((r) => !sp.overdue.refs.includes(r)), caught = sp.overdue.refs.filter((r) => !sn.overdue.refs.includes(r));
  if (sn.overdue.count !== sp.overdue.count || newly.length) {
    const up = sn.overdue.count > sp.overdue.count, move = Math.abs(sn.overdue.count - sp.overdue.count);
    const noise = move <= INSIGHT_RULES.noiseLoans && book < INSIGHT_RULES.noiseBook;
    const names = newly.slice(0, 3).map((r) => `${byRef[r]?.name} (${byRef[r]?.barangay || "?"})`).join("; ") + (newly.length > 3 ? ` and ${newly.length - 3} more` : "");
    const rows = rep.loans.filter((l) => insReleased(l, per.to)).map((l) => ({ loan: l, v: (sn.overdue.refs.includes(l.ref) ? 1 : 0) - (sp.overdue.refs.includes(l.ref) ? 1 : 0) }));
    const dr = insDrivers(rows, INSIGHT_DIMS, sn.overdue.count - sp.overdue.count);
    add({ id: "overdue", family: "overdue", level: noise ? "info" : up ? "watch" : "steady", tag: "Overdue", owner: "Coop Officer",
      title: `Overdue loans ${up ? "rose" : sn.overdue.count < sp.overdue.count ? "fell" : "changed"} from ${sp.overdue.count} to ${sn.overdue.count}`,
      short: `${peso(sn.overdue.amount)} is past due on ${insN(sn.overdue.count, "loan", "loans")}; ${newly.length} newly overdue and ${caught.length} caught up since ${long(prev.to)}${noise ? "; a move this small is within normal variation" : ""}.`,
      evidence: newly.length ? `Newly overdue since ${long(prev.to)}: ${names}.` : `${insN(caught.length, "loan", "loans")} caught up since ${long(prev.to)}.`,
      compare: `${sp.overdue.count} on ${long(prev.to)}; ${sn.overdue.count} on ${long(per.to)} (${peso(sn.overdue.amount)} past due).${six(avg6((m) => m.overdue.count), "n")}`,
      drivers: dr.drivers, driverNote: dr.note,
      sure: noise ? { level: "small", n: book, min: INSIGHT_RULES.noiseBook, text: `Small numbers: the count moved by ${insN(move, "loan", "loans")} in a book of ${book}, which one or two borrowers can cause. Read it as a hint, not a trend.` } : insSure(Math.max(sn.overdue.count, sp.overdue.count, 1)),
      implication: noise ? "One or two late loans can move this number; no pattern is shown." : up ? "More borrowers have missed an instalment than caught up." : "More borrowers caught up than fell behind.",
      action: up ? "Visit the newly overdue borrowers before a second instalment is missed." : "None; keep monitoring.",
      link: newly.length ? { page: "accounts", filter: { refs: newly, label: "Newly overdue" }, label: `Open the ${insN(newly.length, "newly overdue loan", "newly overdue loans")}` } : { page: "accounts", filter: { refs: sn.overdue.refs, label: "Overdue accounts" }, label: "Open the overdue loans" } });
  }

  // 5 · roll rates: who slipped from current, and who got worse
  const roll = insRoll(rep.loans, prev.to, per.to);
  if (roll.current.n > 0 || roll.late.n > 0) {
    const c = roll.current, w = roll.late, strong = c.n >= INSIGHT_RULES.minSegment && c.rate >= INSIGHT_RULES.rollWatch;
    add({ id: "roll", family: "roll", level: strong ? "watch" : c.slipped > 0 ? "info" : "steady", tag: "Roll rates", owner: "Coop Officer",
      title: c.n ? `${insN(c.slipped, "loan", "loans")} slipped from current to late` : `${insN(w.worse, "loan", "loans")} went from 1–30 days late to 31 or more`,
      short: c.n ? `${c.slipped} of ${insN(c.n, "loan", "loans")} that were current on ${long(prev.to)} are late on ${long(per.to)} (${pct(c.rate)}).` : `${w.worse} of ${w.n} loans 1–30 days late are now 31 or more.`,
      evidence: `${c.slipped} of ${insN(c.n, "loan", "loans")} that were current on ${long(prev.to)} are late on ${long(per.to)} (${pct(c.rate)}; ${c.within30} within 30 days, ${c.beyond30} longer). Of ${insN(w.n, "loan", "loans")} that were 1–30 days late then: ${w.cured} caught up, ${w.same} are still 1–30 days late, ${w.worse} are now 31 or more${w.worseRate != null ? ` (${pct(w.worseRate)})` : ""}.`,
      compare: "Roll rates look one step ahead of the overdue count: a loan that slips and a loan that catches up cancel out in that count.",
      sure: insSure(c.n || w.n),
      implication: c.slipped > 0 ? "Loans that slip from current are the earliest sign of trouble." : "No loan slipped from current in this period.",
      action: c.slipped > 0 ? "Call the borrowers who just slipped, before the next instalment falls due." : "None; keep monitoring.",
      link: c.refs.length ? { page: "accounts", filter: { refs: c.refs, label: "Slipped from current" }, label: `Open the ${insN(c.refs.length, "loan", "loans")}` } : { page: "accounts", filter: { refs: sn.overdue.refs, label: "Overdue accounts" }, label: "Open the overdue loans" } });
  }

  // 6 · cure rate and time to cure
  const cure = insCure(rep.loans, per.to, INSIGHT_RULES.cureDays);
  if (cure.n > 0) {
    const low = cure.n >= INSIGHT_RULES.minSegment && cure.rate < INSIGHT_RULES.cureLow;
    add({ id: "cure", family: "cure", level: low ? "attention" : "steady", tag: "Cure rate", owner: "Coop Officer",
      title: low ? `Few overdue loans are getting back to current` : `${cure.cured} of ${insN(cure.n, "overdue loan", "overdue loans")} got back to current`,
      short: `${cure.cured} of ${insN(cure.n, "loan", "loans")} overdue on ${long(cure.start)} are current on ${long(per.to)} (${pct(cure.rate)}).`,
      evidence: `${cure.cured} of ${insN(cure.n, "loan", "loans")} that were overdue on ${long(cure.start)} are current on ${long(per.to)} (${pct(cure.rate)})${cure.medianDays != null ? `; the middle one took ${Math.round(cure.medianDays)} days` : ""}.`,
      compare: `Measured over ${INSIGHT_RULES.cureDays} days. Loans overdue now: ${sn.overdue.count}.`,
      sure: insSure(cure.n),
      implication: low ? "Overdue loans are mostly staying overdue." : "Most loans that fall behind are recovered within the window.",
      action: low ? "Look at what was tried on the loans still overdue and set a follow-up for each." : "None; keep monitoring.",
      link: cure.refs.length ? { page: "accounts", filter: { refs: cure.refs, label: "Still overdue" }, label: `Open the ${insN(cure.refs.length, "loan", "loans")}` } : { page: "accounts", filter: { refs: sn.overdue.refs, label: "Overdue accounts" }, label: "Open the overdue loans" } });
  }

  // 7 · cohorts: are newer loans slower than older ones
  const co = insCohorts(rep.loans, per.to);
  if (co.cohorts.length) {
    const n = co.newest, gap = co.gap, worse = co.enough && gap != null && gap >= INSIGHT_RULES.cohortGap;
    add({ id: "cohorts", family: "cohorts", level: worse ? "watch" : "steady", tag: "Cohorts", owner: "LGU Admin",
      title: co.enough ? (worse ? "Newer loans are paying their first instalments late more often" : "Newer loans are paying their first instalments about as well as older ones") : "Too few loans in each release group to compare",
      short: co.enough ? `First instalments paid late: ${pct(n.lateShare)} (${n.late} of ${n.instalments}) for loans released ${n.label}, ${pct(co.older.lateShare)} (${co.older.late} of ${co.older.instalments}) for older loans.` : `Only ${insN(co.cohorts.reduce((t, c) => t + c.loans, 0), "loan has", "loans have")} an instalment due, fewer than ${INSIGHT_RULES.minSegment} per group.`,
      evidence: co.enough ? `Loans released ${n.label} (${insN(n.loans, "loan", "loans")}): ${n.late} of ${n.instalments} first instalments paid late or not at all (${pct(n.lateShare)}). Older loans (${insN(co.older.loans, "loan", "loans")}): ${co.older.late} of ${co.older.instalments} (${pct(co.older.lateShare)}). Each loan's first three instalments are compared, so the groups are compared at the same age.`
        : `The loans with an instalment due are too few to split by release date and still compare: each group needs ${INSIGHT_RULES.minSegment} loans.`,
      compare: co.enough ? `Gap: ${gap >= 0 ? "+" : "−"}${Math.abs(gap)} points. Groups: ${co.cohorts.map((c) => `${c.label} (${insN(c.loans, "loan", "loans")})`).join("; ")}.` : "No comparison is made below that size.",
      sure: insSure(co.enough ? Math.min(...co.cohorts.map((c) => c.loans)) : co.cohorts.reduce((t, c) => t + c.loans, 0)),
      implication: worse ? "If new loans start worse, the book will get worse as they season." : "No sign yet that new lending is weaker than old.",
      action: worse ? "Check whether recent approvals changed (who is approved, amounts, terms) and review the newest loans early." : "None; keep monitoring.",
      link: { page: "accounts", filter: { refs: n.refs, label: `Released ${n.label}` }, label: `Open the ${insN(n.refs.length, "loan", "loans")} released ${n.label}` } });
  }

  // 8 · payment behaviour in the period
  const bh = insBehaviour(rep.loans, per.from, per.to), bw = insBehaviour(rep.loans, prev.from, prev.to);
  if (bh.n > 0) {
    const drop = bw.rate != null && bh.n >= INSIGHT_RULES.minSegment && bw.n >= INSIGHT_RULES.minSegment && bw.rate - bh.rate >= 10;
    add({ id: "behaviour", family: "behaviour", level: drop ? "watch" : "steady", tag: "Payment behaviour", owner: "Coop Officer",
      title: drop ? "Fewer instalments are being paid on the due date" : `${pct(bh.rate)} of instalments due were paid on the due date or earlier`,
      short: `${bh.onTime} of ${bh.n} instalments due were paid on time (${pct(bh.rate)})${bw.n ? `, against ${bw.onTime} of ${bw.n} (${pct(bw.rate)}) before` : ""}.`,
      evidence: `${bh.onTime} of ${insN(bh.n, "instalment", "instalments")} due ${range} were paid on or before the due date (${pct(bh.rate)}); ${bh.late} were late or are still unpaid${bh.avgDaysLate != null ? `, ${bh.avgDaysLate} days late on average` : ""}.`,
      compare: bw.n ? `Previous period: ${bw.onTime} of ${bw.n} (${pct(bw.rate)}).` : "No instalments fell due in the previous period.",
      sure: insSure(bh.n),
      implication: drop ? "Borrowers are paying later than they did, even where they still pay." : "This is a measure of timing, apart from whether the loan is overdue now.",
      action: drop ? "Remind borrowers a few days before the due date." : "None; keep monitoring.",
      link: bh.lateRefs.length ? { page: "accounts", filter: { refs: bh.lateRefs, label: "Paid late or unpaid" }, label: `Open the ${insN(bh.lateRefs.length, "loan", "loans")}` } : { page: "reports", filter: { tab: "generate", type: "collection", from: per.from, to: per.to }, label: "Open the Collection and Repayment Report" } });
  }

  // 9 · applications
  const dr = cur.received.count - was.received.count;
  if (Math.abs(dr) >= 3 && (was.received.count === 0 || Math.abs(dr) / was.received.count >= INSIGHT_RULES.demandMove)) {
    const pend = rep.apps.filter((a) => cur.received.refs.includes(a.ref) && ["Pending", "Under Verification", "Under CI"].includes(a.status)).length;
    add({ id: "demand", family: "demand", level: "info", tag: "Demand", owner: "LGU Admin",
      title: `Applications ${dr > 0 ? "rose" : "fell"} from ${was.received.count} to ${cur.received.count}`,
      short: `${cur.received.count} applications received, ${peso(cur.received.amount)} asked for.`,
      evidence: `${cur.received.count} received ${range}, ${peso(cur.received.amount)} applied for; ${pend} still being checked or investigated.`,
      compare: `Previous period: ${was.received.count} (${peso(was.received.amount)}).${six(avg6((m) => m.received.count), "n")}`,
      sure: insSure(Math.max(cur.received.count, was.received.count)),
      implication: dr > 0 ? "More releases will be asked of the fund in the coming months." : "Fewer new borrowers are applying.",
      action: dr > 0 ? "Check that the fund can cover the amount still being processed." : "Check whether the programme is reaching the barangays.",
      link: { page: "applications", filter: { refs: cur.received.refs, label: `Applications received, ${range}` }, label: "Open the applications received" } });
  }

  // 10 · repayment rate
  if (sn.repaymentRate != null && sp.repaymentRate != null) {
    const d = sn.repaymentRate - sp.repaymentRate, big = Math.abs(d) >= INSIGHT_RULES.repaymentMove;
    add({ id: "repayment", family: "repayment", level: big && d < 0 ? "attention" : "steady", tag: "Repayment", owner: "LGU Admin",
      title: big ? `Repayment rate ${d < 0 ? "fell" : "rose"} to ${pct(sn.repaymentRate)}` : `Repayment rate is steady at ${pct(sn.repaymentRate)}`,
      short: `Across ${insN(book, "loan", "loans")}, the repayment rate was ${pct(sp.repaymentRate)} on ${long(prev.to)} and ${pct(sn.repaymentRate)} on ${long(per.to)}.`,
      evidence: `Across ${insN(book, "loan", "loans")}, the repayment rate was ${pct(sp.repaymentRate)} on ${long(prev.to)} and ${pct(sn.repaymentRate)} on ${long(per.to)} (${d >= 0 ? "+" : "−"}${Math.abs(insR1(d))} points).`,
      compare: `Repayment rate = what was paid, up to what had fallen due ÷ what had fallen due.${six(avg6((m) => m.repaymentRate), "pct")}`,
      sure: insSure(book),
      implication: big && d < 0 ? "Borrowers are paying a smaller share of what they owe so far." : "No change that needs action this period.",
      action: big && d < 0 ? "See which barangays and business types fell, in the Barangay and Business Sector reports." : "None; keep monitoring.",
      link: { page: "monitoring", filter: { section: "repayment", label: "Repayment rate by month" }, label: "See it by month" } });
  }

  // 11 · concentration
  for (const c of insConcentration(rep.loans, rep.apps, per.to)) {
    if (c.share < INSIGHT_RULES.concentrationShare || c.segments < 2) continue;
    const what = c.by === "barangay" ? "barangay" : "business type";
    add({ id: `concentration-${c.by}`, family: "concentration", level: "watch", tag: "Concentration", owner: "LGU Admin",
      title: `${c.key} holds ${pct(c.share)} of the money outstanding`,
      short: `${peso(c.amount)} of the ${peso(c.total)} outstanding, across ${insN(c.loans, "loan", "loans")}.`,
      evidence: `${peso(c.amount)} of the ${peso(c.total)} outstanding (${pct(c.share)}) is in one ${what}, ${c.key}, across ${insN(c.loans, "loan", "loans")}, as of ${long(per.to)}.`,
      compare: `Flagged at ${INSIGHT_RULES.concentrationShare}% or more. ${c.segments} ${what}s have a balance.`,
      sure: c.loans >= INSIGHT_RULES.minSegment ? insSure(c.loans) : { level: "small", n: c.loans, min: INSIGHT_RULES.minSegment, text: `The amount is exact; it rests on only ${insN(c.loans, "loan", "loans")}, so a few borrowers hold it.` },
      implication: "If this one group has a bad season, a large share of the book is affected together.",
      action: "Spread new releases across other barangays or business types where the loans are sound.",
      link: { page: "accounts", filter: { refs: c.refs, label: `${c.key}, outstanding` }, label: `Open the ${insN(c.refs.length, "loan", "loans")}` } });
  }

  out.sort((a, b) => INSIGHT_LEVELS[a.level] - INSIGHT_LEVELS[b.level]);
  const act = out.filter((x) => x.level !== "steady").slice(0, 3);
  const summary = act.length ? act.map((x) => `${x.title}. ${x.short}`)
    : ["Nothing needs action this period: collections, overdue loans and repayment are steady."];

  // recent changes: dated events read from the records
  const since = insAdd(per.to, -INSIGHT_RULES.recentDays), ev = [];
  for (const ref of sn.overdue.refs) { const l = byRef[ref], d = insAdd(per.to, -R.daysPastDue(l, per.to)); if (d >= since) ev.push({ date: d, kind: "bad", text: `${l.name} became overdue`, ref }); }
  for (const l of rep.loans) {
    const r = insIso(l.releasedOn); if (r >= since && r <= per.to) ev.push({ date: r, kind: "good", text: `${l.name}'s loan of ${peso(Number(l.loaned) || 0)} was released`, ref: l.ref });
    let t = 0; for (const p of [...(l.payments || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)))) { t += Number(p.amount) || 0; if (t >= (Number(l.loaned) || Infinity) - 0.005) { const d = insIso(p.date); if (d >= since && d <= per.to) ev.push({ date: d, kind: "good", text: `${l.name} paid the loan in full`, ref: l.ref }); break; } }
  }
  ev.sort((a, b) => b.date.localeCompare(a.date));
  return { cur, was, sn, sp, months, aging, overdueBalance, byType, byBrgy, next, insights: out, summary, recent: ev.slice(0, 6), recentAll: ev.length,
    netFlow: cur.collected.amount - cur.released.amount, netFlowWas: was.collected.amount - was.released.amount,
    families: { roll, cure, cohorts: co, behaviour: bh, behaviourWas: bw }, calibration: insCalibration(rep.loans, per.to) };
}
// </program-insights>

module.exports = { insDriverText, INSIGHT_RULES, INSIGHT_LEVELS, AGING_BUCKETS, programInsights, insInstalments, insRoll, insCure, insCohorts, insBehaviour, insConcentration, insCalibration, insDrivers, insSure };
