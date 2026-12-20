"use strict";
const test = require("node:test");
const assert = require("node:assert");
const R = require("../src/lib/reporting");

const sched = (start, n, amt) => Array.from({ length: n }, (_, i) => { const d = new Date(start + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + i + 1); return { dueDate: d.toISOString().slice(0, 10), amount: amt }; });
const A = { ref: "A", name: "Ana", barangay: "Narra", category: "Food", loaned: 6000, releasedOn: "2026-08-10", schedule: sched("2026-08-10", 6, 1000),
            payments: [{ date: "2026-09-09", amount: 1000 }, { date: "2026-10-20", amount: 1000 }] };
const B = { ref: "B", name: "Ben", barangay: "Narra", category: "Transport", loaned: 12000, releasedOn: "2026-10-05", schedule: sched("2026-10-05", 12, 1000),
            payments: [{ date: "2026-11-05", amount: 1000 }] };
const apps = [{ ref: "A", barangay: "Narra", category: "Food", status: "Active", amount: 6000, submitted: "2026-07-30" },
              { ref: "B", barangay: "Narra", category: "Transport", status: "Active", amount: 12000, submitted: "2026-09-28" },
              { ref: "C", barangay: "Cuyab", category: "Food", status: "Pending", amount: 5000, submitted: "2026-11-02" }];

test("snapshot: outstanding, overdue and repayment rate as of a date", () => {
  const s = R.snapshot([A, B], "2026-11-23");
  assert.strictEqual(s.outstandingPrincipal, 6000 - 2000 + 12000 - 1000);
  // A: due before 23 Nov = Sep, Oct, Nov 10 = 3000, paid 2000 -> overdue 1000. B: due before = Nov 5 1000, paid 1000.
  assert.deepStrictEqual(s.overdue, { count: 1, amount: 1000, refs: ["A"] });
  assert.strictEqual(s.repaymentRate, Math.round(3000 / 4000 * 10000) / 100);
  // On 1 Oct, A had paid its September instalment: nothing overdue.
  assert.strictEqual(R.snapshot([A, B], "2026-10-01").overdue.count, 0);
});

test("flows: by release, payment and due dates within the period", () => {
  const f = R.flows([A, B], apps, "2026-10-01", "2026-10-31");
  assert.deepStrictEqual([f.released.count, f.released.amount, f.released.average], [1, 12000, 12000]);
  assert.deepStrictEqual([f.collected.count, f.collected.amount, f.due], [1, 1000, 1000]);
  assert.strictEqual(f.collectionRate, 100);
  assert.strictEqual(R.flows([A, B], apps, "2026-11-01", "2026-11-30").received.count, 1);
});

test("monthly: labels with the year, the current month marked partial", () => {
  const m = R.monthly([A, B], apps, "2026-11-23", 4);
  assert.deepStrictEqual(m.map(x => x.label), ["Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026"]);
  assert.ok(m[3].partial && m[3].to === "2026-11-23" && m[2].to === "2026-10-31");
  const words = R.explain(m[3], m[2]).join(" ");
  assert.match(words, /Collections went up 0%|Collections were unchanged/);
  assert.match(words, /Nov 2026 is not over yet/);
});

test("change says it in words", () => {
  assert.strictEqual(R.change(1200, 1000, "peso").text, "up 20% (₱1,000 → ₱1,200)");
  assert.strictEqual(R.change(80, 85.5, "pct").text, "down 5.5 points (85.5% → 80%)");
  assert.strictEqual(R.change(3, null).dir, "none");
});

test("groups by barangay carry the sector mix; by category the barangay mix", () => {
  const g = R.groups([A, B], apps, "barangay", "2026-11-23");
  const narra = g.find(x => x.key === "Narra");
  assert.deepStrictEqual(narra.mix.map(x => x.name).sort(), ["Food", "Transport"]);
  assert.strictEqual(narra.overdueCount, 1);
  assert.strictEqual(narra.borrowers, 2);
  const c = R.groups([A, B], apps, "category", "2026-11-23");
  assert.strictEqual(c.find(x => x.key === "Food").mix[0].name, "Narra");
});

test("status breakdown: count, value and share", () => {
  const b = R.statusBreakdown(apps);
  assert.deepStrictEqual(b.rows[0], { status: "Active", count: 2, amount: 18000, refs: ["A", "B"], share: 66.67 });
  assert.strictEqual(b.value, 23000);
});

test("every definition the reports use is written down", () => {
  for (const t of ["Total disbursed", "Collection rate", "Repayment rate", "Outstanding principal", "Overdue account", "Average loan"])
    assert.ok(R.DEFINITIONS.some(([k]) => k === t), t);
});

test("formal reports: every type builds, totals add up, figures match the shared rules", () => {
  for (const [type] of R.REPORT_TYPES) {
    const rep = R.formalReport(type, { loans: [A, B], apps }, { from: "2026-08-01", to: "2026-11-23" });
    assert.ok(rep.title && rep.summary.length && rep.tables.length, type);
    for (const t of rep.tables) if (t.totalRow) t.totals.forEach(i => assert.strictEqual(t.totalRow[i], Math.round(t.rows.reduce((x, r) => x + (Number(r[i]) || 0), 0) * 100) / 100));
  }
  const od = R.formalReport("overdue", { loans: [A, B], apps }, { from: "2026-11-01", to: "2026-11-23" });
  assert.deepStrictEqual(od.tables[0].rows[0].slice(0, 6), ["A", "Ana", "Narra", 1000, 13, "2026-10-20"]);
  const pf = R.formalReport("portfolio", { loans: [A, B], apps }, { from: "2026-11-01", to: "2026-11-23" });
  assert.strictEqual(pf.summary.find(x => x[0] === "Outstanding principal")[1], R.snapshot([A, B], "2026-11-23").outstandingPrincipal);
  const empty = R.formalReport("disbursement", { loans: [A, B], apps }, { from: "2025-01-01", to: "2025-01-31" });
  assert.match(empty.notes[0], /No records match/);
});

test("days past due counts from the oldest unpaid instalment", () => {
  assert.strictEqual(R.daysPastDue(A, "2026-11-23"), 13);   // Nov 10 instalment unpaid (Sep and Oct paid)
  assert.strictEqual(R.daysPastDue(B, "2026-11-23"), 0);
});
