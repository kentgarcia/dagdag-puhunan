"use strict";
// OCR1 · the Pagtatasa reader, on a Vision-shaped result laid out like the sample
// form (labels and handwriting at the positions they have on the scan).
const test = require("node:test");
const assert = require("node:assert");
const { readPagtatasa, splitAddress } = require("../src/lib/formReader");

// One word = one box. h = 16 for printed labels, 22 for handwriting.
function annotation(items) {
  const words = [];
  for (const [text, x, y, h = 16, conf = 0.9] of items) {
    let cx = x;
    for (const part of text.split(" ")) {
      const w = part.length * (h * 0.55);
      words.push({ symbols: [...part].map((c) => ({ text: c, confidence: conf })),
                   boundingBox: { vertices: [{ x: cx, y }, { x: cx + w, y }, { x: cx + w, y: y + h }, { x: cx, y: y + h }] } });
      cx += w + h * 0.4;
    }
  }
  return { text: items.map((i) => i[0]).join("\n"), pages: [{ blocks: [{ paragraphs: [{ words }] }] }] };
}

const SAMPLE = [
  ["PAGTATASA SA ANTAS NG KABUHAYAN NG MAY NEGOSYO", 745, 430],
  ["Petsa:", 655, 462], ["11/28/2026", 718, 460, 22], ["Barangay ng Negosyo:", 870, 462], ["San Antonio", 1032, 460, 22, 0.88],
  ["PICTURE", 1210, 453], ["1X1", 1225, 478],
  ["(Senior Citizen w/ OSCA ID, PWD, 4Ps)", 656, 502],
  ["Apelyido", 700, 557], ["Pangalan", 917, 557], ["Gitnang Pangalan", 1132, 557],
  ["Magdadayong", 682, 575, 22, 0.93], ["Samantha", 918, 575, 22, 0.95], ["Burgos", 1163, 575, 22, 0.61],
  ["Tel # / CP #", 660, 599], ["Kapanganakan", 793, 599], ["Kasarian", 945, 599], ["Edad", 1055, 599], ["Katayuang Sibil", 1154, 599],
  ["09937646963", 640, 620, 22, 0.9], ["04/22/1987", 789, 620, 22], ["Babae", 946, 620, 22], ["39", 1064, 620, 22], ["Kasal / Married", 1139, 620, 22],
  ["Tirahan", 700, 647], ["SAN PEDRO CITY", 1135, 648],
  ["123 Sitio St. San Antonio San Pedro Laguna 4023", 643, 668, 22, 0.87], ["Municipality", 1137, 665],
  ["Apelyido ng Asawa", 692, 699], ["Pangalan ng Asawa", 925, 699], ["Gitnang Pangalan ng Asawa", 1084, 699],
  ["Magdadayong", 652, 716, 22], ["Gabriel", 886, 716, 22], ["Jesus", 1153, 716, 22],
  ["Pangalan ng Anak", 666, 787], ["Edad", 851, 787],
  ["Gabriella Magdadayong", 637, 806, 22], ["14", 852, 806, 22],
];
const BRGYS = ["San Antonio", "Landayan", "Narra", "Pacita 1", "Cuyab", "Poblacion", "San Vicente"];

test("OCR1 reads the applicant's boxes on the Pagtatasa form, not the spouse's or child's", () => {
  const { fields, found } = readPagtatasa(annotation(SAMPLE), { barangays: BRGYS });
  assert.equal(fields.last_name.value, "Magdadayong");
  assert.equal(fields.first_name.value, "Samantha");
  assert.equal(fields.middle_name.value, "Burgos");
  assert.equal(fields.contact.value, "09937646963");
  assert.equal(fields.house_no.value, "123");
  assert.equal(fields.street.value, "Sitio St.");
  assert.equal(fields.barangay.value, "San Antonio");
  assert.ok(found >= 7, `found ${found}`);
});

test("OCR1 keeps Vision's confidence so a weak box is flagged", () => {
  const { fields } = readPagtatasa(annotation(SAMPLE), { barangays: BRGYS });
  assert.ok(fields.middle_name.confidence < 0.7, "the faint middle name is low confidence");
  assert.ok(fields.first_name.confidence > 0.9);
});

test("OCR1 leaves a box empty rather than guessing", () => {
  const without = SAMPLE.filter(([t]) => t !== "Samantha" && t !== "09937646963");
  const { fields } = readPagtatasa(annotation(without), { barangays: BRGYS });
  assert.equal(fields.first_name.value, "");
  assert.equal(fields.contact.value, "");
  assert.notEqual(fields.first_name.value, "Gabriel", "the spouse's name is never taken");
  assert.equal(fields.last_name.value, "Magdadayong");
});

test("OCR1 reads nothing from a page that is not the form", () => {
  const { found } = readPagtatasa(annotation([["Official Receipt No. 1234", 100, 100], ["Received from Juan", 100, 140, 22]]), { barangays: BRGYS });
  assert.equal(found, 0);
  assert.equal(readPagtatasa(null).found, 0);
});

test("OCR1 splits a written address into house no., street and barangay", () => {
  assert.deepEqual(splitAddress("45 Rizal St. Landayan San Pedro Laguna 4023", BRGYS), { houseNo: "45", street: "Rizal St.", barangay: "Landayan" });
  assert.deepEqual(splitAddress("Purok 3 Narra, City of San Pedro", BRGYS), { houseNo: "", street: "Purok 3", barangay: "Narra" });
});

test("OCR1e printing in the next box (Municipality beside the Tirahan answer) does not end the address box", () => {
  const rows = SAMPLE.filter(([x]) => x !== "Municipality").concat([["Municipality", 1137, 671]]);
  const { fields } = readPagtatasa(annotation(rows), { barangays: BRGYS });
  assert.equal(fields.house_no.value, "123");
  assert.equal(fields.street.value, "Sitio St.");
});
