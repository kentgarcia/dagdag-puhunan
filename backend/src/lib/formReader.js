"use strict";
/**
 * OCR1 (28 Nov) · reading the Pagtatasa form (page 1) from Google Cloud Vision's result.
 *
 * The form is a printed table: a label ("Apelyido") with the handwriting in the box
 * under it, or ("Barangay ng Negosyo:") to its right. Matching words by position is
 * what makes this work; searching the text for "name:" does not, because Vision reads
 * the labels of a row first and their values on the next line.
 *
 * Only what the paper shows and the encode form has is returned: surname, first name,
 * middle name, contact number, the address line (with house no. and street split out
 * where they are plain) and the barangay. The spouse and child rows ("Apelyido ng
 * Asawa", "Pangalan ng Anak") are deliberately skipped. Nothing is guessed: a box
 * that could not be read comes back empty, and every value carries Vision's own
 * confidence so the screen can ask for those to be checked first.
 */

const clean = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9#/]/g, "");

/** Vision's fullTextAnnotation → [{ text, key, x0, x1, y0, y1, cx, cy, h, conf }] in reading order. */
function wordsOf(annotation) {
  const out = [];
  for (const page of annotation?.pages || []) for (const block of page.blocks || [])
    for (const para of block.paragraphs || []) for (const w of para.words || []) {
      const text = (w.symbols || []).map((s) => s.text).join("");
      const v = (w.boundingBox?.vertices || []).map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }));
      if (!text || v.length < 4) continue;
      const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const confs = (w.symbols || []).map((s) => s.confidence).filter((c) => typeof c === "number");
      out.push({ text, key: clean(text), x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, h: Math.max(1, y1 - y0),
                 conf: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : (typeof w.confidence === "number" ? w.confidence : 0.5) });
    }
  return out;
}

const sameLine = (a, b) => Math.abs(a.cy - b.cy) < Math.max(a.h, b.h) * 0.6;

/**
 * Every place the phrase occurs: consecutive words on one line, left to right.
 * `notBefore` / `notAfter`: a word that may not stand right before / after it
 * ("Pangalan" but not "Gitnang Pangalan" or "Pangalan ng Asawa").
 */
function findLabel(words, phrase, { notBefore = [], notAfter = [] } = {}) {
  const want = phrase.split(/\s+/).map(clean).filter(Boolean);
  const found = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i].key !== want[0]) continue;
    const run = [words[i]];
    for (const k of want.slice(1)) {
      const prev = run[run.length - 1];
      const next = words.find((w) => w.key === k && sameLine(w, prev) && w.x0 >= prev.x0 && w.x0 - prev.x1 < prev.h * 3);
      if (!next) break;
      run.push(next);
    }
    if (run.length !== want.length) continue;
    const first = run[0], last = run[run.length - 1];
    const neighbour = (side) => words.filter((w) => !run.includes(w) && sameLine(w, side === "before" ? first : last)
      && (side === "before" ? w.x1 <= first.x0 + 1 && first.x0 - w.x1 < first.h * 1.5 : w.x0 >= last.x1 - 1 && w.x0 - last.x1 < last.h * 1.5))
      .sort((a, b) => (side === "before" ? b.x1 - a.x1 : a.x0 - b.x0))[0];
    const b = neighbour("before"), a = neighbour("after");
    if (b && notBefore.map(clean).includes(b.key)) continue;
    if (a && notAfter.map(clean).includes(a.key)) continue;
    found.push({ words: run, x0: Math.min(...run.map((w) => w.x0)), x1: Math.max(...run.map((w) => w.x1)),
                 y0: Math.min(...run.map((w) => w.y0)), y1: Math.max(...run.map((w) => w.y1)),
                 cx: (Math.min(...run.map((w) => w.x0)) + Math.max(...run.map((w) => w.x1))) / 2,
                 cy: run.reduce((t, w) => t + w.cy, 0) / run.length, h: Math.max(...run.map((w) => w.h)) });
  }
  return found.sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
}

// Printed words of the form: never read as someone's answer, and they bound the columns.
const PRINTED = ["Petsa", "Barangay ng Negosyo", "Apelyido", "Pangalan", "Gitnang Pangalan", "Tel # / CP #", "Tel", "CP",
  "Kapanganakan", "Kasarian", "Edad", "Katayuang Sibil", "Tirahan", "SAN PEDRO CITY", "Municipality", "Apelyido ng Asawa",
  "Pangalan ng Asawa", "Gitnang Pangalan ng Asawa", "Trabaho ng Asawa", "Buwanang Kita", "Pangalan ng Anak", "Trabaho",
  "Edukasyon", "Kita", "PICTURE", "1X1", "Senior Citizen", "OSCA", "PWD", "4Ps", "PAGTATASA SA ANTAS NG KABUHAYAN NG MAY NEGOSYO"];

/** The handwriting in the box under a label: one line, between its neighbours in that row. */
function valueBelow(words, label, rowLabels, printedSet) {
  const row = rowLabels.filter((l) => l !== label && sameLine(l, label)).sort((a, b) => a.cx - b.cx);
  const left = row.filter((l) => l.cx < label.cx).pop(), right = row.find((l) => l.cx > label.cx);
  const xMin = left ? (left.x1 + label.x0) / 2 : -Infinity, xMax = right ? (label.x1 + right.x0) / 2 : Infinity;
  // The box ends where the next row of printed labels starts in THIS column. Printing in a
  // neighbouring box ("Municipality" beside the Tirahan answer) is not the next row.
  const nextRow = Math.min(label.y1 + label.h * 4, ...[...printedSet]
    .filter((w) => w.y0 > label.y1 + 2 && w.cx > xMin && w.cx < xMax).map((w) => w.y0));
  const below = words.filter((w) => !printedSet.has(w) && w.cy > label.y1 && w.cy < nextRow
    && w.cx > xMin && w.cx < xMax).sort((a, b) => a.cy - b.cy);
  if (!below.length) return null;
  const line = below.filter((w) => sameLine(w, below[0])).sort((a, b) => a.x0 - b.x0);
  // A printed label of the next row is not an answer: stop if the "line" is above another label row.
  return line.length ? line : null;
}

