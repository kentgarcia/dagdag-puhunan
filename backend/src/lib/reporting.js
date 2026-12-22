"use strict";
/**
 * REP-11 · the shared reporting and calculation layer.
 *
 * Every figure on the Dashboard, Program Monitoring and Reports — in the browser
 * and in the API — comes from these functions, so one figure never means two
 * things. Figures are built from dated records (release dates, payment dates,
 * instalment due dates), never from a loan's current status alone, so a past
 * month can be looked at as it stood then.
 *
 * Zero-interest programme: no interest. Penalties (migration 014) are added to
 * the balance and reported on their own line; payments are counted toward
 * principal first because no separate allocation is recorded.
 *
 * The same code runs in the browser (demo mode); tests keep them equal.
 */

const DEFINITIONS = [
  ["Total disbursed", "Sum of the amounts of loans released in the period, by release date."],
  ["Average loan", "Total disbursed ÷ number of loans released in the same period."],
  ["Total collected", "Sum of payments received in the period, by payment date."],
  ["Amount due in the period", "Sum of the instalments whose due date falls in the period."],
  ["Collection rate", "Collected in the period ÷ due in the period × 100. Can pass 100% when borrowers catch up or pay ahead; it is not the lifetime repayment rate."],
  ["Repayment rate", "As of a date: for each loan, what was paid up to that date (counted up to what had fallen due) ÷ what had fallen due by that date, totalled over all loans × 100."],
  ["Outstanding principal", "Released principal − principal repaid, as of a date. Payments count toward principal first. Penalties are reported separately."],
  ["Overdue account", "A loan with an instalment unpaid the day after its due date (as of the date shown)."],
  ["Overdue amount", "What had fallen due before the date shown and was not yet paid."],
  ["Collected share of disbursed", "Everything collected so far ÷ everything lent, including instalments that are not yet due. It is not the repayment rate, which counts only what had fallen due."],
  ["Roll rate", "Of the loans that were current on the start date, the share that are late on the end date; and of the loans 1–30 days late then, how many caught up, stayed, or are now 31 or more days late."],
  ["Cure rate", "Of the loans overdue 30 days before the end date, the share that are current on the end date. The middle time to cure is the middle number of days those loans took."],
  ["Cohort", "Loans released in the same months, grouped so each group has at least 10 loans. Groups are compared on each loan's first three instalments, so they are compared at the same age."],
  ["Paid on time", "An instalment paid on or before its due date. Payments go to the earliest unpaid instalment first. An instalment still unpaid after its due date counts as late."],
  ["Portfolio at risk (PAR)", "Outstanding principal on loans that are late, as a share of all outstanding principal on the date shown. PAR 1 counts a loan one day late or more; PAR 30, 60 and 90 count loans late by more than that many days. A loan counts once, by its oldest unpaid instalment."],
  ["Approval rate", "Applications approved or released ÷ applications decided (approved, released or rejected). Applications still open are not counted."],
  ["Promise kept", "A promise to pay is kept when the payments received from the day it was made reach the amount promised. It is broken when the promised date has passed without that, and still open until then."],
  ["Follow-up", "One entry in an account's collection log: a call, visit, message, promise to pay or note. It counts on the date it was logged."],
  ["Concentration", "The share of the money still outstanding that sits in one barangay or one business type."],
  ["Score calibration", "How often loans in each credit-investigation band were later 30 or more days late on an instalment. Shown only once at least 30 loans have a known outcome. It describes what happened; it is not a prediction and changes no decision."],
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const r2 = (n) => Math.round(n * 100) / 100;
const iso = (d) => String(d || "").slice(0, 10);
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const addMonths = (ym, k) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + k, 1)); return d.toISOString().slice(0, 7); };
const between = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
const peso = (n) => "₱" + Math.round(n).toLocaleString("en-US");

// ── per loan, as of a date ──
const paidUpTo = (l, D) => (l.payments || []).reduce((t, p) => t + (iso(p.date) <= D ? Number(p.amount) || 0 : 0), 0);
const dueBy = (l, D) => (l.schedule || []).reduce((t, s) => t + (iso(s.dueDate) <= D ? Number(s.amount) || 0 : 0), 0);
const dueBefore = (l, D) => (l.schedule || []).reduce((t, s) => t + (iso(s.dueDate) < D ? Number(s.amount) || 0 : 0), 0);
const releasedBy = (l, D) => !!l.releasedOn && iso(l.releasedOn) <= D;

/** The book as it stood at the end of date D. */
function snapshot(loans, D) {
  let outstanding = 0, penaltiesOutstanding = 0, overdueAmount = 0, rateDue = 0, ratePaid = 0, active = 0;
  const overdue = [];
  for (const l of loans) {
    if (!releasedBy(l, D)) continue;
    const loaned = Number(l.loaned) || 0, paid = paidUpTo(l, D);
    const principalPaid = Math.min(paid, loaned);
    const owe = loaned - principalPaid;
    outstanding += owe;
    if (owe > 0.005) active++;
    const late = dueBefore(l, D) - paid;
    if (late > 0.005) { overdue.push(l.ref); overdueAmount += late; }
    const d = dueBy(l, D);
    if (d > 0) { rateDue += d; ratePaid += Math.min(paid, d); }
  }
  return { asOf: D, outstandingPrincipal: r2(outstanding), activeLoans: active,
           overdue: { count: overdue.length, amount: r2(overdueAmount), refs: overdue },
           repaymentRate: rateDue > 0 ? r2(ratePaid / rateDue * 100) : null };
}

