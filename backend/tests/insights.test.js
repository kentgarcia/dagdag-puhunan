"use strict";
// R4 · the insight engine: each rule with its threshold, the small-sample guard, and the wording rules.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const I = require("../src/lib/insights");
const R = require("../src/lib/reporting");
const ROOT = path.join(__dirname, "..", "..");
const BLOCK = /\/\/ <program-insights>[\s\S]*?\/\/ <\/program-insights>/;

test("R4 the front end carries the same insights code as the API, byte for byte", () => {
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/insights.js"), "utf8").match(BLOCK);
  const ui = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8").match(BLOCK);
  assert.ok(api && ui);
  assert.equal(ui[0], api[0], "edit both copies together");
});

const TODAY = "2026-11-23";
const PER = { from: "2026-10-24", to: "2026-11-23" }, PREV = { from: "2026-09-23", to: "2026-10-23" };
const sched = (start, n, amt) => Array.from({ length: n }, (_, i) => { const d = new Date(start + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + i + 1); return { dueDate: d.toISOString().slice(0, 10), amount: amt }; });
// A loan of 6 x 1,000. paid: how many instalments are paid on their due date; late: [[index, daysLate]] paid late.
const mk = (ref, o = {}) => {
  const releasedOn = o.releasedOn || "2026-06-01", schedule = o.schedule || sched(releasedOn, 6, 1000);
  const payments = o.payments || schedule.slice(0, o.paid ?? 0).map((s, i) => {
    const late = (o.late || []).find((x) => x[0] === i);
    return { date: late ? new Date(Date.parse(s.dueDate) + late[1] * 86400000).toISOString().slice(0, 10) : s.dueDate, amount: s.amount };
  });
  return { ref, name: o.name || `Borrower ${ref}`, barangay: o.barangay || "Narra", category: o.category || "Food", officer: o.officer || "Ana", loaned: 6000, releasedOn, schedule, payments, ...(o.ci ? { ci: o.ci } : {}) };
};
const apps = (loans, extra = []) => [...loans.map((l) => ({ ref: l.ref, barangay: l.barangay, category: l.category, status: "Active", amount: 6000, submitted: "2026-05-20" })), ...extra];

