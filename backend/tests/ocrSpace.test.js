"use strict";
// OCR1-b · OCR.space: its word positions feed the same Pagtatasa reader; limits and failures are plain.
const test = require("node:test");
const assert = require("node:assert");
const { readWithOcrSpace, toAnnotation, ENDPOINT } = require("../src/lib/ocrSpace");
const { readPagtatasa } = require("../src/lib/formReader");

const W = (WordText, Left, Top, Height = 16) => ({ WordText, Left, Top, Height, Width: Math.round(WordText.length * Height * 0.55) });
const REPLY = { OCRExitCode: 1, IsErroredOnProcessing: false, ParsedResults: [{ FileParseExitCode: 1, ParsedText: "Apelyido Pangalan Gitnang Pangalan\nMagdadayong Samantha Burgos",
  TextOverlay: { HasOverlay: true, Lines: [
    { Words: [W("Apelyido", 700, 557), W("Pangalan", 917, 557), W("Gitnang", 1132, 557), W("Pangalan", 1201, 557)] },
    { Words: [W("Magdadayong", 682, 575, 22), W("Samantha", 918, 575, 22), W("Burgos", 1163, 575, 22)] },
    { Words: [W("Barangay", 870, 462), W("ng", 947, 462), W("Negosyo:", 970, 462), W("San", 1050, 460, 22), W("Antonio", 1100, 460, 22)] }] } }] };
const file = (bytes = 500, mimetype = "image/jpeg") => ({ buffer: Buffer.alloc(bytes, 1), mimetype, originalname: "form.jpg" });
const okFetch = (json, status = 200, seen = {}) => async (url, opts) => { seen.url = url; seen.opts = opts; return { ok: status < 400, status, json: async () => json }; };

test("OCR1-b OCR.space words become positioned words the Pagtatasa reader can use", () => {
  const { fields } = readPagtatasa(toAnnotation(REPLY), { barangays: ["San Antonio", "Narra"] });
  assert.equal(fields.last_name.value, "Magdadayong");
  assert.equal(fields.first_name.value, "Samantha");
  assert.equal(fields.middle_name.value, "Burgos");
  assert.equal(fields.barangay.value, "San Antonio");
  assert.ok(fields.first_name.confidence < 0.85, "no confidence from OCR.space: every field is flagged for checking");
});

test("OCR1-b the key goes in the apikey header to OCR.space, with Engine 3 and word positions", async () => {
  const seen = {};
  const r = await readWithOcrSpace(file(), { key: "test-key", fetchImpl: okFetch(REPLY, 200, seen) });
  assert.ok(r.annotation);
  assert.equal(seen.url, ENDPOINT);
  assert.equal(seen.opts.headers.apikey, "test-key");
  assert.equal(seen.opts.body.get("OCREngine"), "3");
  assert.equal(seen.opts.body.get("isOverlayRequired"), "true");
  assert.equal(seen.opts.body.get("apikey"), null, "the key is not in the form body");
});

test("OCR1-b no key, an empty file and a file over 1 MB are refused before calling OCR.space", async () => {
  let called = 0; const f = async () => { called++; return { ok: true, status: 200, json: async () => REPLY }; };
  assert.equal((await readWithOcrSpace(file(), { key: "", fetchImpl: f })).status, 503);
  assert.equal((await readWithOcrSpace({ buffer: Buffer.alloc(0) }, { key: "k", fetchImpl: f })).status, 422);
  const big = await readWithOcrSpace(file(1024 * 1024 + 1), { key: "k", fetchImpl: f });
  assert.equal(big.status, 422); assert.match(big.error, /1 MB/);
  assert.equal(called, 0);
});

test("OCR1-b a failure from OCR.space is reported plainly, without the key", async () => {
  const e1 = await readWithOcrSpace(file(), { key: "secret-k", fetchImpl: okFetch({ IsErroredOnProcessing: true, ErrorMessage: ["Unable to recognize the file type"] }) });
  assert.equal(e1.status, 502); assert.match(e1.error, /Unable to recognize/); assert.ok(!e1.error.includes("secret-k"));
  const e2 = await readWithOcrSpace(file(), { key: "k", fetchImpl: okFetch(null, 403) });
  assert.equal(e2.status, 502); assert.match(e2.error, /403/);
  const e3 = await readWithOcrSpace(file(), { key: "k", fetchImpl: async () => { throw new Error("ENOTFOUND"); } });
  assert.equal(e3.status, 502); assert.match(e3.error, /could not be reached/);
});

test("OCR1-b an Engine 3 entry holding several words is split, so labels still match", () => {
  const line = { OCRExitCode: 1, ParsedResults: [{ TextOverlay: { Lines: [
    { Words: [{ WordText: "Apelyido Pangalan", Left: 700, Top: 557, Height: 16, Width: 300 }] },
    { Words: [{ WordText: "Magdadayong", Left: 682, Top: 575, Height: 22, Width: 150 }, { WordText: "Samantha", Left: 900, Top: 575, Height: 22, Width: 110 }] }] } }] };
  const { fields } = readPagtatasa(toAnnotation(line));
  assert.equal(fields.last_name.value, "Magdadayong");
  assert.equal(fields.first_name.value, "Samantha");
});

test("OCR1f other documents are read without word positions (faster); the text still comes back", async () => {
  const seen = {};
  const r = await readWithOcrSpace(file(), { key: "k", positions: false, fetchImpl: okFetch({ OCRExitCode: 1, ParsedResults: [{ ParsedText: "Name: Juan Dela Cruz\nAmount: 2,500" }] }, 200, seen) });
  assert.equal(seen.opts.body.get("isOverlayRequired"), "false");
  assert.match(r.annotation.text, /Juan Dela Cruz/);
});
