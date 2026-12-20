"use strict";
// ADDR1 · the sample data keeps each address as one line; the database builds the address from
// house number, street and subdivision, so the seed has to split it. Checked against the app's
// own split of the same 67 sample records (tests/fixtures-seed-addresses.json, from work.jsx).
const test = require("node:test");
const assert = require("node:assert");
const { splitSeedAddress } = require("../src/lib/seedAddress");
const APP = require("./fixtures-seed-addresses.json");

test("ADDR1 every sample address splits exactly as the app's own copy does", () => {
  assert.strictEqual(APP.length, 67);
  for (const a of APP) {
    if (a.ref === "DP-2026-0065") continue;   // its line says Brgy. Rosario, its barangay field Langgam: see below
    const got = splitSeedAddress(a.address, a.barangay);
    assert.deepStrictEqual(got, { houseNo: a.houseNo, street: a.street, subdivision: a.subdivision || "" }, a.ref);
  }
});

test("ADDR1 DP-2026-0013: 126 Mabini St., Brgy. San Antonio", () => {
  assert.deepStrictEqual(splitSeedAddress("126 Mabini St., Brgy. San Antonio, City of San Pedro, Laguna 4023", "San Antonio"),
    { houseNo: "126", street: "Mabini St.", subdivision: "" });
});

test("ADDR1 nothing is guessed: no street part, a different barangay, or an unexpected shape gives null", () => {
  assert.strictEqual(splitSeedAddress("Brgy. San Antonio, City of San Pedro, Laguna 4023", "San Antonio"), null);
  assert.strictEqual(splitSeedAddress("126 Mabini St., Brgy. Nueva, City of San Pedro, Laguna 4023", "San Antonio"), null);
  assert.strictEqual(splitSeedAddress("126 Mabini St., Phase 2, Block 3, Brgy. San Antonio, City of San Pedro, Laguna 4023", "San Antonio"), null);
  assert.strictEqual(splitSeedAddress("", "San Antonio"), null);
  assert.strictEqual(splitSeedAddress(null, "San Antonio"), null);
});

test("ADDR1 a street without a house number keeps the street", () => {
  assert.deepStrictEqual(splitSeedAddress("Purok 5, Brgy. Nueva, City of San Pedro, Laguna 4023", "Nueva"), { houseNo: "", street: "Purok 5", subdivision: "" });
});

test("ADDR1 DP-2026-0065 names two barangays (field Langgam, line Rosario): left alone, not guessed", () => {
  const a = APP.find((x) => x.ref === "DP-2026-0065");
  assert.strictEqual(splitSeedAddress(a.address, a.barangay), null);
});

test("ADDR1 the seed stores the parts: from the line when the file has only the line, as given when it has parts", () => {
  const { seedAddressParts } = require("../src/lib/seedAddress");
  const SEED = require("../data/dagdagpuhunan-mock-data.json").applications;
  const r = SEED.find((a) => a.ref === "DP-2026-0013");
  assert.deepStrictEqual(seedAddressParts(r), { house_no: "126", street: "Mabini St.", subdivision: null });
  assert.strictEqual(SEED.filter((a) => seedAddressParts(a).street).length, 66);
  assert.deepStrictEqual(seedAddressParts({ houseNo: "9", street: "Luna St.", address: "x" }), { house_no: "9", street: "Luna St.", subdivision: null });
  assert.deepStrictEqual(seedAddressParts(SEED.find((a) => a.ref === "DP-2026-0065")), { house_no: null, street: null, subdivision: null });
});

test("ADDR1 fill plan: only empty sample records change; anything else is left alone and said why", () => {
  const { planAddressFill } = require("../src/lib/seedAddress");
  const SEED = require("../data/dagdagpuhunan-mock-data.json").applications;
  const rows = [
    { id: 13, ref: "DP-2026-0013", full_name: "Marlon D. Bautista", barangay: "San Antonio", house_no: null, street: null, subdivision: null, address: "Brgy. San Antonio, City of San Pedro, Laguna 4023" },
    { id: 14, ref: "DP-2026-0014", full_name: "Someone Else", barangay: "X", house_no: null, street: null },
    { id: 65, ref: "DP-2026-0065", full_name: "Marlon D. Malabanan", barangay: "Langgam", house_no: null, street: null },
    { id: 2, ref: "DP-2026-0002", full_name: SEED.find((a) => a.ref === "DP-2026-0002").name, barangay: SEED.find((a) => a.ref === "DP-2026-0002").barangay, house_no: "5", street: "Typed St." },
    { id: 900, ref: "DP-2026-0901", full_name: "Real Applicant", barangay: "Nueva", house_no: null, street: null },
  ];
  const sub = SEED.find((a) => /Pacita Complex I,/.test(a.address));
  rows.push({ id: 50, ref: sub.ref, full_name: sub.name, barangay: sub.barangay, house_no: "", street: "", subdivision: "Kept Subd." });
  const { changes, skipped } = planAddressFill(rows, SEED);
  assert.deepStrictEqual(changes.map((c) => c.id), [13, 50]);
  assert.deepStrictEqual(changes[0].set, { house_no: "126", street: "Mabini St." });
  assert.strictEqual(changes[0].after, "126 Mabini St., Brgy. San Antonio, City of San Pedro, Laguna 4023");
  assert.ok(!("subdivision" in changes[1].set), "a subdivision already set is not replaced");
  assert.strictEqual(skipped.length, 2);
  assert.ok(skipped.some((s) => /DP-2026-0014.*name differs/.test(s)) && skipped.some((s) => /DP-2026-0065.*cannot be split/.test(s)));
});

test("ADDR1 fill plan for borrower records goes by the application they came from", () => {
  const { planAddressFill } = require("../src/lib/seedAddress");
  const SEED = require("../data/dagdagpuhunan-mock-data.json").applications;
  const { changes } = planAddressFill([{ id: 7, created_from: "DP-2026-0013", full_name: "Marlon D. Bautista", barangay: "San Antonio" }], SEED, (r) => r.created_from);
  assert.strictEqual(changes.length, 1);
  assert.deepStrictEqual(changes[0].set, { house_no: "126", street: "Mabini St." });
});