test("R4 instalments: on time, paid late, still unpaid, not yet due, and one payment covering several", () => {
  const l = mk("A", { paid: 0, payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-11", amount: 1000 }] });
  const x = I.insInstalments(l, "2026-10-10");
  assert.deepStrictEqual(x.slice(0, 5).map((r) => [r.state, r.daysLate, r.open]), [["on_time", 0, false], ["late", 10, false], ["late", 39, true], ["late", 9, true], ["pending", 0, false]]);
  assert.strictEqual(x[5].state, "pending");
  const big = mk("B", { payments: [{ date: "2026-06-15", amount: 3000 }] });
  assert.deepStrictEqual(I.insInstalments(big, "2026-10-10").slice(0, 3).map((r) => r.state), ["on_time", "on_time", "on_time"], "paid ahead is on time");
  assert.strictEqual(I.insInstalments(big, "2026-10-10")[3].state, "late");
  // as of an earlier date the later payment does not exist yet
  assert.strictEqual(I.insInstalments(l, "2026-08-20")[1].daysLate, 10);
  assert.strictEqual(I.insInstalments(l, "2026-08-05")[1].state, "late", "unpaid on 5 Aug: the August instalment (due the 1st) is 4 days late");
});

test("R4 roll rates: current loans that slipped, and 1-30 day loans that caught up or got worse", () => {
  const loans = [];
  for (let i = 0; i < 9; i++) loans.push(mk(`C${i}`, { paid: 5 }));                       // current at both dates
  for (let i = 0; i < 3; i++) loans.push(mk(`S${i}`, { paid: 4 }));                       // paid to October, missed November
  loans.push(mk("U1", { paid: 3, payments: sched("2026-06-01", 3, 1000).map((s) => ({ date: s.dueDate, amount: 1000 })).concat([{ date: "2026-11-02", amount: 2000 }]) })); // 1-30 late on 23 Oct, caught up
  loans.push(mk("W1", { paid: 3 }));                                                       // missed October and November
  loans.push(mk("DONE", { releasedOn: "2026-02-01", paid: 6 }));                           // paid off in August: nothing owing, so not "current"
  const r = I.insRoll(loans, PREV.to, PER.to);
  assert.deepStrictEqual([r.current.n, r.current.slipped, r.current.within30, r.current.beyond30], [12, 3, 3, 0]);
  assert.strictEqual(r.current.rate, 25);
  assert.deepStrictEqual([r.late.n, r.late.cured, r.late.worse, r.late.same], [2, 1, 1, 0]);
  assert.deepStrictEqual(r.current.refs.sort(), ["S0", "S1", "S2"]);
  assert.strictEqual(I.insRoll([], PREV.to, PER.to).current.rate, null);
  assert.strictEqual(I.insRoll([mk("N", { releasedOn: "2026-11-10", schedule: sched("2026-11-10", 6, 1000) })], PREV.to, PER.to).current.n, 0, "not released yet on the start date");
});

test("R4 cure rate and the middle time to cure", () => {
  const start = "2026-10-24";
  const mkLate = (ref, payDate) => mk(ref, { payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }, ...(payDate ? [{ date: payDate, amount: 1000 }, { date: payDate, amount: 1000 }] : [])] });
  const loans = [mkLate("X1", "2026-11-03"), mkLate("X2", "2026-11-05"), mkLate("X5", "2026-11-23"), mkLate("X3", null), mkLate("X4", null), mk("OK", { paid: 5 })];
  const c = I.insCure(loans, PER.to, 30);
  assert.strictEqual(c.start, "2026-10-24");
  assert.deepStrictEqual([c.n, c.cured, c.rate], [5, 3, 60]);
  assert.strictEqual(c.medianDays, 12, "10, 12 and 30 days: the middle is 12 (the average would be 17.3)");
  assert.strictEqual(I.insCure([loans[0], loans[1]], PER.to, 30).medianDays, 11, "an even count takes the mean of the two middle ones");
  assert.deepStrictEqual(c.refs.sort(), ["X3", "X4"]);
  assert.strictEqual(start, c.start);
});

test("R4 cohorts: months are merged until each group has enough loans, and are compared at the same age", () => {
  const loans = [];
  const batch = (month, n, lateEach) => { for (let i = 0; i < n; i++) loans.push(mk(`${month}-${i}`, { releasedOn: `${month}-10`, schedule: sched(`${month}-10`, 6, 1000), paid: 0, payments: sched(`${month}-10`, 3, 1000).map((s, k) => ({ date: lateEach && i < lateEach && k === 0 ? new Date(Date.parse(s.dueDate) + 9 * 86400000).toISOString().slice(0, 10) : s.dueDate, amount: 1000 })) })); };
  batch("2026-03", 6, 0); batch("2026-04", 6, 0); batch("2026-05", 6, 0); batch("2026-06", 6, 5);
  const c = I.insCohorts(loans, TODAY);
  assert.deepStrictEqual(c.cohorts.map((x) => x.loans), [12, 12], "four months of 6 loans become two groups of 12: newest first");
  assert.match(c.cohorts[0].label, /May 2026 to Jun 2026/);
  assert.strictEqual(c.enough, true);
  assert.deepStrictEqual([c.cohorts[0].late, c.cohorts[0].instalments, c.cohorts[0].lateShare], [5, 36, 13.9]);
  assert.strictEqual(c.older.lateShare, 0);
  assert.strictEqual(c.gap, 13.9);
  // a short remainder joins the oldest group
  const more = loans.concat(Array.from({ length: 3 }, (_, i) => mk(`E${i}`, { releasedOn: "2026-02-10", schedule: sched("2026-02-10", 6, 1000), paid: 3 })));
  const c2 = I.insCohorts(more, TODAY);
  assert.deepStrictEqual(c2.cohorts.map((x) => x.loans), [12, 15]);
  // too few for two groups: nothing is compared
  const few = I.insCohorts(loans.slice(0, 15), TODAY);
  assert.strictEqual(few.enough, false); assert.strictEqual(few.gap, null);
});

