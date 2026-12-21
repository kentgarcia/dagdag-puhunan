"use strict";
// OCR1h · reading the Pagtatasa form from OCR.space's text (a Markdown table), with no word positions.
// The samples are what Engine 3 returned for a made-up form, not anyone's real details.
const test = require("node:test");
const assert = require("node:assert");
const { readPagtatasaTable, isComplete, formRows, labelOf } = require("../src/lib/formText");

const BARANGAYS = ["San Antonio", "Narra", "Landayan", "Pacita 1"];
const val = (r) => Object.fromEntries(Object.entries(r.fields).map(([k, f]) => [k, f.value]));

const ONE_TABLE = `# PAGTATASA SA ANTAS NG KABUHAYAN NG MAY NEGOSYO
SAN PEDRO CITY

| Petsa | Barangay ng Negosyo: |
|---|---|
| 12/05/2026 | San Antonio |
| Apelyido | Pangalan | Gitnang Pangalan |
| Villareal | Rosario | Dimagiba |
| Tel # / CP # | Kapanganakan | Edad Kasarian Katayuang Sibil |
| 0917 555 0142 | 03/14/1984 | 42 F Kasal |
| Tirahan | | |
| 47 Sampaguita St., San Antonio, San Pedro, Laguna 4023 | | |
| Apelyido ng Asawa | | |
| Pangalan ng Asawa | | |
| Trabaho ng Asawa | | |
| Buwanang Kita | | |
| Pangalan ng Anak | | Edad / Edukasyon | Trabaho |
| | | | |`;

// The same form, as Engine 3 sometimes prints it: one table per row and the address as plain lines.
const SPLIT = `# PAGTATASA SA ANTAS NG KABUHAYAN NG MAY NEGOSYO

| Petsa | Barangay ng Negosyo: |
|---|---|
| 12/05/2026 | San Antonio |

| Apelyido | Pangalan | Gitnang Pangalan |
|---|---|---|
| Villareal | Rosario | Dimagiba |

| Tel # / CP # | Kapanganakan | Edad Kasarian Katayuang Sibil |
|---|---|---|
| 0917 555 0142 | 03/14/1984 | 42 F Kasal |

**Tirahan**

47 Sampaguita St., San Antonio, San Pedro, Laguna 4023

Apelyido ng Asawa

Pangalan ng Asawa

| Pangalan ng Anak | Edad / Edukasyon | Trabaho |
|---|---|---|
| Pangalan ng Anak | Edad / Edukasyon | Trabaho |`;

// Engines 1 and 2 return every label first and the answers after: no way to pair them.
const FLAT = `PAGTATASA SA ANTAS NG KABUHAYAN NG MAY NEGOSYO
Petsa
12/05/2026
Apelyido
Pangalan
Gitnang Pangalan
Villareal
Rosario
Dimagiba
Tirahan
Barangay ng Negosyo:
San Antonio`;

test("OCR1h a Markdown table gives every box the form is read for", () => {
  const r = readPagtatasaTable(ONE_TABLE, { barangays: BARANGAYS });
  assert.deepEqual(val(r), { last_name: "Villareal", first_name: "Rosario", middle_name: "Dimagiba", contact: "09175550142",
    address: "47 Sampaguita St., San Antonio, San Pedro, Laguna 4023", house_no: "47", street: "Sampaguita St.", barangay: "San Antonio" });
  assert.equal(r.found, 8);
  assert.ok(isComplete(r));
  assert.ok(r.fields.last_name.confidence < 0.85, "no confidence from OCR.space: every field is flagged for checking");
  assert.equal(r.fields.middle_name.confidence, 0.5);
});

test("OCR1h one table per row and an address on plain lines read the same", () => {
  const r = readPagtatasaTable(SPLIT, { barangays: BARANGAYS });
  assert.equal(r.fields.last_name.value, "Villareal");
  assert.equal(r.fields.contact.value, "09175550142");
  assert.equal(r.fields.street.value, "Sampaguita St.");
  assert.equal(r.fields.barangay.value, "San Antonio");
  assert.ok(isComplete(r));
});

test("OCR1h the spouse and the children are never read as the applicant", () => {
  const r = readPagtatasaTable(`| Apelyido | Pangalan |\n|---|---|\n| | |\n| Apelyido ng Asawa | Pangalan ng Asawa |\n| Reyes | Maria |`, { barangays: BARANGAYS });
  assert.equal(r.fields.last_name.value, "");
  assert.equal(r.fields.first_name.value, "");
  assert.equal(labelOf("Pangalan ng Asawa"), "other");
  assert.equal(labelOf("Pangalan ng Anak"), "other");
  assert.equal(labelOf("Pangalan"), "first");
  assert.equal(labelOf("Gitnang Pangalan"), "middle");
});