/** What happened between two dates (inclusive). */
function flows(loans, apps, from, to) {
  const rel = loans.filter((l) => between(iso(l.releasedOn), from, to));
  const disbursed = rel.reduce((t, l) => t + (Number(l.loaned) || 0), 0);
  let collected = 0, payments = 0, due = 0;
  const payers = [];
  for (const l of loans) {
    let any = false;
    for (const p of l.payments || []) if (between(iso(p.date), from, to)) { collected += Number(p.amount) || 0; payments++; any = true; }
    if (any) payers.push(l.ref);
    for (const s of l.schedule || []) if (between(iso(s.dueDate), from, to)) due += Number(s.amount) || 0;
  }
  const received = (apps || []).filter((a) => between(iso(a.submitted), from, to));
  return {
    from, to,
    released: { count: rel.length, amount: r2(disbursed), average: rel.length ? r2(disbursed / rel.length) : null, refs: rel.map((l) => l.ref) },
    collected: { count: payments, amount: r2(collected), refs: payers },
    due: r2(due),
    collectionRate: due > 0 ? r2(collected / due * 100) : null,
    received: { count: received.length, amount: r2(received.reduce((t, a) => t + (Number(a.amount) || 0), 0)), refs: received.map((a) => a.ref) },
  };
}

/** n calendar months ending with the month of `today`; the last month runs to today. */
function monthly(loans, apps, today, n = 6) {
  const end = iso(today).slice(0, 7);
  const out = [];
  for (let k = n - 1; k >= 0; k--) {
    const ym = addMonths(end, -k);
    const from = `${ym}-01`, to = k === 0 ? iso(today) : monthEnd(ym);
    out.push({ month: ym, label: monthLabel(ym), partial: k === 0, ...flows(loans, apps, from, to), ...snapshot(loans, to) });
  }
  return out;
}

/** Compares two numbers and says it in words. */
function change(cur, prev, kind = "count") {
  if (cur == null || prev == null) return { dir: "none", text: "no earlier figure to compare" };
  const d = cur - prev;
  const fmt = (v) => kind === "peso" ? peso(v) : kind === "pct" ? `${Math.round(v * 10) / 10}%` : String(v);
  if (Math.abs(d) < (kind === "pct" ? 0.05 : 0.005)) return { dir: "same", delta: 0, text: `unchanged at ${fmt(cur)}` };
  const dir = d > 0 ? "up" : "down";
  const by = kind === "pct" ? `${Math.abs(Math.round(d * 10) / 10)} points`
    : prev ? `${Math.abs(Math.round(d / prev * 100))}%` : fmt(Math.abs(d));
  return { dir, delta: r2(d), text: `${dir} ${by} (${fmt(prev)} → ${fmt(cur)})` };
}

/** Plain sentences about what moved between two months. */
function explain(cur, prev) {
  if (!cur || !prev) return [];
  const lines = [];
  const c = change(cur.collected.amount, prev.collected.amount, "peso");
  if (c.dir !== "none") lines.push(`Collections ${c.dir === "same" ? "were " + c.text : "went " + c.text}${cur.due > 0 ? `, against ${peso(cur.due)} falling due` : ""}.`);
  const r = change(cur.released.count, prev.released.count);
  if (r.dir !== "none") lines.push(`Releases ${r.dir === "same" ? "were " + r.text : "went " + r.text} loans${cur.released.count ? `, ${peso(cur.released.amount)} in total` : ""}.`);
  const o = change(cur.overdue.count, prev.overdue.count);
  if (o.dir !== "none") lines.push(`Overdue accounts ${o.dir === "same" ? "were " + o.text : "went " + o.text}${o.dir === "up" ? ": more borrowers missed an instalment than caught up" : o.dir === "down" ? ": more borrowers caught up than fell behind" : ""}.`);
  const q = change(cur.repaymentRate, prev.repaymentRate, "pct");
  if (q.dir !== "none") lines.push(`The repayment rate ${q.dir === "same" ? "was " + q.text : "went " + q.text}.`);
  if (cur.partial) lines.push(`${cur.label} is not over yet: its figures run to ${cur.to}.`);
  return lines;
}

