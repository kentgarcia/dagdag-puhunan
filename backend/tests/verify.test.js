"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { verifyCase, jaroWinkler, nameScore } = require("../src/lib/verify");

const coords = { Landayan: [14.3487, 121.0590], Pacita: [14.3460, 121.0560], Narra: [14.3330, 121.0330] };
const app = { id: 1, ref: "DP-1", name: "Maria L. Santos", firstName: "Maria", lastName: "Santos", barangay: "Landayan",
              contact: "0917 123 4567", amount: 12000, term: 6, latitude: 14.3489, longitude: 121.0588 };

test("Jaro–Winkler on names", () => {
  assert.strictEqual(jaroWinkler("MARTHA", "MARHTA"), 0.9611);
  assert.ok(nameScore("Santos, Maria", "Maria Santos") >= 0.97, "word order does not matter");
  assert.ok(nameScore("Ma. Cristina Dela Cruz", "Ma Cristina Delacruz") >= 0.9, "spacing and dots do not matter");
  assert.ok(nameScore("Jose Reyes", "Imelda Mendiola") < 0.7);
});

test("a consistent case has no findings, and says what it compared", () => {
  const r = verifyCase({ app, assessment: { firstName: "Maria", lastName: "Santos", barangay: "Landayan",
    incomeRows: [{ income: "20000" }], bizExpenses: { raw: "8000" } }, ci: { monthlyIncome: "800", incomeFrequency: "Daily" }, coords, others: [] });
  assert.deepStrictEqual(r.findings, []);
  assert.ok(r.checked.some(c => c.code === "CA1") && r.checked.some(c => c.code === "AD2") && r.checked.some(c => c.code === "ID1"));
});

test("disagreements are found with both values as evidence", () => {
  const r = verifyCase({ app: { ...app, latitude: 14.3330, longitude: 121.0331 },
    assessment: { firstName: "Marites", lastName: "Santos", barangay: "Pacita", incomeRows: [{ income: "30000" }], bizExpenses: { raw: "31000" }, registered: "yes" },
    ci: { monthlyIncome: "500", incomeFrequency: "Daily" }, readName: "Mario Santiago", account: { name: "Jose Reyes" }, coords,
    others: [{ id: 2, ref: "DP-2", name: "Maria L. Santos", status: "Active", barangay: "Landayan" },
             { id: 3, ref: "DP-3", name: "Pedro Cruz", contact: "+63 917 123 4567", status: "Pending" },
             { id: 4, ref: "DP-4", name: "Mariah Santos", status: "Closed", barangay: "Landayan" }] });
  const codes = r.findings.map(f => f.code);
  for (const c of ["ID1", "ID2", "ID3", "AD1", "AD2", "DU1", "DU2", "DU3", "CA1", "CA2", "BR1"]) assert.ok(codes.includes(c), c);
  const ad2 = r.findings.find(f => f.code === "AD2");
  assert.match(ad2.detail, /nearest to Narra/);
  const ca1 = r.findings.find(f => f.code === "CA1");
  assert.deepStrictEqual(ca1.evidence.map(e => e.value), ["₱30,000", "₱500 daily ≈ ₱13,000 a month"]);
  assert.ok(r.findings.findIndex(f => f.level === "note") > r.findings.findIndex(f => f.code === "CA1"), "checks first, notes last");
});

test("affordability: instalment above 30% of net income", () => {
  const r = verifyCase({ app: { ...app, amount: 30000, term: 6 }, assessment: { incomeRows: [{ income: "20000" }], bizExpenses: { raw: "5000" } }, coords });
  const f = r.findings.find(x => x.code === "CA3");
  assert.ok(f && /33%/.test(f.detail));
});

test("a fingerprint changes when the evidence changes, so a checked finding reopens", () => {
  const one = verifyCase({ app, assessment: { firstName: "Marites", lastName: "Santos" } }).findings.find(f => f.code === "ID1");
  const two = verifyCase({ app, assessment: { firstName: "Mareng", lastName: "Santos" } }).findings.find(f => f.code === "ID1");
  assert.notStrictEqual(one.fingerprint, two.fingerprint);
});

test("missing data is listed as not compared, not as a pass", () => {
  const r = verifyCase({ app: { ...app, latitude: null, longitude: null }, coords });
  assert.ok(["ID1", "ID2", "ID3", "AD1", "AD2", "CA1"].every(c => r.skipped.some(s => s.code === c)));
  assert.ok(!r.checked.some(c => c.code === "CA1"));
});

test("one extra letter between two forms about the same person is flagged", () => {
  const r = verifyCase({ app: { name: "Marlon D. Malabanan" }, assessment: { firstName: "Marlon", lastName: "Malabanano" } });
  assert.ok(r.findings.some(f => f.code === "ID1" && /98% alike but not the same/.test(f.detail)));
  const same = verifyCase({ app: { name: "Juan D. Dela Cruz" }, assessment: { firstName: "Juan", lastName: "Delacruz" } });
  assert.ok(same.checked.some(c => c.code === "ID1"), "spacing alone is not a difference");
});
