"use strict";
/**
 * OCR1h (21 Dec) · reading the Pagtatasa photo in the fewest seconds that stay accurate.
 *
 * Measured on OCR.space's free plan, the same image of the form: Engine 3 with word
 * positions took 19 s, without them 4 s. The positions are what formReader.js needs, but
 * Engine 3's text already holds the form as a table (formText.js). So:
 *
 *   pass 1  Engine 3, no positions (about 4 s), read the table.
 *           Both names, a phone number and the barangay found → done.
 *   pass 2  only when pass 1 is not enough: Engine 3 with positions, read by position
 *           (formReader.js) as before. Whichever pass found more boxes wins.
 *
 * OCR_FORM_READ=positions keeps the old single pass, for a form where the table path
 * proves unreliable. Nothing here changes what the person sees: every value is still
 * marked "check this" and nothing is saved without them confirming it.
 *
 * The whole read stays inside the route's 60 s (vercel.json): a late pass 2 is not started
 * when too little time is left, and the pass-1 result is returned instead.
 */
const { readWithOcrSpace } = require("./ocrSpace");
const { readPagtatasa } = require("./formReader");
const { readPagtatasaTable, isComplete } = require("./formText");

const BUDGET_MS = 55000;          // the route may run 60 s
const FIRST_PASS_MS = 20000;      // pass 1 normally takes ~4 s; past 20 s the service is struggling
const MIN_SECOND_PASS_MS = 8000;  // not worth starting with less left

/**
 * file: the uploaded image. → { annotation, read, via, passes } or { error, status, passes }.
 *   via: "text" (pass 1 table) | "positions" (pass 2, or the OCR_FORM_READ=positions switch).
 *   passes: [{ positions, ms, found?, error? }] for the audit trail.
 * ocr: options for readWithOcrSpace (key, fetchImpl) · clock: () => ms, for tests.
 */
async function readPagtatasaPhoto(file, { barangays = [], mode = process.env.OCR_FORM_READ, ocr = {}, clock = Date.now,
                                          budgetMs = BUDGET_MS, firstPassMs = FIRST_PASS_MS } = {}) {
  const t0 = clock();
  const passes = [];
  const left = () => budgetMs - (clock() - t0);
  const run = async (positions, timeoutMs) => {
    const t = clock();
    const r = await readWithOcrSpace(file, { ...ocr, positions, timeoutMs });
    passes.push({ positions, ms: clock() - t, ...(r.error ? { error: r.status } : {}) });
    return r;
  };

  let early = null;
  if (String(mode || "").toLowerCase() !== "positions") {
    const r1 = await run(false, Math.min(firstPassMs, left()));
    // Not configured, or a file the service will not take: the same answer comes back on a second try.
    if (r1.error && (r1.status === 503 || r1.status === 422)) return { error: r1.error, status: r1.status, passes };
    if (r1.annotation) {
      // Nothing readable at all: a second pass over the same photo will not find text either.
      if (!r1.annotation.text) return { annotation: r1.annotation, read: null, via: "text", passes };
      const read = readPagtatasaTable(r1.annotation.text, { barangays });
      passes[passes.length - 1].found = read.found;
      early = { annotation: r1.annotation, read, via: "text", passes };
      if (isComplete(read)) return early;
    }
  }

  // Pass 2 (or the only pass): word positions, the earlier method.
  if (early && left() < MIN_SECOND_PASS_MS) return early;
  const r2 = await run(true, Math.max(1000, left()));
  if (r2.error) return early || { error: r2.error, status: r2.status, passes };
  const read = readPagtatasa(r2.annotation, { barangays });
  passes[passes.length - 1].found = read.found;
  // A tie goes to the positions reading, the method that was in use before.
  if (early && early.read.found > read.found) return early;
  return { annotation: r2.annotation, read, via: "positions", passes };
}

module.exports = { readPagtatasaPhoto, BUDGET_MS, FIRST_PASS_MS };