test("R4 payment behaviour: share paid on or before the due date, and days late", () => {
  const loans = [mk("A", { paid: 5 }), mk("B", { paid: 5, late: [[4, 6]] }), mk("C", { paid: 3 })];
  const b = I.insBehaviour(loans, "2026-10-24", "2026-11-23");   // only the November instalment (due 1 Nov) falls in the window
  assert.deepStrictEqual([b.n, b.onTime, b.late], [3, 1, 2]);
  assert.strictEqual(b.rate, 33.3);
  assert.strictEqual(b.avgDaysLate, 14, "B paid 6 days late, C is still unpaid 22 days after the due date: (6 + 22) / 2");
});

// ── the full engine on a book ─────────────────────────────────────────────────────────────────
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const run = (loans, extraApps = [], today = TODAY) => I.programInsights({ loans, apps: apps(loans, extraApps), today }, PER, PREV, apps(loans, extraApps));
const find = (r, id) => r.insights.find((x) => x.id === id);

test("R4 collections: behind what fell due names the segment behind it, and only one with enough loans", () => {
  const loans = [...many(14, (i) => mk(`P${i}`, { barangay: "Pacita", paid: 4 })), ...many(10, (i) => mk(`N${i}`, { barangay: "Narra", paid: 5 }))];
  const r = run(loans), c = find(r, "collections");
  assert.strictEqual(c.level, "attention");
  assert.match(c.evidence, /collected against/);
  assert.deepStrictEqual(c.drivers.map((d) => [d.dim, d.key, d.share, d.loans, d.of]), [["barangay", "Pacita", 100, 14, 24]], "one value for everyone (Food, Ana, Q2) names nothing");
  assert.strictEqual(c.sure.level, "enough");
  assert.match(c.compare, /Previous period/);
  assert.ok(c.link && c.owner);
  // the same shortfall in a barangay of 9 loans is never named
  const small = [...many(9, (i) => mk(`P${i}`, { barangay: "Pacita", paid: 4 })), ...many(15, (i) => mk(`N${i}`, { barangay: "Narra", paid: 5 }))];
  const s = find(run(small), "collections");
  assert.deepStrictEqual(s.drivers, []);
  assert.match(s.driverNote, /10 or more loans/);
  // everyone paid: steady, nothing to drive
  const ok = find(run(many(12, (i) => mk(`K${i}`, { paid: 5 }))), "collections");
  assert.strictEqual(ok.level, "steady");
  assert.deepStrictEqual(ok.drivers, []);
});

test("R4 aging: a loan more than 90 days past due is flagged, with an exact count", () => {
  const stuck = mk("OLD", { paid: 1 });       // unpaid since the 1 Aug instalment: 114 days
  const r = run([stuck, ...many(11, (i) => mk(`K${i}`, { paid: 5 }))]), a = find(r, "aging");
  assert.strictEqual(a.level, "attention");
  assert.strictEqual(a.sure.level, "exact");
  assert.deepStrictEqual(a.link.filter.refs, ["OLD"]);
  assert.match(a.title, /1 loan is more than 90 days past due/);
  assert.strictEqual(find(run(many(12, (i) => mk(`K${i}`, { paid: 5 }))), "aging"), undefined);
});