test("OCR1h a blank box stays blank: the next label is not an answer", () => {
  const r = readPagtatasaTable(`| Apelyido | Pangalan | Gitnang Pangalan |\n|---|---|---|\n| Villareal | Rosario | |\n| Tel # / CP # | Kapanganakan |`, { barangays: BARANGAYS });
  assert.equal(r.fields.middle_name.value, "");
  const noAnswers = readPagtatasaTable(`| Apelyido | Pangalan | Gitnang Pangalan |\n| Tel # / CP # | Kapanganakan | Edad |`, { barangays: BARANGAYS });
  assert.equal(noAnswers.found, 0);
});

test("OCR1h rows of different widths are not paired: a shifted column is left empty, not guessed", () => {
  const r = readPagtatasaTable(`| Apelyido | Pangalan | Gitnang Pangalan |\n|---|---|---|\n| Rosario | Dimagiba |`, { barangays: BARANGAYS });
  assert.equal(r.found, 0);
});

test("OCR1h a name with digits or symbols, and a phone number that is too short, are rejected", () => {
  const r = readPagtatasaTable(`| Apelyido | Pangalan | Gitnang Pangalan |\n|---|---|---|\n| V1llareal | Ros@rio | Dimagiba |\n| Tel # / CP # | Kapanganakan |\n| 0917 55 | 1984 |`, { barangays: BARANGAYS });
  assert.equal(r.fields.last_name.value, "");
  assert.equal(r.fields.first_name.value, "");
  assert.equal(r.fields.middle_name.value, "Dimagiba");
  assert.equal(r.fields.contact.value, "");
  assert.ok(!isComplete(r));
});

test("OCR1h a label with a typo or two is still found; the barangay is matched to the City's list", () => {
  const r = readPagtatasaTable(`| Petsa | Barangay ng Negosyo: |\n|---|---|\n| 1/2/2026 | San Antanio |\n| Apelyldo | Pangalon | Gitnang Pangalan |\n|---|---|---|\n| Cruz | Ana | Reyes |`, { barangays: BARANGAYS });
  assert.equal(r.fields.last_name.value, "Cruz");
  assert.equal(r.fields.first_name.value, "Ana");
  assert.equal(r.fields.barangay.value, "San Antonio");
});

test("OCR1h the barangay can sit in the same cell as its label", () => {
  const r = readPagtatasaTable(`| Petsa | Barangay ng Negosyo: Narra |`, { barangays: BARANGAYS });
  assert.equal(r.fields.barangay.value, "Narra");
});

test("OCR1h a flat list of labels then answers is not guessed at (the caller falls back to word positions)", () => {
  const r = readPagtatasaTable(FLAT, { barangays: BARANGAYS });
  assert.equal(r.fields.last_name.value, "");
  assert.equal(r.fields.first_name.value, "");
  assert.equal(r.fields.middle_name.value, "");
  assert.equal(r.fields.barangay.value, "", "a plain 'Barangay ng Negosyo:' line is not paired with the next line");
  assert.ok(!isComplete(r));
});

test("OCR1h nothing, or text with no form in it, reads as nothing", () => {
  for (const t of ["", null, undefined, "Lorem ipsum dolor sit amet", "| a | b |\n|---|---|\n| c | d |"]) {
    const r = readPagtatasaTable(t, { barangays: BARANGAYS });
    assert.equal(r.found, 0); assert.ok(!isComplete(r));
  }
  const rows = formRows("| a | b |\n|---|---|\n\nplain");
  assert.deepEqual(rows.map((r) => [...r]), [["a", "b"], ["plain"]]);
  assert.ok(!rows[0].plain && rows[1].plain, "a plain line is marked, a table row is not");
});

test("OCR1h complete means both names, a phone number of 10 digits or more and a barangay", () => {
  const f = (o) => ({ fields: Object.fromEntries(Object.entries({ last_name: "A", first_name: "B", contact: "09175550142", barangay: "Narra", ...o }).map(([k, v]) => [k, { value: v }])) });
  assert.ok(isComplete(f({})));
  assert.ok(!isComplete(f({ contact: "0917555" })));
  assert.ok(!isComplete(f({ barangay: "" })));
  assert.ok(!isComplete(f({ first_name: "" })));
  assert.ok(!isComplete(null));
});
