"use strict";
/**
 * OCR1-b (28 Nov) · OCR.space, the no-card reader.
 *
 * Free plan: a key by email, no billing account, 1 MB per file, 500 requests a day
 * per IP. Engine 3 reads handwriting. With isOverlayRequired the reply carries each
 * word's position, which is what the Pagtatasa reader (formReader.js) needs; the words
 * are turned into the same shape Google Cloud Vision returns, so one reader serves both.
 *
 * The key comes from OCR_SPACE_API_KEY on the server and is sent only in the request
 * header to OCR.space. It is never logged and never returned to the browser.
 * OCR.space gives no per-word confidence, so every word is marked as "check this".
 */
const ENDPOINT = "https://api.ocr.space/parse/image";
const MAX_BYTES = 1024 * 1024;               // the free plan's file limit
const NO_CONFIDENCE = 0.5;                    // below the screen's 0.85: every field is flagged for checking

const ocrSpaceKey = (env = process.env) => String(env.OCR_SPACE_API_KEY || "").trim();

/** OCR.space's ParsedResults → a Vision-shaped fullTextAnnotation (text + words with boxes). */
function toAnnotation(json) {
  const results = Array.isArray(json?.ParsedResults) ? json.ParsedResults : [];
  const words = [];
  for (const r of results) for (const line of r?.TextOverlay?.Lines || []) for (const w of line?.Words || []) {
    const text = String(w?.WordText ?? "").trim();
    const x = Number(w?.Left), y = Number(w?.Top), wd = Number(w?.Width), ht = Number(w?.Height);
    if (!text || ![x, y, wd, ht].every(Number.isFinite)) continue;
    // Engine 3 may return several words as one entry ("Apelyido Pangalan"): split it, sharing
    // the box out by length so each word keeps a position of its own.
    const parts = text.split(/\s+/).filter(Boolean);
    const total = parts.reduce((t, p) => t + p.length, 0) + Math.max(0, parts.length - 1);
    let at = 0;
    for (const p of parts) {
      const px = x + (wd * at) / total, pw = (wd * p.length) / total;
      words.push({ symbols: [...p].map((c) => ({ text: c })), confidence: NO_CONFIDENCE,
                   boundingBox: { vertices: [{ x: px, y }, { x: px + pw, y }, { x: px + pw, y: y + ht }, { x: px, y: y + ht }] } });
      at += p.length + 1;
    }
  }
  const text = results.map((r) => String(r?.ParsedText || "")).join("\n").trim();
  return { text, pages: [{ blocks: [{ paragraphs: [{ words }] }] }] };
}

const errorText = (json) => {
  const m = json?.ErrorMessage ?? json?.ParsedResults?.[0]?.ErrorMessage;
  return (Array.isArray(m) ? m.join(" ") : String(m || "")).trim();
};

/**
 * Read one image. → { annotation } or { error, status }.
 * fetchImpl is injectable for tests; the real one is Node's fetch.
 */
async function readWithOcrSpace(file, { key = ocrSpaceKey(), fetchImpl = fetch, timeoutMs = 50000, positions = true } = {}) {
  if (!key) return { error: "Recognition is not configured on this server.", status: 503 };
  if (!file?.buffer?.length) return { error: "No document was received.", status: 422 };
  if (file.buffer.length > MAX_BYTES) return { error: "The photo is over 1 MB, which the reading service does not accept. Take it at a lower resolution.", status: 422 };
  const form = new FormData();
  form.append("file", new Blob([file.buffer], { type: file.mimetype || "image/jpeg" }), file.originalname || "scan.jpg");
  form.append("OCREngine", "3");
  // OCR1f: word positions make Engine 3 2-3 times slower; only the Pagtatasa reader uses them.
  form.append("isOverlayRequired", positions ? "true" : "false");
  // OCR1d: no auto-rotation or upscaling; both add time, and a form photo is upright and large enough.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(ENDPOINT, { method: "POST", headers: { apikey: key }, body: form, signal: ctl.signal });
  } catch (e) {
    return { error: e?.name === "AbortError" ? "The reading service took too long. Try again, or type the details." : "The reading service could not be reached. Type the details from the scan.", status: 502 };
  } finally { clearTimeout(timer); }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok || !json) return { error: `The reading service refused the request (${res.status}). Type the details from the scan.`, status: 502 };
  if (json.IsErroredOnProcessing || Number(json.OCRExitCode) >= 3) {
    const why = errorText(json);
    return { error: `The reading service could not read this photo${why ? `: ${why.slice(0, 200)}` : "."}`, status: 502 };
  }
  return { annotation: toAnnotation(json) };
}

module.exports = { readWithOcrSpace, toAnnotation, ocrSpaceKey, MAX_BYTES, ENDPOINT, NO_CONFIDENCE };