test("R4 release: approved loans waiting, against what is expected to come in", () => {
  const loans = many(12, (i) => mk(`K${i}`, { paid: 5 }));
  const wait = [{ ref: "W1", status: "Approved", amount: 20000, submitted: "2026-11-01", barangay: "Narra", category: "Food" }, { ref: "W2", status: "Approved", amount: 10000, submitted: "2026-11-13", barangay: "Narra", category: "Food" }];
  const x = find(run(loans, wait), "release");
  assert.strictEqual(x.level, "waiting");
  assert.match(x.evidence, /₱30,000 approved across 2 loans; these borrowers applied 10 to 22 days ago/);
  assert.match(x.evidence, /Next month's expected collections are about ₱12,000 \(an estimate\), so releasing all 2 would use 250% of the high estimate\./);
  assert.match(x.compare, /no approval date/i);
  assert.strictEqual(x.sure.level, "exact");
  assert.strictEqual(find(run(loans), "release"), undefined);
});

test("R4 overdue: a rise is a watch; one or two loans in a small book is not called a trend", () => {
  const slip = (n) => many(n, (i) => mk(`S${i}`, { paid: 4 }));  // paid to October, missed November: late now, current on 23 Oct
  const fine = many(40, (i) => mk(`K${i}`, { paid: 5 }));
  const big = find(run([...slip(20), ...fine]), "overdue");
  assert.strictEqual(big.level, "watch");
  assert.match(big.title, /rose from 0 to 20/);
  assert.match(big.compare, /0 on .* 20 on /);
  assert.strictEqual(big.sure.level, "enough");
  const tiny = find(run([...slip(2), ...fine]), "overdue");
  assert.strictEqual(tiny.level, "info", "2 loans in a book of 42");
  assert.strictEqual(tiny.sure.level, "small");
  assert.match(tiny.sure.text, /Small numbers/);
  assert.match(tiny.implication, /no pattern/);
  assert.deepStrictEqual(tiny.drivers, [], "two loans moved: nothing is named");
  assert.match(tiny.driverNote, /Only 2 loans made up this change/);
  // the same move of 2 loans in a book of 120 is still named, as the book is large enough
  const large = find(run([...slip(3), ...many(117, (i) => mk(`K${i}`, { paid: 5 }))]), "overdue");
  assert.strictEqual(large.level, "watch");
  // caught up: steady
  const caught = mk("C1", { payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }, { date: "2026-11-05", amount: 2000 }] });
  const ok = find(run([...many(12, (i) => mk(`K${i}`, { paid: 5 })), caught]), "overdue");
  assert.ok(!ok || ok.level !== "watch");
});

test("R4 roll rates: a high slip rate with enough loans is a watch; below the size it is only information", () => {
  const cur = (n) => many(n, (i) => mk(`C${i}`, { paid: 5 }));
  const slip = (n) => many(n, (i) => mk(`S${i}`, { paid: 4 }));
  const hi = find(run([...slip(5), ...cur(15)]), "roll");
  assert.strictEqual(hi.level, "watch");                      // 5 of 20 = 25%
  assert.match(hi.evidence, /5 of 20 loans that were current on/);
  assert.deepStrictEqual(hi.link.filter.refs.sort(), ["S0", "S1", "S2", "S3", "S4"]);
  const few = find(run([...slip(2), ...cur(5)]), "roll");     // 2 of 7: a high % of a handful
  assert.strictEqual(few.level, "info");
  assert.strictEqual(few.sure.level, "small");
  const none = find(run(cur(12)), "roll");
  assert.strictEqual(none.level, "steady");
  assert.match(none.implication, /No loan slipped/);
});

test("R4 cure: a low cure rate with enough loans is an attention; a small group is not judged", () => {
  const stuckLoans = (n) => many(n, (i) => mk(`X${i}`, { payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }] }));
  const fixed = (n) => many(n, (i) => mk(`F${i}`, { payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }, { date: "2026-11-05", amount: 2000 }] }));
  const low = find(run([...stuckLoans(9), ...fixed(3)]), "cure");        // 3 of 12 = 25%
  assert.strictEqual(low.level, "attention");
  assert.match(low.evidence, /3 of 12 loans that were overdue on October 24, 2026 are current on November 23, 2026 \(25%\)/);
  const small = find(run([...stuckLoans(6), ...fixed(1)]), "cure");      // 1 of 7: too few to judge
  assert.strictEqual(small.level, "steady");
  assert.strictEqual(small.sure.level, "small");
  const good = find(run([...stuckLoans(2), ...fixed(10)]), "cure");
  assert.strictEqual(good.level, "steady");
});

