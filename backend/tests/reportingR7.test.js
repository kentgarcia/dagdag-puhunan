"use strict";
// R7: two reports built from the records the system already keeps: portfolio at risk, and the application pipeline.
// Portfolio at risk reconciles with the aging buckets Insights draws (R7-A2); the screen, the CSV and the print all come from formalReport,
// so one definition serves all three. The reporting layer lives in two copies (the API's and the page's); a test keeps the new code equal.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const R = require("../src/lib/reporting");
const I = require("../src/lib/insights");

const ROOT = path.join(__dirname, "..", "..");
const LIB = fs.readFileSync(path.join(ROOT, "backend/src/lib/reporting.js"), "utf8");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");

const sched = (start, n, amt) => Array.from({ length: n }, (_, i) => { const d = new Date(start + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + i + 1); return { dueDate: d.toISOString().slice(0, 10), amount: amt }; });
/** A loan of `n` x 1,000 released on `releasedOn`; paid: how many instalments were paid on their due date. */
const loan = (ref, releasedOn, paid, o = {}) => {
  const schedule = sched(releasedOn, o.n || 6, 1000);
  return { ref, name: o.name || `Borrower ${ref}`, barangay: o.barangay || "Narra", category: "Food", loaned: (o.n || 6) * 1000, releasedOn, schedule,
           payments: schedule.slice(0, paid).map((s) => ({ date: s.dueDate, amount: s.amount })), ...(o.extra || {}) };
};
const TO = "2026-12-22", PER = { from: "2026-12-01", to: TO }, PREV = { from: "2026-11-01", to: "2026-11-30" };
// Days late on 2026-12-22: the oldest unpaid instalment's due date is the 1st of a month after release + paid instalments.
const book = [
  loan("CUR", "2026-12-01", 0),                       // first instalment due 2027-01-01: not late
  loan("L10", "2026-10-12", 1),                       // unpaid from 2026-12-12: 10 days late
  loan("L30", "2026-10-22", 1),                       // 2026-11-22 paid; 2026-12-22 due today: 0 late. (checked below)
  loan("L45", "2026-09-07", 2),                       // unpaid from 2026-11-07: 45 days late
  loan("L75", "2026-08-08", 1),                       // unpaid from 2026-10-08: 75 days late
  loan("L120", "2026-06-20", 0),                      // unpaid from 2026-07-20: 155 days late
  loan("DONE", "2026-03-01", 6),                      // closed
  loan("LATE", "2027-01-05", 0),                      // not released yet on the report date
];

test("R7 the Portfolio at Risk report: buckets, thresholds and the loans listed", () => {
  const rep = R.formalReport("par", { loans: book, apps: [] }, PER);
  const sum = Object.fromEntries(rep.summary.map(([k, v]) => [k, v]));
  const total = sum["Outstanding principal"];
  const buckets = rep.tables[0].rows;
  assert.deepStrictEqual(buckets.map((b) => b[0]), ["Current (not late)", "1–30 days late", "31–60 days late", "61–90 days late", "91 days late and over"]);
  assert.strictEqual(buckets.reduce((t, b) => t + b[2], 0), total, "the buckets add up to what is owed");
  assert.strictEqual(buckets.reduce((t, b) => t + b[1], 0), sum["Open loans"]);
  assert.strictEqual(sum["Open loans"], 6, "seven are released by the report date and one of them is repaid; the eighth is not released yet");
  assert.strictEqual(sum["At risk: late 1 day or more"], buckets.slice(1).reduce((t, b) => t + b[2], 0), "PAR 1 is every late bucket");
  assert.strictEqual(sum["At risk: more than 30 days late"], buckets.slice(2).reduce((t, b) => t + b[2], 0), "PAR 30 starts at the 31-day bucket");
  assert.strictEqual(sum["At risk: more than 60 days late"], buckets.slice(3).reduce((t, b) => t + b[2], 0));
  assert.strictEqual(sum["At risk: more than 90 days late"], buckets[4][2]);
  assert.strictEqual(sum["Share of outstanding (PAR 30)"], Math.round(sum["At risk: more than 30 days late"] / total * 10000) / 100);
  // the listed loans: late ones only, longest first, each with what is owed
  const listed = rep.tables[1].rows;
  assert.deepStrictEqual(listed.map((r) => r[0]), ["L120", "L75", "L45", "L10"].filter((r) => listed.some((x) => x[0] === r)));
  assert.ok(listed.every((r, i) => i === 0 || listed[i - 1][3] >= r[3]), "longest first");
  assert.ok(!rep.tables[1].rows.some((r) => ["DONE", "LATE", "CUR"].includes(r[0])), "a closed loan, an unreleased one and a current one are not at risk");
  assert.match(rep.notes.join(" "), /Principal only/);
});

