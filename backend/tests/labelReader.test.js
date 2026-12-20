"use strict";
// OCR1g · the Ledger Digitizer's label reader, on text laid out like the routing slip that was read.
const test = require("node:test");
const assert = require("node:assert");
const { readLabels } = require("../src/lib/labelReader");
const BRGYS = ["San Antonio", "Landayan", "Narra", "San Vicente"];
const SLIP = [
  "VIVID VISION CREDIT COOPERATIVE", "DAGDAG PUHUNAN PROGRAM", "DAGDAG PUHUNAN", "NEW FORM WITH ROUTING SLIP",
  "DATE: 11/28/2026 TIME: 11:30 am", "NAME OF APPLICANT Samantha Magdadayong", "BARANGAY NG NEGOSYO San Antonio",
  "PANGALAN NG NEGOSYO Sam's Siomai", "ILANG TAON NA ANG NEGOSYO 2 years", "VERIFIED BY: Rosalinda Bautista PREPARED BY: Nestor V. Villamor",
  "RECOMMENDATION:", "Approved Loan: ₱7,000 Rosalinda Bautista", "COLLECTION SCHEDULE", "AMOUNT", "DATE CASH GCASH O.R NUMBER COLLECTOR",
  "December 5, 2026 ₱583.33",
].join("\r\n");

test("OCR1g each value stops at its line: name, barangay, date", () => {
  const r = readLabels(SLIP, { barangays: BRGYS });
  assert.equal(r.applicant_name, "Samantha Magdadayong");
  assert.equal(r.barangay, "San Antonio");
  assert.equal(r.date_submitted, "11/28/2026");
});

test("OCR1g the approved loan amount is read; the schedule's AMOUNT header is not", () => {
  assert.equal(readLabels(SLIP).loan_amount, "7000");
  assert.equal(readLabels("COLLECTION SCHEDULE\nAMOUNT\nCASH 583.33").loan_amount, "");
});

test("OCR1g the business name is never taken as the applicant's name", () => {
  const r = readLabels("PANGALAN NG NEGOSYO Sam's Siomai\nBARANGAY NG NEGOSYO Narra", { barangays: BRGYS });
  assert.equal(r.applicant_name, "");
  assert.equal(r.barangay, "Narra");
});

test("OCR1g a label with the next label after it gives an empty field, not the label", () => {
  const r = readLabels("NAME OF APPLICANT\nBARANGAY NG NEGOSYO\nPANGALAN NG NEGOSYO", { barangays: BRGYS });
  assert.equal(r.applicant_name, "");
  assert.equal(r.barangay, "");
});

test("OCR1g other forms keep working: 'Name:' and 'Purpose:'", () => {
  const r = readLabels("Name: Juan Dela Cruz\nAmount: 2,500\nPurpose: Additional stock\nBarangay: Landayan", { barangays: BRGYS });
  assert.equal(r.applicant_name, "Juan Dela Cruz");
  assert.equal(r.loan_amount, "2500");
  assert.equal(r.purpose, "Additional stock");
  assert.equal(r.barangay, "Landayan");
});