test("R4 cohorts: newer loans slower than older ones, only with enough loans in each group", () => {
  const batch = (month, n, lateEach) => many(n, (i) => mk(`${month}-${i}`, { releasedOn: `${month}-10`, schedule: sched(`${month}-10`, 6, 1000), payments: sched(`${month}-10`, 3, 1000).map((s, k) => ({ date: lateEach && i < lateEach && k === 0 ? insAddDays(s.dueDate, 9) : s.dueDate, amount: 1000 })) }));
  const insAddDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const worse = find(run([...batch("2026-03", 12, 0), ...batch("2026-05", 12, 8)]), "cohorts");
  assert.strictEqual(worse.level, "watch");
  assert.match(worse.title, /Newer loans are paying/);
  assert.match(worse.short, /\(8 of 36\)/);
  assert.match(worse.compare, /Gap: \+22\.2 points/);
  const same = find(run([...batch("2026-03", 12, 1), ...batch("2026-05", 12, 1)]), "cohorts");
  assert.strictEqual(same.level, "steady");
  const few = find(run([...batch("2026-03", 4, 0), ...batch("2026-05", 4, 4)]), "cohorts");
  assert.strictEqual(few.level, "steady");
  assert.match(few.title, /Too few/);
  assert.doesNotMatch(few.compare, /Gap/);
});

test("R4 payment behaviour: a 10-point drop with enough instalments each time", () => {
  // previous window 24 Sep - 23 Oct: the 1 Oct instalment; this window: 1 Nov
  const loans = many(20, (i) => mk(`B${i}`, { paid: 5, late: i < 12 ? [[4, 7]] : [] }));   // Oct all on time, Nov 12 of 20 late
  const b = find(run(loans), "behaviour");
  assert.strictEqual(b.level, "watch");
  assert.match(b.evidence, /8 of 20 instalments due .* were paid on or before the due date \(40%\); 12 were late/);
  assert.match(b.compare, /Previous period: 20 of 20 \(100%\)/);
  const steady = find(run(many(20, (i) => mk(`B${i}`, { paid: 5 }))), "behaviour");
  assert.strictEqual(steady.level, "steady");
  const tinyDrop = find(run(many(6, (i) => mk(`B${i}`, { paid: 5, late: i < 4 ? [[4, 7]] : [] }))), "behaviour");
  assert.strictEqual(tinyDrop.level, "steady", "6 instalments is not enough to call a drop");
});

test("R4 demand, repayment and concentration", () => {
  const loans = many(12, (i) => mk(`K${i}`, { paid: 5 }));
  const mkApp = (n, date) => many(n, (i) => ({ ref: `A${date}${i}`, barangay: "Narra", category: "Food", status: "Pending", amount: 5000, submitted: date }));
  const up = find(run(loans, [...mkApp(9, "2026-11-10"), ...mkApp(4, "2026-10-10")]), "demand");
  assert.strictEqual(up.level, "info");
  assert.match(up.title, /rose from 4 to 9/);
  assert.strictEqual(find(run(loans, [...mkApp(5, "2026-11-10"), ...mkApp(4, "2026-10-10")]), "demand"), undefined, "a move of 1 is within normal variation");
  // repayment falls by more than a point
  const rep = find(run([...many(10, (i) => mk(`G${i}`, { paid: 5 })), ...many(10, (i) => mk(`H${i}`, { paid: 4 }))]), "repayment");
  assert.ok(rep, "repayment insight present when both dates have a rate");
  // concentration: one barangay holds more than 40% of what is outstanding
  const conc = find(run([...many(15, (i) => mk(`P${i}`, { barangay: "Pacita", paid: 5 })), ...many(5, (i) => mk(`N${i}`, { barangay: "Narra", paid: 5 })), ...many(5, (i) => mk(`M${i}`, { barangay: "Maharlika", paid: 5 }))]), "concentration-barangay");
  assert.strictEqual(conc.level, "watch");
  assert.match(conc.title, /Pacita holds 60%/);
  assert.strictEqual(find(run(many(12, (i) => mk(`K${i}`, { barangay: ["A", "B", "C"][i % 3], paid: 5 }))), "concentration-barangay"), undefined);
});

