"use strict";
/**
 * Kuwaderno AI · reading a page of a sales notebook (N1).
 *
 * Input: the recognised lines of one photographed page, each with the
 * recognition engine's confidence (0–1). Output: one entry per line that holds
 * a day's sales, the page total, and checks a person can act on.
 *
 * Kept deliberately simple and explainable:
 *   - an amount is the LAST number on a line (₱, P or Php in front allowed,
 *     commas and centavos allowed), because that is how vendors write
 *     "Nov 3 ...... 1,250"
 *   - a day is a number from 1 to 31 at the start of a line, alone or after a
 *     month name or a date like 3/11 (written without spaces; "1 - 1,200" is
 *     day 1, ₱1,200, not the date 1-1)
 *   - a line saying total / kabuuan / suma is the borrower's own total: it is not
 *     added in, it is compared with ours, and a difference is pointed out
 *   - every entry below the confidence floor is marked for a person to check;
 *     nothing is saved until a person confirms the month's total
 */

const CONFIDENCE_FLOOR = 0.85;
const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|enero|pebrero|marso|abril|mayo|hunyo|hulyo|agosto|setyembre|oktubre|nobyembre|disyembre";
const TOTAL_WORDS = /\b(total|kabuuan|suma|sum|kabuuang)\b/i;
const AMOUNT_AT_END = /(?:₱|php|p)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*[^\d\s]{0,3}\s*$/i;
const DAY_AT_START = new RegExp(`^\\s*(?:(?:${MONTHS})[a-z]*\\.?\\s*)?(\\d{1,2})(?:[\\/\\-.]\\d{1,2}(?:[\\/\\-.]\\d{2,4})?)?\\b`, "i");

const toAmount = (whole, cents) => Number(String(whole).replace(/,/g, "")) + (cents ? Number(cents.padEnd(2, "0")) / 100 : 0);

/** lines: [{ text, confidence }] or plain strings (confidence then unknown, treated as needing a check). */
function parseNotebook(lines) {
  const entries = [];
  let writtenTotal = null;
  for (const raw of lines || []) {
    const text = String(typeof raw === "string" ? raw : raw?.text || "").replace(/\s+/g, " ").trim();
    const confidence = typeof raw === "object" && typeof raw?.confidence === "number" ? raw.confidence : 0;
    if (!text) continue;
    const m = AMOUNT_AT_END.exec(text);
    if (!m) continue;
    const amount = toAmount(m[1], m[2]);
    if (TOTAL_WORDS.test(text)) { writtenTotal = amount; continue; }
    // The amount must not be the day number itself ("Nov 3" alone is a heading, not a sale).
    const d = DAY_AT_START.exec(text);
    if (d && d.index + d[0].length > m.index) continue;   // the only number is the day: a heading, not a sale
    const day = d && Number(d[1]) >= 1 && Number(d[1]) <= 31 ? Number(d[1]) : null;
    if (!(amount > 0) || amount > 1000000) continue;
    entries.push({ line: text, day, amount: Math.round(amount * 100) / 100, confidence: Math.round(confidence * 1000) / 1000,
                   check: confidence < CONFIDENCE_FLOOR });
  }
  const total = Math.round(entries.reduce((t, e) => t + e.amount, 0) * 100) / 100;
  const days = new Set(entries.filter((e) => e.day != null).map((e) => e.day)).size || entries.length;
  const mismatch = writtenTotal != null && Math.abs(writtenTotal - total) >= 1;
  const confidence = entries.length ? Math.round(entries.reduce((t, e) => t + e.confidence, 0) / entries.length * 1000) / 1000 : 0;
  return { entries, total, days, writtenTotal, mismatch, confidence, toCheck: entries.filter((e) => e.check).length };
}

/**
 * Groups Google Vision's fullTextAnnotation into lines with the average symbol
 * confidence of each, using the words' line breaks.
 */
function linesFromVision(annotation) {
  const lines = [];
  let cur = { text: "", scores: [] };
  const flush = () => { if (cur.text.trim()) lines.push({ text: cur.text.trim(), confidence: cur.scores.length ? cur.scores.reduce((a, b) => a + b, 0) / cur.scores.length : 0 }); cur = { text: "", scores: [] }; };
  for (const page of annotation?.pages || []) for (const block of page.blocks || [])
    for (const para of block.paragraphs || []) for (const word of para.words || []) {
      for (const sym of word.symbols || []) {
        cur.text += sym.text;
        if (typeof sym.confidence === "number") cur.scores.push(sym.confidence);
        const brk = sym.property?.detectedBreak?.type;
        if (brk === "SPACE" || brk === "SURE_SPACE") cur.text += " ";
        if (brk === "EOL_SURE_SPACE" || brk === "LINE_BREAK") flush();
      }
    }
  flush();
  if (!lines.length && annotation?.text) return annotation.text.split("\n").map((t) => ({ text: t, confidence: 0 }));
  return lines;
}

module.exports = { parseNotebook, linesFromVision, CONFIDENCE_FLOOR };
