"use strict";
/**
 * OCR1g (28 Nov) · reading "LABEL  value" lines from plain text (Ledger Digitizer).
 *
 * The earlier patterns let a value run on across line breaks, so "NAME OF APPLICANT
 * Samantha Magdadayong" picked up the next row's "BARANGAY NG NEGOSYO" too. Each value
 * now ends at its line. The labels include those of the program's routing slip
 * ("NAME OF APPLICANT", "BARANGAY NG NEGOSYO", "Approved Loan: ₱7,000"); "PANGALAN NG
 * NEGOSYO" is the business name, never the applicant's. A barangay is matched to the
 * City's list. A label with nothing usable after it gives an empty field, not a guess.
 */
const SP = "[^\\S\\r\\n]";   // a space that is not a line break
const LINE_END = "(?=\\r?\\n|$)";

const PATTERNS = {
  applicant_name: new RegExp(`(?:name\\s+of\\s+applicant|pangalan\\s+ng\\s+(?:aplikante|may-?ari(?:\\s+ng\\s+negosyo)?)|\\bname\\s*:)${SP}*[:\\-]?${SP}*([A-Za-zÑñ.'\\- ]{3,60}?)${SP}*${LINE_END}`, "im"),
  loan_amount:    new RegExp(`(?:approved\\s+loan|loan\\s+amount|halaga\\s+ng\\s+(?:utang|loan|pautang)|\\bamount\\s*:|\\bhalaga\\s*:)${SP}*[:\\-]?${SP}*(?:php|₱|p|#)?${SP}*([\\d][\\d,]{2,11}(?:\\.\\d{1,2})?)`, "im"),
  date_submitted: new RegExp(`(?:date|petsa)${SP}*[:\\-]?${SP}*(\\d{1,2}[\\/\\-]\\d{1,2}[\\/\\-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2})`, "i"),
  purpose:        new RegExp(`(?:purpose|layunin)${SP}*[:\\-]?${SP}*([^\\r\\n]{3,80}?)${SP}*${LINE_END}`, "im"),
  barangay:       new RegExp(`(?:barangay|brgy\\.?)(?:${SP}+ng${SP}+negosyo)?${SP}*[:\\-]?${SP}*([A-Za-zÑñ.0-9 ]{3,40}?)${SP}*${LINE_END}`, "im"),
};
// A "value" that is really the next printed label.
const LOOKS_LIKE_LABEL = /^(?:[A-Z\s]+\s)?(?:NG\s+NEGOSYO|NEGOSYO|PANGALAN|NAME|BARANGAY|ILANG|TAON|DATE|TIME|AMOUNT)\b/;
const fold = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** text → { key: value } (strings; "" when not found). */
function readLabels(text, { barangays = [] } = {}) {
  const t = String(text || "");
  const out = {};
  for (const [key, re] of Object.entries(PATTERNS)) {
    const m = t.match(re);
    let v = m ? m[1].trim().replace(/\s+/g, " ") : "";
    if (v && v === v.toUpperCase() && LOOKS_LIKE_LABEL.test(v)) v = "";
    out[key] = v;
  }
  if (out.loan_amount) out.loan_amount = out.loan_amount.replace(/,/g, "");
  if (out.barangay) {
    const f = fold(out.barangay);
    const known = barangays.filter((b) => f.includes(fold(b))).sort((a, b) => b.length - a.length)[0];
    out.barangay = known || out.barangay;
  }
  return out;
}

module.exports = { readLabels, PATTERNS };