test("R4 calibration: nothing below 30 loans with a known outcome, only how many more are needed", () => {
  // a "bad" loan paid its first three on time, then settled the October instalment on 15 November: 45 days late
  const book = (n, band, late) => many(n, (i) => mk(`${band}${i}`, i < late
    ? { ci: band, payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }, { date: "2026-11-15", amount: 1000 }] }
    : { ci: band, paid: 5 }));
  const few = I.insCalibration([...book(10, "Recommended", 1), ...book(10, "Not Recommended", 6)], TODAY);
  assert.strictEqual(few.enough, false);
  assert.deepStrictEqual([few.have, few.need], [20, 10]);
  assert.strictEqual(few.bands, undefined, "no band rates below the minimum");
  const ok = I.insCalibration([...book(25, "Recommended", 3), ...book(15, "Not Recommended", 9)], TODAY);
  assert.strictEqual(ok.enough, true);
  assert.deepStrictEqual(ok.bands.map((b) => [b.band, b.loans, b.bad, b.share, b.small]), [["Recommended", 25, 3, 12, false], ["Not Recommended", 15, 9, 60, false]]);
  assert.strictEqual(I.insCalibration([...book(25, "Recommended", 3), ...book(5, "Neutral", 2)], TODAY).bands.find((b) => b.band === "Neutral").small, true, "a band of 5 loans is marked small");
  // a loan with no instalment due yet has no outcome
  const fresh = mk("F", { ci: "Recommended", releasedOn: "2026-11-10", schedule: sched("2026-11-10", 6, 1000), paid: 0 });
  assert.strictEqual(I.insCalibration([fresh, ...book(29, "Recommended", 0)], TODAY).enough, false);
  // the engine carries it through
  assert.strictEqual(run(book(12, "Recommended", 0)).calibration.enough, false);
});

test("R4 drivers: a segment is named only with enough loans and a large enough share, at most 3", () => {
  const rows = (spec) => spec.flatMap(([b, c, n, v]) => many(n, (i) => ({ loan: { barangay: b, category: c, officer: "Ana", releasedOn: "2026-06-01", ref: `${b}${i}` }, v })));
  const dims = [["barangay", (l) => l.barangay], ["category", (l) => l.category]];
  const a = I.insDrivers(rows([["A", "Food", 12, 1], ["B", "Retail", 12, 0], ["C", "Retail", 12, 0]]), dims, 12);
  assert.deepStrictEqual(a.drivers.map((d) => [d.dim, d.key, d.share]), [["barangay", "A", 100], ["category", "Food", 100]]);
  // 9 loans carry the whole change: they are never named
  const b = I.insDrivers(rows([["A", "Food", 9, 1], ["B", "Retail", 20, 0]]), dims, 9);
  assert.deepStrictEqual(b.drivers, []);
  assert.strictEqual(b.tooFew, 2);
  assert.match(b.note, /10 or more loans/);
  // a 25% share is below the 30% bar; two segments at 50% each are named
  const c = I.insDrivers(rows([["A", "F", 10, 1], ["B", "F", 10, 1], ["C", "F", 10, 1], ["D", "F", 10, 1]]), [["barangay", (l) => l.barangay]], 40);
  assert.deepStrictEqual(c.drivers, []);
  const d = I.insDrivers(rows([["A", "F", 10, 1], ["B", "F", 10, 1], ["C", "F", 10, 0]]), [["barangay", (l) => l.barangay]], 20);
  assert.deepStrictEqual(d.drivers.map((x) => x.key), ["A"], "the top segment only, per dimension: 50% of the change");
  assert.strictEqual(I.insDrivers(rows([["A", "F", 10, 0]]), dims, 0).note, "Nothing moved, so there is nothing to explain.");
  // one or two loans moving it: no segment is named, even a big one that holds them
  const one = I.insDrivers([...rows([["A", "Food", 15, 0], ["B", "Retail", 15, 0]]), { loan: { barangay: "A", category: "Food", officer: "Ana", releasedOn: "2026-06-01", ref: "X" }, v: -1 }], dims, -1);
  assert.deepStrictEqual(one.drivers, []);
  assert.match(one.note, /Only 1 loan made up this change, too few to say where it sits/);
  assert.deepStrictEqual(I.insDrivers([...rows([["A", "Food", 15, 0]]), ...rows([["B", "Retail", 2, 1]])], dims, 2).drivers, [], "two loans");
  assert.ok(I.insDrivers([...rows([["A", "Food", 15, 0]]), ...rows([["B", "Retail", 12, 1]])], dims, 12).drivers.length > 0, "twelve loans can name a segment");
  assert.ok(I.insDrivers(rows([["A", "Food", 12, 1], ["B", "Retail", 12, 0]]), [...dims, ["x", () => "same"], ["y", (l) => l.ref.length]], 12).drivers.length <= 3);
});