/** The handwriting to the right of a label on the same line ("Barangay ng Negosyo: San Antonio"). */
function valueRight(words, label, printedSet) {
  const line = words.filter((w) => !printedSet.has(w) && sameLine(w, label) && w.cx > label.x1).sort((a, b) => a.x0 - b.x0);
  const out = [];
  for (const w of line) {
    const prev = out[out.length - 1] || { x1: label.x1 };
    if (w.x0 - prev.x1 > label.h * 6) break;   // a far word belongs to the next box
    out.push(w);
  }
  return out.length ? out : null;
}

const join = (ws) => (ws || []).map((w) => w.text).join(" ").replace(/\s+([.,/])/g, "$1").replace(/([/])\s+/g, "$1").trim();
const confOf = (ws) => (ws && ws.length ? ws.reduce((t, w) => t + w.conf, 0) / ws.length : 0);

/** "123 Sitio St. San Antonio San Pedro Laguna 4023" → house no., street and what is left. */
function splitAddress(line, barangays = []) {
  let rest = String(line || "").replace(/\s+/g, " ").trim();
  const out = { houseNo: "", street: "", barangay: "" };
  const m = rest.match(/^(?:blk\.?\s*\d+\s*)?(?:lot\s*)?(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.*)$/i);
  if (m) { out.houseNo = m[1]; rest = m[2]; }
  rest = rest.replace(/\b(city of\s+)?san pedro( city)?\b.*$/i, "").replace(/\blaguna\b.*$/i, "").replace(/\b\d{4}\b\s*$/, "").trim();
  const low = rest.toLowerCase();
  const brgy = barangays.map((b) => [b, low.lastIndexOf(b.toLowerCase())]).filter(([, i]) => i >= 0).sort((a, b) => b[0].length - a[0].length)[0];
  if (brgy) { out.barangay = brgy[0]; rest = rest.slice(0, brgy[1]).trim(); }
  const st = rest.match(/^(.*?\b(?:st|street|ave|avenue|road|rd|blvd|drive|dr)\b\.?)/i);
  out.street = (st ? st[1] : rest).replace(/[,\s]+$/, "").trim();
  return out;
}

/**
 * annotation: Vision's fullTextAnnotation. barangays: the City's barangay names.
 * → { fields: { last_name, first_name, middle_name, contact, address, house_no, street, barangay } , found: n }
 *   each field { value, confidence }.
 */
function readPagtatasa(annotation, { barangays = [] } = {}) {
  const words = wordsOf(annotation);
  const printed = new Set();
  const labelsOf = {};
  for (const p of PRINTED) for (const l of findLabel(words, p)) l.words.forEach((w) => printed.add(w));
  const first = (phrase, opts) => findLabel(words, phrase, opts)[0] || null;
  labelsOf.last = first("Apelyido", { notAfter: ["ng"] });
  labelsOf.firstN = first("Pangalan", { notBefore: ["Gitnang"], notAfter: ["ng"] });
  labelsOf.middle = first("Gitnang Pangalan", { notAfter: ["ng"] });
  labelsOf.tel = first("Tel # / CP #") || first("Tel") || first("CP");
  labelsOf.addr = first("Tirahan");
  labelsOf.brgy = first("Barangay ng Negosyo");
  // Every printed label is a column edge, so a value never runs into the next box.
  // A label inside a longer one ("Pangalan" in "Gitnang Pangalan", "CP" in "Tel # / CP #") is not an edge.
  const all = PRINTED.flatMap((p) => findLabel(words, p));
  const rowLabels = all.filter((l) => !all.some((o) => o !== l && o.words.length > l.words.length && l.words.every((w) => o.words.includes(w))));

  const fields = {};
  const put = (key, ws, value) => { fields[key] = { value: value ?? join(ws), confidence: ws ? +confOf(ws).toFixed(3) : 0 }; };
  const below = (l) => (l ? valueBelow(words, l, rowLabels, printed) : null);
  put("last_name", below(labelsOf.last));
  put("first_name", below(labelsOf.firstN));
  put("middle_name", below(labelsOf.middle));
  const tel = below(labelsOf.tel);
  put("contact", tel, tel ? join(tel).replace(/[^\d+]/g, "") : "");
  const addr = below(labelsOf.addr);
  put("address", addr);
  const parts = splitAddress(join(addr), barangays);
  put("house_no", parts.houseNo ? addr : null, parts.houseNo);
  put("street", parts.street ? addr : null, parts.street);
  const brgyWords = labelsOf.brgy ? valueRight(words, labelsOf.brgy, printed) : null;
  const brgyText = join(brgyWords);
  const brgyKnown = barangays.find((b) => clean(b) === clean(brgyText)) || barangays.find((b) => clean(brgyText).includes(clean(b)));
  if (brgyKnown || brgyText) put("barangay", brgyWords, brgyKnown || brgyText);
  else put("barangay", parts.barangay ? addr : null, parts.barangay);
  for (const k of ["last_name", "first_name", "middle_name", "contact", "address", "house_no", "street", "barangay"]) fields[k] ||= { value: "", confidence: 0 };
  return { fields, found: Object.values(fields).filter((f) => f.value).length };
}

module.exports = { readPagtatasa, wordsOf, findLabel, splitAddress };