/** Per barangay or per business category, with the sector mix inside each group. */
function groups(loans, apps, by, D, from = null, to = null) {
  const keyOf = (x) => (by === "category" ? x.category : x.barangay) || "Not recorded";
  const m = new Map();
  const get = (k) => m.get(k) || (m.set(k, { key: k, applications: 0, borrowers: new Set(), released: 0, releasedCount: 0, collected: 0,
    outstanding: 0, overdueCount: 0, overdueAmount: 0, rateDue: 0, ratePaid: 0, sectors: {}, refs: [] }), m.get(k));
  for (const a of apps || []) if (between(iso(a.submitted), from, to)) get(keyOf(a)).applications++;
  for (const l of loans) {
    if (!releasedBy(l, D) || (from && !between(iso(l.releasedOn), from, to) && !(l.payments || []).some((p) => between(iso(p.date), from, to)))) continue;
    const g = get(keyOf(l));
    const loaned = Number(l.loaned) || 0, paid = paidUpTo(l, D);
    g.borrowers.add(l.name || l.ref); g.refs.push(l.ref);
    if (between(iso(l.releasedOn), from, to)) { g.released += loaned; g.releasedCount++; }
    g.collected += (l.payments || []).reduce((t, p) => t + (between(iso(p.date), from, D) ? Number(p.amount) || 0 : 0), 0);
    g.outstanding += loaned - Math.min(paid, loaned);
    const late = dueBefore(l, D) - paid;
    if (late > 0.005) { g.overdueCount++; g.overdueAmount += late; }
    const d = dueBy(l, D); if (d > 0) { g.rateDue += d; g.ratePaid += Math.min(paid, d); }
    const sec = by === "category" ? (l.barangay || "Not recorded") : (l.category || "Not recorded");
    g.sectors[sec] = (g.sectors[sec] || 0) + 1;
  }
  return [...m.values()].map((g) => ({
    key: g.key, applications: g.applications, borrowers: g.borrowers.size, loans: g.refs.length, refs: g.refs,
    released: r2(g.released), releasedCount: g.releasedCount, collected: r2(g.collected), outstanding: r2(g.outstanding),
    overdueCount: g.overdueCount, overdueAmount: r2(g.overdueAmount),
    overdueShare: g.refs.length ? r2(g.overdueCount / g.refs.length * 100) : null,
    repaymentRate: g.rateDue > 0 ? r2(g.ratePaid / g.rateDue * 100) : null,
    mix: Object.entries(g.sectors).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count })),
  })).sort((a, b) => b.released - a.released || b.loans - a.loans || a.key.localeCompare(b.key));
}

/** Counts, peso value and share for each status (applications and loans together, by the application's status). */
function statusBreakdown(apps) {
  const total = apps.length, value = apps.reduce((t, a) => t + (Number(a.amount) || 0), 0);
  const m = {};
  for (const a of apps) { const s = m[a.status] || (m[a.status] = { status: a.status, count: 0, amount: 0, refs: [] }); s.count++; s.amount += Number(a.amount) || 0; s.refs.push(a.ref); }
  return { total, value: r2(value), rows: Object.values(m).map((s) => ({ ...s, amount: r2(s.amount), share: total ? r2(s.count / total * 100) : 0 }))
    .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)) };
}

// ── formal reports (REP-08) ──────────────────────────────────────────────────
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
/** Days since the oldest instalment still unpaid as of D (0 if none). */
function daysPastDue(l, D) {
  const paid = paidUpTo(l, D);
  let cum = 0;
  for (const s of (l.schedule || []).slice().sort((x, y) => iso(x.dueDate).localeCompare(iso(y.dueDate)))) {
    cum += Number(s.amount) || 0;
    if (cum - paid > 0.005 && iso(s.dueDate) < D) return dayDiff(iso(s.dueDate), D);
  }
  return 0;
}
const lastPayment = (l, D) => (l.payments || []).filter((p) => iso(p.date) <= D).map((p) => iso(p.date)).sort().pop() || null;

const REPORT_TYPES = [
  ["portfolio", "Loan Portfolio Report", "The lending programme's financial position on the last day of the period."],
  ["disbursement", "Disbursement Report", "Loans released to borrowers during the period."],
  ["collection", "Collection and Repayment Report", "Instalments due, payments received and what remains unpaid in the period."],
  ["overdue", "Overdue Accounts Report", "Accounts with an unpaid instalment past its due date on the last day of the period."],
  ["barangay", "Barangay Performance Report", "Lending, collection and overdue accounts per barangay."],
  ["sector", "Business Sector Report", "Lending, collection and repayment per business category."],
  ["applications", "Application Status Report", "Applications received in the period and where each one stands."],
  ["par", "Portfolio at Risk Report", "How much of the money still owed sits in loans that are late, at 1, 30, 60 and 90 days, on the last day of the period."],
  ["pipeline", "Application Pipeline Report", "How the applications received in the period moved through the stages, where they were stopped, and why."],
  ["collections", "Collections and Follow-up Report", "What the office did about late accounts in the period: follow-ups, promises to pay and how they turned out, penalties posted and waived, and requests for help."],
];

/**
 * Builds a formal report from the records: { title, purpose, period, summary: [[label, value, kind]],
 * tables: [{ title, columns: [[label, kind]], rows: [[...]], totals }], notes }.
 * kind: text | peso | count | pct | date.
 */