const checkWording = (r, label) => {
  for (const x of r.insights) {
    const text = [x.title, x.short, x.evidence, x.compare, x.implication, x.action, x.sure.text, x.driverNote, ...x.drivers.map(I.insDriverText)].join(" ");
    assert.doesNotMatch(text, /\b(because|due to|caused|as a result|therefore|thanks to)\b/i, `${label}/${x.id}: causal wording`);
    assert.ok(x.owner && x.action && x.link && x.sure && x.evidence && x.compare && x.implication && x.title && x.tag && x.family, `${label}/${x.id}: a required field is missing`);
    assert.ok(["attention", "waiting", "watch", "info", "steady"].includes(x.level));
    // each percentage has a count in the same sentence: checked separately for the long and the short text
    for (const field of [x.evidence, x.short]) {
      for (const m of field.matchAll(/(\d+(?:\.\d+)?)%/g)) {
        const around = field.slice(Math.max(0, m.index - 170), m.index + 80);
        assert.match(around, /\d+ of \d+|\d+ (loan|loans|instalment|instalments|applications?)/, `${label}/${x.id}: ${m[0]} has no count beside it in "${field}"`);
      }
    }
  }
  assert.ok(r.summary.length >= 1 && r.summary.length <= 3);
  assert.strictEqual(r.summary.length, r.insights.some((x) => x.level !== "steady") ? Math.min(3, r.insights.filter((x) => x.level !== "steady").length) : 1);
  const lv = r.insights.map((x) => I.INSIGHT_LEVELS[x.level]);
  assert.deepStrictEqual(lv, lv.slice().sort((a, b) => a - b), `${label}: not sorted by level`);
};

test("R4 wording: never causal, the counts sit next to the percentages, and the summary is at most three sentences", () => {
  const slip = (n) => many(n, (i) => mk(`S${i}`, { paid: 4 })), fine = (n) => many(n, (i) => mk(`K${i}`, { paid: 5 }));
  const stuck = (n) => many(n, (i) => mk(`X${i}`, { payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }] }));
  const wait = [{ ref: "W1", status: "Approved", amount: 20000, submitted: "2026-11-01", barangay: "Narra", category: "Food" }];
  const books = {
    behind: [...many(14, (i) => mk(`P${i}`, { barangay: "Pacita", paid: 4 })), ...many(10, (i) => mk(`N${i}`, { barangay: "Narra", paid: 5 })), mk("OLD", { paid: 1 })],
    smallMove: [...slip(2), ...fine(40)],           // the "small numbers" branches
    bigMove: [...slip(20), ...fine(40)],
    onlyFew: [...slip(2), ...fine(5)],
    lowCure: [...stuck(9), ...many(3, (i) => mk(`F${i}`, { payments: [{ date: "2026-07-01", amount: 1000 }, { date: "2026-08-01", amount: 1000 }, { date: "2026-09-01", amount: 1000 }, { date: "2026-11-05", amount: 2000 }] }))],
    concentrated: [...many(15, (i) => mk(`P${i}`, { barangay: "Pacita", paid: 5 })), ...many(5, (i) => mk(`N${i}`, { barangay: "Narra", paid: 5 }))],
    calm: fine(12),
  };
  let seen = 0;
  for (const [label, loans] of Object.entries(books)) { const r = run(loans, label === "behind" ? wait : []); checkWording(r, label); seen += r.insights.length; }
  assert.ok(seen >= 25, "the books between them exercise most checks");
  const r = run(books.behind, wait);
  assert.ok(r.insights.length >= 5);
  assert.strictEqual(r.summary.length, 3);
  assert.match(run(books.calm).summary[0], /^Nothing needs action this period/);
  assert.strictEqual(run(books.calm).summary.length, 1);
  // every branch of wording that depends on size is reached by some book
  const all = Object.values(books).flatMap((l) => run(l).insights);
  for (const needle of [/Small numbers/, /no pattern is shown/, /Enough data/, /Exact count/]) assert.ok(all.some((x) => needle.test([x.sure.text, x.implication].join(" "))), String(needle));
});

