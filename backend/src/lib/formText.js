"use strict";
/**
 * OCR1h (21 Dec) · reading the Pagtatasa form from the TEXT OCR.space returns, with no word positions.
 *
 * Why: asking Engine 3 for word positions (isOverlayRequired) made one request take 19 s
 * where the same image without them takes about 4 s. Without positions Engine 3 still
 * returns the form as a Markdown table: a row of printed labels, then a row of answers.
 *
 *   | Apelyido | Pangalan | Gitnang Pangalan |
 *   | Villareal | Rosario | Dimagiba |
 *
 * A label's answer is the cell under it. This reader finds the labels (a typo or two is
 * tolerated), takes the cell below, and checks that it looks like what the box asks for.
 * Anything it is not sure of comes back empty, never guessed. pagtatasaRead.js decides
 * when to give up on this reader and ask for positions after all (lib/formReader.js).
 *
 * A label printed on a line of its own, with its answer on the next line, is read the same way.
 *
 * Same result shape as readPagtatasa, so the route and the screen do not change.
 */
const { splitAddress } = require("./formReader");
const { NO_CONFIDENCE } = require("./ocrSpace");

const norm = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Edit distance, stopping early once it passes `max`. */
function distance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
const near = (a, b) => distance(a, b, Math.floor(b.length / 6)) <= Math.floor(b.length / 6);

// The boxes this reader fills.
const WANT = { last: "apelyido", first: "pangalan", middle: "gitnangpangalan", tel: "telcp", addr: "tirahan", brgy: "barangayngnegosyo" };
// Every other printed word of the form: never taken as someone's answer.
const PRINTED = ["petsa", "kapanganakan", "edad", "kasarian", "katayuangsibil", "edadkasariankatayuangsibil", "apelyidongasawa",
  "pangalanngasawa", "gitnangpangalanngasawa", "trabahongasawa", "buwanangkita", "pangalanngnak", "edadedukasyon", "trabaho",
  "edukasyon", "kita", "sanpedrocity", "municipality", "senior", "pwd", "4ps", "osca", "picture", "1x1"];

const labelOf = (cell) => {
  const n = norm(cell);
  if (!n) return null;
  // The spouse and the children are not the applicant, however alike the label looks.
  if (/ng\s*(asawa|anak)\b/i.test(cell)) return "other";
  for (const [key, want] of Object.entries(WANT)) if (near(n, want)) return key;
  return PRINTED.some((p) => near(n, p)) ? "other" : null;
};

const unmark = (c) => c.replace(/^#+\s*/, "").replace(/[*_`]/g, "").trim();

/**
 * The text as rows of cells: a Markdown table row is one row; any other line is a row of one cell
 * (Engine 3 sometimes prints "**Tirahan**" and its answer as plain lines, not as a table).
 * The |---| lines and blank lines are dropped. Rows made of plain lines are marked `plain`.
 */
function formRows(text) {
  const rows = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^\|[\s:|-]+\|?$/.test(line)) continue;
    if (line.startsWith("|")) { rows.push(line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => unmark(c.trim()))); continue; }
    const row = [unmark(line)];
    row.plain = true;
    rows.push(row);
  }
  return rows;
}

/** The answer under the label at rows[i][j], or "" when the table does not make it certain. */
function below(rows, i, j) {
  const row = rows[i], next = rows[i + 1];
  if (!next) return "";
  let cell;
  if (next.length === row.length) cell = next[j];          // same width: the cell under the label
  else if (row.length === 1 && j === 0) cell = next[0];    // "| Tirahan |" above "| 47 Sampaguita St. |"
  else return "";                                           // the columns may have shifted: say nothing
  cell = cell || "";
  return labelOf(cell) ? "" : cell;                         // a printed label is not an answer
}

const lettersOnly = (v) => (/^[^\d_@#$%^&*=+<>{}[\]\\|~`]{1,60}$/.test(v) && /[a-z]/i.test(v) ? v.replace(/\s+/g, " ").trim() : "");

/**
 * text: OCR.space's ParsedText for the form. barangays: the City's barangay names.
 * → { fields: { last_name, first_name, middle_name, contact, address, house_no, street, barangay }, found: n }
 *   each field { value, confidence }; confidence is the same "check this" value every OCR.space word gets.
 */
function readPagtatasaTable(text, { barangays = [] } = {}) {
  const rows = formRows(text);
  const got = {};
  rows.forEach((row, i) => row.forEach((cell, j) => {
    // "Barangay ng Negosyo: San Antonio" in one cell.
    const [head, ...rest] = cell.split(":");
    const inline = rest.join(":").trim();
    const key = labelOf(inline ? head : cell);
    if (!key || key === "other" || key in got) return;
    // Plain lines carry no columns, so the next line is only trusted for the address, whose box
    // spans the whole row. In a flat list of words a name could be paired with the wrong label.
    if (row.plain && !inline && key !== "addr") return;
    got[key] = inline || below(rows, i, j);
  }));

  const contact = String(got.tel || "").replace(/[^\d+]/g, "");
  const address = String(got.addr || "").replace(/\s+/g, " ").trim();
  const parts = splitAddress(address, barangays);
  const brgyRaw = String(got.brgy || "").replace(/\s+/g, " ").trim();
  const nb = norm(brgyRaw);
  const known = nb && (barangays.find((b) => norm(b) === nb) || barangays.find((b) => nb.includes(norm(b)))
    || barangays.find((b) => nb.length >= 4 && near(nb, norm(b))));
  const value = {
    last_name: lettersOnly(got.last || ""), first_name: lettersOnly(got.first || ""), middle_name: lettersOnly(got.middle || ""),
    contact: contact.replace(/\D/g, "").length >= 7 ? contact : "",
    address, house_no: parts.houseNo, street: parts.street,
    barangay: known || (brgyRaw && !/\d/.test(brgyRaw) ? brgyRaw : "") || parts.barangay,
  };
  const fields = {};
  for (const [k, v] of Object.entries(value)) fields[k] = { value: v, confidence: v ? NO_CONFIDENCE : 0 };
  return { fields, found: Object.values(value).filter(Boolean).length };
}

/** Enough to stop at: both names, a phone number and the barangay. The rest is checked by a person anyway. */
const isComplete = (read) => {
  const f = read?.fields || {};
  return Boolean(f.last_name?.value && f.first_name?.value && f.barangay?.value && String(f.contact?.value || "").replace(/\D/g, "").length >= 10);
};

module.exports = { readPagtatasaTable, isComplete, formRows, labelOf };