function formalReport(type, input, opts) {
  const { from, to } = opts;
  const [, title, purpose] = REPORT_TYPES.find((t) => t[0] === type) || [];
  if (!title) throw new Error("Unknown report type.");
  const loans = input.loans, apps = input.apps;
  const notes = [];
  const out = { type, title, purpose, period: { from, to }, summary: [], tables: [], notes };
  const snap = snapshot(loans, to), fl = flows(loans, apps, from, to);
  const released = loans.filter((l) => releasedBy(l, to));
  if (type === "portfolio") {
    const approvedApps = apps.filter((a) => ["Approved", "Released", "Active", "Overdue", "Closed"].includes(a.status));
    const fully = released.filter((l) => paidUpTo(l, to) >= (Number(l.loaned) || 0) - 0.005);
    out.summary = [["Approved applications (to date)", approvedApps.length, "count"], ["Approved amount", r2(approvedApps.reduce((t, a) => t + a.amount, 0)), "peso"],
      ["Loans released (to date)", released.length, "count"], ["Released principal", r2(released.reduce((t, l) => t + l.loaned, 0)), "peso"],
      ["Active accounts", snap.activeLoans, "count"], ["Outstanding principal", snap.outstandingPrincipal, "peso"],
      ["Fully paid accounts", fully.length, "count"], ["Overdue accounts", snap.overdue.count, "count"], ["Overdue amount", snap.overdue.amount, "peso"],
      ["Repayment rate", snap.repaymentRate, "pct"], ["Released in the period", fl.released.count, "count"], ["Collected in the period", fl.collected.amount, "peso"]];
    out.tables.push({ title: "Accounts", columns: [["Reference", "text"], ["Borrower", "text"], ["Barangay", "text"], ["Business type", "text"], ["Released", "date"], ["Principal", "peso"], ["Paid to date", "peso"], ["Outstanding", "peso"], ["Overdue", "peso"], ["Standing", "text"]],
      rows: released.map((l) => { const paid = paidUpTo(l, to), owe = l.loaned - Math.min(paid, l.loaned), late = Math.max(0, dueBefore(l, to) - paid);
        return [l.ref, l.name, l.barangay, l.category, iso(l.releasedOn), l.loaned, r2(paid), r2(owe), r2(late), owe <= 0.005 ? "Fully paid" : late > 0.005 ? "Overdue" : "Current"]; }),
      totals: [5, 6, 7, 8] });
  } else if (type === "disbursement") {
    const rows = loans.filter((l) => between(iso(l.releasedOn), from, to)).sort((a, b) => iso(a.releasedOn).localeCompare(iso(b.releasedOn)));
    out.summary = [["Loans released", fl.released.count, "count"], ["Total disbursed", fl.released.amount, "peso"], ["Average loan", fl.released.average, "peso"]];
    out.tables.push({ title: "Releases", columns: [["Release date", "date"], ["Reference", "text"], ["Borrower", "text"], ["Barangay", "text"], ["Business type", "text"], ["Amount", "peso"]],
      rows: rows.map((l) => [iso(l.releasedOn), l.ref, l.name, l.barangay, l.category, l.loaned]), totals: [5] });
    out.tables.push({ title: "By barangay", columns: [["Barangay", "text"], ["Loans", "count"], ["Amount", "peso"]],
      rows: groups(rows, [], "barangay", to, from, to).map((g) => [g.key, g.releasedCount, g.released]), totals: [1, 2] });
  } else if (type === "collection") {
    const rows = [];
    let partial = 0;
    for (const l of loans) {
      const due = (l.schedule || []).filter((x) => between(iso(x.dueDate), from, to)).reduce((t, x) => t + (Number(x.amount) || 0), 0);
      const pays = (l.payments || []).filter((p) => between(iso(p.date), from, to));
      const got = pays.reduce((t, p) => t + (Number(p.amount) || 0), 0);
      if (!due && !got) continue;
      const inst = (l.schedule || [])[0]?.amount || 0;
      partial += pays.filter((p) => inst && Number(p.amount) < inst - 0.005).length;
      rows.push([l.ref, l.name, l.barangay, r2(due), r2(got), due > 0 ? r2(got / due * 100) : null, pays.map((p) => iso(p.date)).join(", ") || "—", r2(Math.max(0, due - got))]);
    }
    out.summary = [["Amount due in the period", fl.due, "peso"], ["Collected in the period", fl.collected.amount, "peso"], ["Collection rate", fl.collectionRate, "pct"],
      ["Payments received", fl.collected.count, "count"], ["Partial payments", partial, "count"], ["Unpaid from the period's dues", r2(rows.reduce((t, r) => t + r[7], 0)), "peso"],
      ["Repayment rate (end of period)", snap.repaymentRate, "pct"]];
    out.tables.push({ title: "By account", columns: [["Reference", "text"], ["Borrower", "text"], ["Barangay", "text"], ["Due", "peso"], ["Collected", "peso"], ["Rate", "pct"], ["Payment dates", "text"], ["Unpaid", "peso"]],
      rows, totals: [3, 4, 7] });
    notes.push("A payment counts in the period it was received, even when it settles an earlier instalment; the collection rate can therefore pass 100%.");
  } else if (type === "overdue") {
    const rows = loans.filter((l) => snap.overdue.refs.includes(l.ref)).map((l) => {
      const paid = paidUpTo(l, to);
      return [l.ref, l.name, l.barangay, r2(Math.max(0, dueBefore(l, to) - paid)), daysPastDue(l, to), lastPayment(l, to) || "No payment yet", r2(l.loaned - Math.min(paid, l.loaned)), l.status];
    }).sort((a, b) => b[4] - a[4]);
    out.summary = [["Overdue accounts", rows.length, "count"], ["Overdue amount", snap.overdue.amount, "peso"],
      ["Outstanding on these accounts", r2(rows.reduce((t, r) => t + r[6], 0)), "peso"], ["Over 30 days past due", rows.filter((r) => r[4] > 30).length, "count"], ["Over 90 days past due", rows.filter((r) => r[4] > 90).length, "count"]];
    out.tables.push({ title: "Overdue accounts, longest first", columns: [["Reference", "text"], ["Borrower", "text"], ["Barangay", "text"], ["Overdue amount", "peso"], ["Days past due", "count"], ["Last payment", "date"], ["Outstanding", "peso"], ["Status", "text"]],
      rows, totals: [3, 6] });
  } else if (type === "barangay" || type === "sector") {
    const by = type === "barangay" ? "barangay" : "category";
    const g = groups(loans, apps, by, to);
    const fg = Object.fromEntries(groups(loans, apps, by, to, from, to).map((x) => [x.key, x]));
    out.summary = [[type === "barangay" ? "Barangays with loans" : "Business types with loans", g.filter((x) => x.loans).length, "count"],
      ["Borrowers", g.reduce((t, x) => t + x.borrowers, 0), "count"], ["Released in the period", fl.released.amount, "peso"], ["Collected in the period", fl.collected.amount, "peso"],
      ["Outstanding principal", snap.outstandingPrincipal, "peso"], ["Overdue accounts", snap.overdue.count, "count"]];
    out.tables.push({ title: type === "barangay" ? "By barangay" : "By business type",
      columns: [[type === "barangay" ? "Barangay" : "Business type", "text"], ["Applications (period)", "count"], ["Borrowers", "count"], [type === "barangay" ? "Business types" : "Barangays", "text"],
        ["Released (period)", "peso"], ["Collected (period)", "peso"], ["Outstanding", "peso"], ["Overdue", "count"], ["Repayment rate", "pct"]],
      rows: g.map((x) => [x.key, fg[x.key]?.applications || 0, x.borrowers, x.mix.map((m) => `${m.name} ${m.count}`).join(", "), fg[x.key]?.released || 0,
        r2((loans.filter((l) => x.refs.includes(l.ref)).reduce((t, l) => t + (l.payments || []).filter((p) => between(iso(p.date), from, to)).reduce((u, p) => u + Number(p.amount || 0), 0), 0))),
        x.outstanding, x.overdueCount, x.repaymentRate]), totals: [1, 2, 4, 5, 6, 7] });
  } else if (type === "applications") {
    const rec = apps.filter((a) => between(iso(a.submitted), from, to));
    const b = statusBreakdown(rec);
    const open = rec.filter((a) => ["Pending", "Under Verification", "Under CI"].includes(a.status));
    out.summary = [["Applications received", rec.length, "count"], ["Amount applied for", b.value, "peso"],
      ...["Pending", "Under Verification", "Under CI", "Approved", "Rejected"].map((st) => [st === "Under CI" ? "Under credit investigation" : st === "Pending" ? "Pending (not yet checked)" : st, rec.filter((a) => a.status === st).length, "count"]),
      ["Released or repaying", rec.filter((a) => ["Released", "Active", "Overdue", "Closed"].includes(a.status)).length, "count"],
      ["Average days waiting (still open)", open.length ? Math.round(open.reduce((t, a) => t + dayDiff(iso(a.submitted), to), 0) / open.length) : null, "count"]];
    out.tables.push({ title: "By status", columns: [["Status", "text"], ["Applications", "count"], ["Amount", "peso"], ["Share", "pct"]],
      rows: b.rows.map((r) => [r.status, r.count, r.amount, r.share]), totals: [1, 2] });
    out.tables.push({ title: "Applications received", columns: [["Submitted", "date"], ["Reference", "text"], ["Applicant", "text"], ["Barangay", "text"], ["Business type", "text"], ["Amount", "peso"], ["Status", "text"], ["Days since submission", "count"]],
      rows: rec.sort((a, c) => iso(a.submitted).localeCompare(iso(c.submitted))).map((a) => [iso(a.submitted), a.ref, a.name, a.barangay, a.category, a.amount, a.status, dayDiff(iso(a.submitted), to)]), totals: [5] });
    notes.push("Processing time from submission to decision needs the decision dates kept in the database audit trail (from migration 013); this report shows how long open applications have waited.");
  } else if (type === "par") {
    // R7: portfolio at risk. What is still owed (principal) on loans that are late, grouped with the same bucket edges as the aging view in
    // Insights (1–30, 31–60, 61–90, 91 and over), so the two agree to the peso. "30 days" means more than 30 days late, as the buckets do.
    const open = released.map((l) => ({ l, owe: Math.max(0, (Number(l.loaned) || 0) - paidUpTo(l, to)), late: daysPastDue(l, to) })).filter((x) => x.owe > 0.005);
    const sum = (xs) => r2(xs.reduce((t, x) => t + x.owe, 0));
    const total = sum(open);
    const share = (amt) => (total ? r2(amt / total * 100) : 0);
    const BUCKETS = [["Current (not late)", 0, 0], ["1–30 days late", 1, 30], ["31–60 days late", 31, 60], ["61–90 days late", 61, 90], ["91 days late and over", 91, Infinity]];
    const buckets = BUCKETS.map(([label, lo, hi]) => { const m = open.filter((x) => x.late >= lo && x.late <= hi); return [label, m.length, sum(m), share(sum(m))]; });
    const atRisk = (n) => sum(open.filter((x) => (n === 1 ? x.late >= 1 : x.late > n)));
    out.summary = [["Open loans", open.length, "count"], ["Outstanding principal", total, "peso"],
      ["At risk: late 1 day or more", atRisk(1), "peso"], ["Share of outstanding (PAR 1)", share(atRisk(1)), "pct"],
      ["At risk: more than 30 days late", atRisk(30), "peso"], ["Share of outstanding (PAR 30)", share(atRisk(30)), "pct"],
      ["At risk: more than 60 days late", atRisk(60), "peso"], ["Share of outstanding (PAR 60)", share(atRisk(60)), "pct"],
      ["At risk: more than 90 days late", atRisk(90), "peso"], ["Share of outstanding (PAR 90)", share(atRisk(90)), "pct"]];
    out.tables.push({ title: "Outstanding principal by how late", columns: [["How late", "text"], ["Loans", "count"], ["Outstanding principal", "peso"], ["Share", "pct"]], rows: buckets, totals: [1, 2] });
    out.tables.push({ title: "Loans at risk, longest first", columns: [["Reference", "text"], ["Borrower", "text"], ["Barangay", "text"], ["Days late", "count"], ["Outstanding principal", "peso"], ["Overdue amount", "peso"], ["Last payment", "date"]],
      rows: open.filter((x) => x.late > 0).sort((a, b) => b.late - a.late || a.l.ref.localeCompare(b.l.ref))
        .map((x) => [x.l.ref, x.l.name, x.l.barangay, x.late, r2(x.owe), r2(Math.max(0, dueBefore(x.l, to) - paidUpTo(x.l, to))), lastPayment(x.l, to) || "No payment yet"]), totals: [4, 5] });
    notes.push("Principal only: penalties are not in these figures. Each loan counts once, in the bucket of its oldest unpaid instalment.");
  } else if (type === "pipeline") {
    // R7: where the applications received in the period are now. The system keeps each application's current status, not the date it entered
    // each stage, so this counts the stage an application has reached, and cannot say how long it spent in each (that needs the audit trail).
    const rec = apps.filter((a) => between(iso(a.submitted), from, to));
    const n = (xs) => xs.length;
    const inSet = (xs, set) => xs.filter((a) => set.includes(a.status));
    const REACHED_CI = ["Under CI", "Approved", "Released", "Active", "Overdue", "Closed"], APPROVED = ["Approved", "Released", "Active", "Overdue", "Closed"], RELEASED = ["Released", "Active", "Overdue", "Closed"];
    const rejected = rec.filter((a) => a.status === "Rejected");
    const steps = [["Received", n(rec)], ["Reached the credit investigation", n(inSet(rec, REACHED_CI))], ["Approved", n(inSet(rec, APPROVED))], ["Released", n(inSet(rec, RELEASED))]];
    const rows = !rec.length ? [] : steps.map(([label, count], i) => [label, count, r2(count / rec.length * 100), i === 0 || !steps[i - 1][1] ? null : r2(count / steps[i - 1][1] * 100)]);
    const open = rec.filter((a) => ["Pending", "Under Verification", "Under CI"].includes(a.status));
    out.summary = [["Applications received", n(rec), "count"], ["Approved or released", n(inSet(rec, APPROVED)), "count"], ["Rejected", n(rejected), "count"], ["Still open", n(open), "count"],
      ["Approval rate (decided applications)", n(inSet(rec, APPROVED)) + n(rejected) ? r2(n(inSet(rec, APPROVED)) / (n(inSet(rec, APPROVED)) + n(rejected)) * 100) : null, "pct"],
      ["Average days waiting (still open)", open.length ? Math.round(open.reduce((t, a) => t + dayDiff(iso(a.submitted), to), 0) / open.length) : null, "count"]];
    out.tables.push({ title: "How far applications got", columns: [["Stage reached", "text"], ["Applications", "count"], ["Share of received", "pct"], ["Share of the stage before", "pct"]], rows });
    // the listed reasons, matched on the start of the remarks (a note is added after a dash); an "Other" is the note itself
    const REASONS = ["Incomplete supporting documents", "Existing unsettled loan with the cooperative", "Business not operating within the service area", "Did not pass the credit investigation", "Applicant withdrew the request"];
    const reasonOf = (a) => { const r = String(a.remarks || "").trim(); return !r ? "No reason recorded" : REASONS.find((x) => r === x || r.startsWith(x + " —")) || "Other (written note)"; };
    const counts = {};
    for (const a of rejected) { const k = reasonOf(a); counts[k] = (counts[k] || 0) + 1; }
    out.tables.push({ title: "Why applications were rejected", columns: [["Reason", "text"], ["Applications", "count"], ["Share of rejected", "pct"]],
      rows: Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, c]) => [k, c, r2(c / rejected.length * 100)]), totals: [1] });
    const byBrgy = {};
    for (const a of rec) { const k = a.barangay || "Not recorded"; const b = byBrgy[k] || (byBrgy[k] = { rec: 0, ok: 0, no: 0 }); b.rec++; if (APPROVED.includes(a.status)) b.ok++; if (a.status === "Rejected") b.no++; }
    out.tables.push({ title: "Approval by barangay", columns: [["Barangay", "text"], ["Received", "count"], ["Approved or released", "count"], ["Rejected", "count"], ["Approval rate (decided)", "pct"]],
      rows: Object.entries(byBrgy).sort((a, b) => b[1].rec - a[1].rec || a[0].localeCompare(b[0])).map(([k, b]) => [k, b.rec, b.ok, b.no, b.ok + b.no ? r2(b.ok / (b.ok + b.no) * 100) : null]), totals: [1, 2, 3] });
    notes.push("An application rejected after the credit investigation and one rejected at verification look the same here: the system does not keep the stage at which a rejection was made.");
  } else if (type === "collections") {
    // R7 + R8: what the office did about late accounts in the period, from the follow-ups, promises, penalties, waivers and requests for help
    // that each loan carries (loan.actions, .penalties, .waivers, .hardship; any of them may be missing). An entry counts on the date it was
    // logged. Who logged it is not reported: that is collector performance, which waits for the City to say who is measured.
    const KINDS = [["call", "Call"], ["visit", "Visit"], ["message", "Message"], ["promise", "Promise to pay"], ["note", "Note"]];
    const HELP = { more_time: "More time to pay", smaller_payments: "Smaller payments", cannot_pay_now: "Cannot pay right now", other: "Something else" };
    const inP = (xs) => (xs || []).filter((x) => between(iso(x.date), from, to));
    const stamp = (a) => iso(a.date) + String(1e9 + (Number(a.id) || 0));
    const late = released.map((l) => ({ l, days: daysPastDue(l, to), owe: (Number(l.loaned) || 0) - paidUpTo(l, to) })).filter((x) => x.days > 0 && x.owe > 0.005);
    const doneTo = (l) => (l.actions || []).filter((a) => iso(a.date) <= to).sort((a, b) => stamp(b).localeCompare(stamp(a)));
    const acts = released.flatMap((l) => inP(l.actions).map((a) => ({ l, a })));
    const promises = acts.filter((x) => x.a.type === "promise").map(({ l, a }) => {
      const asked = Number(a.promisedAmount) || 0;
      const paid = (l.payments || []).filter((p) => iso(p.date) >= iso(a.date) && iso(p.date) <= to).reduce((t, p) => t + (Number(p.amount) || 0), 0);
      const outcome = paid + 0.005 >= asked ? "Kept" : iso(a.promisedDate) < to ? "Broken" : "Still open";
      return { l, a, asked, paid: r2(paid), outcome };
    }).sort((x, y) => iso(x.a.date).localeCompare(iso(y.a.date)) || x.l.ref.localeCompare(y.l.ref));
    const count = (o) => promises.filter((p) => p.outcome === o).length;
    const posted = released.flatMap((l) => inP(l.penalties).map((p) => ({ l, amount: Number(p.amount) || 0 })));
    const waived = released.flatMap((l) => inP(l.waivers).map((w) => ({ l, amount: Number(w.amount) || 0 })));
    const sumOf = (xs) => r2(xs.reduce((t, x) => t + x.amount, 0));
    const asks = released.flatMap((l) => (l.hardship || []).filter((h) => iso(h.date) <= to).map((h) => ({ l, h })));
    const answered = (h) => !!h.answeredOn && iso(h.answeredOn) <= to;
    const waiting = asks.filter((x) => !answered(x.h));
    const askedIn = asks.filter((x) => between(iso(x.h.date), from, to));
    const followed = late.filter((x) => inP(x.l.actions).length);
    const untouched = late.filter((x) => !doneTo(x.l).length);
    out.summary = [["Late accounts on the last day", late.length, "count"], ["Follow-ups logged in the period", acts.length, "count"],
      ["Late accounts followed up in the period", followed.length, "count"], ["Late accounts with nothing logged yet", untouched.length, "count"],
      ["Promises to pay made in the period", promises.length, "count"], ["Promises kept", count("Kept"), "count"], ["Promises broken", count("Broken"), "count"],
      ["Promises still open", count("Still open"), "count"], ["Penalties posted in the period", sumOf(posted), "peso"], ["Penalties waived in the period", sumOf(waived), "peso"],
      ["Requests for help received in the period", askedIn.length, "count"], ["Requests for help waiting on the last day", waiting.length, "count"]];
    out.tables.push({ title: "Follow-ups logged, by kind", columns: [["Kind", "text"], ["Entries", "count"], ["Accounts", "count"]],
      rows: KINDS.map(([k, label]) => { const m = acts.filter((x) => x.a.type === k); return [label, m.length, new Set(m.map((x) => x.l.ref)).size]; }).filter((r) => r[1]), totals: [1] });
    out.tables.push({ title: "Promises to pay made in the period", columns: [["Reference", "text"], ["Borrower", "text"], ["Made on", "date"], ["Promised for", "date"], ["Amount promised", "peso"], ["Paid since", "peso"], ["Outcome", "text"]],
      rows: promises.map((p) => [p.l.ref, p.l.name, iso(p.a.date), iso(p.a.promisedDate), p.asked, p.paid, p.outcome]), totals: [4, 5] });
    out.tables.push({ title: "Late accounts and their last follow-up, least followed first", columns: [["Reference", "text"], ["Borrower", "text"], ["Barangay", "text"], ["Days late", "count"], ["Last follow-up", "date"], ["Kind", "text"], ["In the period", "count"], ["Come back on", "date"]],
      rows: late.map((x) => { const last = doneTo(x.l)[0]; return { x, last }; })
        .sort((p, q) => (p.last ? 1 : 0) - (q.last ? 1 : 0) || q.x.days - p.x.days || p.x.l.ref.localeCompare(q.x.l.ref))
        .map(({ x, last }) => [x.l.ref, x.l.name, x.l.barangay, x.days, last ? iso(last.date) : "None yet", last ? (KINDS.find((k) => k[0] === last.type) || KINDS[4])[1] : "—", inP(x.l.actions).length, last && last.nextActionDate ? iso(last.nextActionDate) : "—"]) });
    const byLoan = new Map();
    for (const [key, xs] of [["posted", posted], ["waived", waived]]) for (const x of xs) { const e = byLoan.get(x.l.ref) || { l: x.l, posted: 0, waived: 0 }; e[key] += x.amount; byLoan.set(x.l.ref, e); }
    out.tables.push({ title: "Penalties posted and waived in the period", columns: [["Reference", "text"], ["Borrower", "text"], ["Posted", "peso"], ["Waived", "peso"]],
      rows: [...byLoan.values()].sort((a, b) => a.l.ref.localeCompare(b.l.ref)).map((e) => [e.l.ref, e.l.name, r2(e.posted), r2(e.waived)]), totals: [2, 3] });
    out.tables.push({ title: "Requests for help, received in the period or still waiting", columns: [["Reference", "text"], ["Borrower", "text"], ["Asked on", "date"], ["Help asked for", "text"], ["Answered on", "date"]],
      rows: asks.filter((x) => between(iso(x.h.date), from, to) || !answered(x.h)).sort((a, b) => iso(a.h.date).localeCompare(iso(b.h.date)) || a.l.ref.localeCompare(b.l.ref))
        .map((x) => [x.l.ref, x.l.name, iso(x.h.date), HELP[x.h.help] || "Something else", answered(x.h) ? iso(x.h.answeredOn) : "Waiting"]) });
    notes.push("Each follow-up, penalty, waiver and request counts on the date it was logged. A waiver is shown in the period it was made, not the period of the penalty it forgives.");
    notes.push("A promise is kept when the payments received from the day it was made reach the amount promised, broken when its date has passed without that, and still open until then.");
    notes.push("Penalties are the amounts officers posted; the weekly cap and grace days behind them are the system's defaults until the City confirms them. An answer to a request for help is a message only: it does not move a due date or stop a penalty.");
  }
  for (const t of out.tables) if (t.totals) t.totalRow = t.columns.map((c, i) => t.totals.includes(i) ? r2(t.rows.reduce((x, r) => x + (Number(r[i]) || 0), 0)) : i === 0 ? "Total" : "");
  if (!out.tables.some((t) => t.rows.length)) notes.unshift("No records match this period and these filters.");
  return out;
}

module.exports = { REPORT_TYPES, formalReport, daysPastDue, DEFINITIONS, snapshot, flows, monthly, change, explain, groups, statusBreakdown, monthLabel, addMonths, monthEnd };
