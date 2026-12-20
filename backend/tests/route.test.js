"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { planRoute, km } = require("../src/lib/route");

const L = (ref, lat, lng, extra = {}) => ({ ref, name: ref, barangay: "B" + ref, latitude: lat, longitude: lng, status: "Active",
  dueDate: "2026-11-25", due: 1000, balance: 5000, ...extra });

test("picks overdue and due-soon loans only", () => {
  const r = planRoute({ today: "2026-11-23", days: 7, loans: [
    L("A", 14.35, 121.05, { status: "Overdue", dueDate: "2026-11-10" }), L("B", 14.36, 121.05),
    L("C", 14.37, 121.05, { dueDate: "2026-12-20" }), L("D", 14.38, 121.05, { status: "Closed" }), L("E", 14.39, 121.05, { balance: 0 })] });
  assert.deepStrictEqual(r.stops.map(s => s.ref).sort(), ["A", "B"]);
  assert.strictEqual(r.stops.find(s => s.ref === "A").reason, "Overdue 13 days");
  assert.strictEqual(r.stops.find(s => s.ref === "B").reason, "Due in 2 days");
});

test("loans without a pin are listed, not dropped", () => {
  const r = planRoute({ today: "2026-11-23", loans: [L("A", 14.35, 121.05), L("B", null, null)] });
  assert.deepStrictEqual(r.unplaced.map(x => x.ref), ["B"]);
});

test("the cap keeps the most urgent", () => {
  const r = planRoute({ today: "2026-11-23", max: 1, loans: [L("A", 14.35, 121.05), L("B", 14.36, 121.05, { status: "Overdue", dueDate: "2026-11-01" })] });
  assert.deepStrictEqual(r.stops.map(s => s.ref), ["B"]);
  assert.deepStrictEqual(r.left.map(s => s.ref), ["A"]);
});

test("the planned round is never longer than visiting in urgency order, and legs add up", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 200; n++) {
    const loans = Array.from({ length: 3 + Math.floor(rnd() * 20) }, (_, i) =>
      L("X" + i, 14.33 + rnd() * 0.05, 121.03 + rnd() * 0.04, rnd() < 0.4 ? { status: "Overdue", dueDate: "2026-11-0" + (1 + Math.floor(rnd() * 9)) } : {}));
    const start = rnd() < 0.5 ? { label: "S", latitude: 14.35, longitude: 121.05 } : null;
    const r = planRoute({ today: "2026-11-23", loans, start });
    assert.strictEqual(r.stops.length, loans.length);
    assert.ok(r.totalKm <= r.naiveKm + 1e-6, `${r.totalKm} > ${r.naiveKm}`);
    assert.ok(Math.abs(r.stops[r.stops.length - 1].cumKm - r.totalKm) < 0.02);
    assert.deepStrictEqual(r.stops.map(s => s.order), r.stops.map((_, i) => i + 1));
  }
});

test("a square is walked around, not across", () => {
  const r = planRoute({ today: "2026-11-23", start: { label: "S", latitude: 14.35, longitude: 121.05 }, loans: [
    L("NE", 14.36, 121.06), L("SE", 14.35, 121.06), L("NW", 14.36, 121.05)] });
  assert.deepStrictEqual(r.stops.map(s => s.ref), ["SE", "NE", "NW"].includes(r.stops[0].ref) && r.stops[0].ref === "NW" ? ["NW", "NE", "SE"] : ["SE", "NE", "NW"]);
  assert.ok(Math.abs(r.totalKm - 3 * km([14.35, 121.05], [14.35, 121.06])) < 0.2);
});