test("R4 the old page contract still holds: the numbers the Insights page reads", () => {
  const r = run(many(12, (i) => mk(`K${i}`, { paid: 5 })));
  for (const k of ["cur", "was", "sn", "sp", "months", "aging", "overdueBalance", "byType", "byBrgy", "next", "insights", "recent", "recentAll", "netFlow", "netFlowWas", "summary", "families", "calibration"]) assert.ok(k in r, `${k} missing`);
  assert.strictEqual(r.aging.length, 4);
  assert.strictEqual(I.INSIGHT_RULES.recentDays, 60);
  assert.ok(Object.isFrozen(I.INSIGHT_RULES) && Object.isFrozen(I.AGING_BUCKETS));
  // an empty book does not throw
  const empty = I.programInsights({ loans: [], apps: [], today: TODAY }, PER, PREV, []);
  assert.deepStrictEqual(empty.insights, []);
  assert.match(empty.summary[0], /^Nothing needs action/);
});

test("R4 the limits sit exactly where they are written", () => {
  // how sure: 10 loans is enough, 9 is not
  assert.strictEqual(I.insSure(10).level, "enough");
  assert.strictEqual(I.insSure(9).level, "small");
  // calibration: exactly 30 loans with an outcome is enough, 29 is not
  const band = (n, tag) => many(n, (i) => mk(`${tag}${i}`, { ci: "Recommended", paid: 5 }));
  assert.strictEqual(I.insCalibration(band(30, "a"), TODAY).enough, true);
  assert.strictEqual(I.insCalibration(band(29, "a"), TODAY).enough, false);
  // drivers: a segment of exactly 10 loans with exactly 30% of the change is named; 9 loans, or 29%, is not
  const rows = (spec) => spec.flatMap(([b, n, v]) => many(n, (i) => ({ loan: { barangay: b, ref: `${b}${i}` }, v })));
  const dim = [["barangay", (l) => l.barangay]];
  assert.deepStrictEqual(I.insDrivers(rows([["A", 10, 3], ["B", 7, 10]]), dim, 100).drivers.map((d) => [d.key, d.share]), [["A", 30]]);
  assert.deepStrictEqual(I.insDrivers(rows([["A", 9, 3.4], ["B", 7, 10]]), dim, 100.6).drivers, []);
  assert.deepStrictEqual(I.insDrivers(rows([["A", 10, 3], ["B", 7, 10.3]]), dim, 102.1).drivers, [], "29.4% is under the bar");
  // movers: 3 loans can name a segment (they are more than the noise limit)
  assert.strictEqual(I.insDrivers([...rows([["A", 10, 0]]), ...rows([["A", 3, 1]]), ...rows([["B", 10, 0]])], dim, 3).drivers.length, 1);
  // the limits are what the rules say
  assert.deepStrictEqual([I.INSIGHT_RULES.minSegment, I.INSIGHT_RULES.minOutcomes, I.INSIGHT_RULES.driverShare, I.INSIGHT_RULES.noiseLoans, I.INSIGHT_RULES.lateOutcomeDays, I.INSIGHT_RULES.cureDays], [10, 30, 30, 2, 30, 30]);
  // and the definitions that name those numbers agree with them
  const def = (k) => R.DEFINITIONS.find(([n]) => n === k)[1];
  assert.match(def("Cohort"), /at least 10 loans/);
  assert.match(def("Score calibration"), /at least 30 loans/);
  assert.match(def("Score calibration"), /30 or more days late/);
  assert.match(def("Cure rate"), /30 days before/);
  for (const k of ["Collected share of disbursed", "Roll rate", "Cure rate", "Cohort", "Paid on time", "Concentration", "Score calibration"]) assert.ok(def(k).length > 40, k);
});