test("R7-A2 portfolio at risk reconciles with the aging buckets in Insights to the peso", () => {
  const rep = R.formalReport("par", { loans: book, apps: [] }, PER);
  const ins = I.programInsights({ loans: book, apps: [], today: TO }, PER, PREV);
  assert.strictEqual(ins.aging.length, 4);
  const parBuckets = rep.tables[0].rows;
  ins.aging.forEach((b, i) => {
    assert.strictEqual(b.balance, parBuckets[i + 1][2], `${b.label}: the principal in the bucket`);
    assert.strictEqual(b.count, parBuckets[i + 1][1], `${b.label}: the number of loans`);
  });
  assert.strictEqual(ins.overdueBalance, rep.summary.find(([k]) => k === "At risk: late 1 day or more")[1], "everything late, in both");
  assert.strictEqual(rep.summary.find(([k]) => k === "Outstanding principal")[1], R.snapshot(book, TO).outstandingPrincipal, "and the total is the portfolio's");
});

test("R7 portfolio at risk is a figure of its date: a payment made later does not change an earlier day", () => {
  const before = R.formalReport("par", { loans: book, apps: [] }, { from: "2026-11-01", to: "2026-11-30" });
  const paidLater = book.map((l) => l.ref === "L120" ? { ...l, payments: [...l.payments, { date: "2026-12-10", amount: 3000 }] } : l);
  assert.deepStrictEqual(R.formalReport("par", { loans: paidLater, apps: [] }, { from: "2026-11-01", to: "2026-11-30" }).tables[0].rows, before.tables[0].rows, "a closed month reads the same");
  const now = R.formalReport("par", { loans: paidLater, apps: [] }, PER).tables[0].rows, was = R.formalReport("par", { loans: book, apps: [] }, PER).tables[0].rows;
  assert.notDeepStrictEqual(now, was, "while the day of the payment does");
  assert.deepStrictEqual(R.formalReport("par", { loans: [], apps: [] }, PER).summary.slice(0, 2), [["Open loans", 0, "count"], ["Outstanding principal", 0, "peso"]]);
  assert.strictEqual(R.formalReport("par", { loans: [], apps: [] }, PER).summary[3][1], 0, "no division by zero");
});

const A = (ref, status, o = {}) => ({ ref, name: ref, barangay: "Narra", category: "Food", status, amount: 5000, submitted: "2026-12-05", ...o });

test("R7 the Application Pipeline report: how far applications got, why they were rejected, approval by barangay", () => {
  const apps = [A("1", "Pending"), A("2", "Under Verification"), A("3", "Under CI"), A("4", "Approved"), A("5", "Released"), A("6", "Active"),
    A("7", "Rejected", { remarks: "Incomplete supporting documents — the barangay clearance was missing" }), A("8", "Rejected", { remarks: "Incomplete supporting documents" }),
    A("9", "Rejected", { remarks: "Did not pass the credit investigation" }), A("10", "Rejected", { remarks: "The shop closed last month" }), A("11", "Rejected"),
    A("12", "Pending", { barangay: "Cuyab" }), A("13", "Approved", { barangay: "Cuyab", submitted: "2026-11-02" }), A("14", "Rejected", { barangay: "Cuyab", remarks: "Applicant withdrew the request", submitted: "2026-12-30" })];
  const rep = R.formalReport("pipeline", { loans: [], apps }, PER);
  const sum = Object.fromEntries(rep.summary.map(([k, v]) => [k, v]));
  assert.strictEqual(sum["Applications received"], 12, "two are outside the period");
  assert.strictEqual(sum["Approved or released"], 3);
  assert.strictEqual(sum["Rejected"], 5);
  assert.strictEqual(sum["Still open"], 4);
  assert.strictEqual(sum["Approval rate (decided applications)"], 37.5, "3 of the 8 decided");
  const stages = rep.tables[0].rows;
  assert.deepStrictEqual(stages.map((r) => [r[0], r[1]]), [["Received", 12], ["Reached the credit investigation", 4], ["Approved", 3], ["Released", 2]]);
  assert.strictEqual(stages[1][2], 33.33); assert.strictEqual(stages[1][3], 33.33); assert.strictEqual(stages[3][3], 66.67, "of those approved, two thirds were released");
  assert.strictEqual(stages[0][3], null, "nothing comes before the first stage");
  const why = Object.fromEntries(rep.tables[1].rows.map((r) => [r[0], r[1]]));
  assert.deepStrictEqual(why, { "Incomplete supporting documents": 2, "Did not pass the credit investigation": 1, "Other (written note)": 1, "No reason recorded": 1 }, "a note after the reason still counts under the reason");
  assert.strictEqual(rep.tables[1].rows[0][0], "Incomplete supporting documents", "the most common first");
  assert.strictEqual(rep.tables[1].totalRow[1], 5);
  const by = Object.fromEntries(rep.tables[2].rows.map((r) => [r[0], r.slice(1)]));
  assert.deepStrictEqual(by.Narra, [11, 3, 5, 37.5]);
  assert.deepStrictEqual(by.Cuyab, [1, 0, 0, null], "two Cuyab applications are outside the period; the one inside is still open, so there is nothing decided to rate");
  assert.match(rep.notes.join(" "), /rejected after the credit investigation and one rejected at verification look the same/);
  const empty = R.formalReport("pipeline", { loans: [], apps: [] }, PER);
  assert.strictEqual(empty.summary[4][1], null, "no approval rate without decided applications");
  assert.match(empty.notes[0], /No records match/);
});

test("R7 every report type, new and old, builds with the same shape and a definition for its figures", () => {
  assert.deepStrictEqual(R.REPORT_TYPES.map((t) => t[0]), ["portfolio", "disbursement", "collection", "overdue", "barangay", "sector", "applications", "par", "pipeline", "collections"]);
  for (const [type] of R.REPORT_TYPES) {
    const rep = R.formalReport(type, { loans: book, apps: [A("1", "Pending")] }, PER);
    assert.ok(rep.title && rep.purpose && rep.summary.length && rep.tables.length, type);
    for (const t of rep.tables) for (const row of t.rows) assert.strictEqual(row.length, t.columns.length, `${type} › ${t.title}`);
  }
  const names = R.DEFINITIONS.map((d) => d[0]);
  assert.ok(names.includes("Portfolio at risk (PAR)") && names.includes("Approval rate"));
});

test("R7 the page carries the same reports code as the API", () => {
  // the page's copy sits inside an IIFE, so every line of it is indented two spaces more
  const cut = (src, strip) => {
    const a = src.indexOf('} else if (type === "par") {'), b = src.indexOf("for (const t of out.tables) if (t.totals) t.totalRow");
    assert.ok(a > 0 && b > a);
    return src.slice(a, b).split("\n").map((l) => (strip ? l.replace(/^ {2}/, "") : l)).join("\n").trim();
  };
  const api = cut(LIB, false), ui = cut(JSX, true);
  assert.strictEqual(ui.replace(/\n\} *$/, ""), api.replace(/\n\} *$/, ""), "edit both copies together");
  for (const row of ['["par", "Portfolio at Risk Report"', '["pipeline", "Application Pipeline Report"', '["Portfolio at risk (PAR)"', '["Approval rate"']) {
    assert.ok(LIB.includes(row) && JSX.includes(row), row);
  }
  assert.match(JSX, /par:\["alert","red"\], pipeline:\["clock","blue"\], collections:\["handshake","green"\]/, "each report has a card with an icon");
});

test("R7 Kausap makes the new reports when asked for them by name, and 'portfolio' alone still means the portfolio report", () => {
  const K = require("../src/lib/kausap");
  const CTX = { today: "2026-12-22", user: { role: "lgu_admin" }, loans: [], apps: [] };
  const nav = (q) => { const r = K.answer(q, { ...CTX }); return r.actions && r.actions[0] && r.actions[0].nav && r.actions[0].nav[1] && r.actions[0].nav[1].type; };
  assert.strictEqual(nav("make the portfolio at risk report"), "par");
  assert.strictEqual(nav("gumawa ng portfolio at risk report"), "par");
  assert.strictEqual(nav("make the application pipeline report for this month"), "pipeline");
  assert.strictEqual(nav("make a report on rejected applications"), "pipeline");
  assert.strictEqual(nav("make the portfolio report"), "portfolio");
  assert.strictEqual(nav("make the overdue report"), "overdue");
  assert.ok(JSX.includes('const REP = [[/at risk|\\bpar\\b|portfolio at risk/, "par"], [/pipeline|funnel|reject|tinanggihan/, "pipeline"], [/follow[- ]?ups?|promises?|pangako|collections and/, "collections"], [/portfolio/, "portfolio"],'), "the page's copy of Kausap says the same");
});

test("R7 the edges: a loan 1, 30, 31, 60, 61, 90 and 91 days late lands in the bucket the aging view would put it in", () => {
  const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
  const days = [1, 30, 31, 60, 61, 90, 91];
  // one instalment of 1,000 due `n` days before the report date, nothing paid: late by exactly n days
  const edge = days.map((n) => ({ ref: `E${n}`, name: `E${n}`, barangay: "Narra", category: "Food", loaned: 1000, releasedOn: addDays(TO, -n - 30),
    schedule: [{ dueDate: addDays(TO, -n), amount: 1000 }], payments: [] }));
  const rep = R.formalReport("par", { loans: edge, apps: [] }, PER);
  const rows = rep.tables[0].rows, sum = Object.fromEntries(rep.summary.map(([k, v]) => [k, v]));
  assert.deepStrictEqual(rows.map((r) => r[1]), [0, 2, 2, 2, 1], "1 and 30 | 31 and 60 | 61 and 90 | 91");
  assert.strictEqual(sum["At risk: late 1 day or more"], 7000, "PAR 1 counts a loan one day late");
  assert.strictEqual(sum["At risk: more than 30 days late"], 5000, "PAR 30 leaves out the loan that is 30 days late and takes the one at 31");
  assert.strictEqual(sum["At risk: more than 60 days late"], 3000);
  assert.strictEqual(sum["At risk: more than 90 days late"], 1000);
  // and the aging view in Insights agrees on every edge
  const ins = I.programInsights({ loans: edge, apps: [], today: TO }, PER, PREV);
  assert.deepStrictEqual(ins.aging.map((b) => b.count), rows.slice(1).map((r) => r[1]));
  assert.deepStrictEqual(ins.aging.map((b) => b.balance), rows.slice(1).map((r) => r[2]));
});
