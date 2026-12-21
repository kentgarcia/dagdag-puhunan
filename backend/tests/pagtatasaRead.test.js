"use strict";
// OCR1h · reading the application photo: the quick text pass first, word positions only when it is not enough.
const test = require("node:test");
const assert = require("node:assert");
const { readPagtatasaPhoto } = require("../src/lib/pagtatasaRead");

const BARANGAYS = ["San Antonio", "Narra"];
const file = () => ({ buffer: Buffer.alloc(500, 1), mimetype: "image/jpeg", originalname: "form.jpg" });
const TABLE = `| Petsa | Barangay ng Negosyo: |\n|---|---|\n| 12/05/2026 | San Antonio |\n| Apelyido | Pangalan | Gitnang Pangalan |\n| Villareal | Rosario | Dimagiba |\n| Tel # / CP # | Kapanganakan |\n| 0917 555 0142 | 03/14/1984 |`;
const FLAT = "Apelyido\nPangalan\nVillareal\nRosario\nBarangay ng Negosyo:\nSan Antonio";
const W = (WordText, Left, Top, Height = 16) => ({ WordText, Left, Top, Height, Width: Math.round(WordText.length * Height * 0.55) });
// Word positions for the same form, but with no phone box: the positions reading finds 4 boxes.
const POSITIONS = { OCRExitCode: 1, ParsedResults: [{ ParsedText: FLAT, TextOverlay: { Lines: [
  { Words: [W("Apelyido", 700, 557), W("Pangalan", 917, 557), W("Gitnang", 1132, 557), W("Pangalan", 1201, 557)] },
  { Words: [W("Villareal", 682, 575, 22), W("Rosario", 918, 575, 22), W("Dimagiba", 1163, 575, 22)] },
  { Words: [W("Barangay", 870, 462), W("ng", 947, 462), W("Negosyo:", 970, 462), W("San", 1050, 460, 22), W("Antonio", 1100, 460, 22)] }] } }] };
const textReply = (t) => ({ OCRExitCode: 1, IsErroredOnProcessing: false, ParsedResults: [{ ParsedText: t }] });

/** A fake OCR.space: answers by whether word positions were asked for, and counts the calls. */
function service({ text = textReply(TABLE), positions = POSITIONS, status1, status2 } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const withPositions = opts.body.get("isOverlayRequired") === "true";
    calls.push(withPositions ? "positions" : "text");
    const status = withPositions ? status2 : status1;
    if (status) return { ok: false, status, json: async () => null };
    return { ok: true, status: 200, json: async () => (withPositions ? positions : text) };
  };
  return { calls, ocr: { key: "test-key", fetchImpl } };
}

test("OCR1h a table that gives both names, a phone and the barangay is the whole read: one request, no word positions", async () => {
  const s = service();
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.deepEqual(s.calls, ["text"]);
  assert.equal(r.via, "text");
  assert.equal(r.read.fields.last_name.value, "Villareal");
  assert.equal(r.read.fields.contact.value, "09175550142");
  assert.equal(r.passes.length, 1);
  assert.equal(r.passes[0].positions, false);
});

test("OCR1h text that is not a table falls back to word positions", async () => {
  const s = service({ text: textReply(FLAT) });
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.deepEqual(s.calls, ["text", "positions"]);
  assert.equal(r.via, "positions");
  assert.equal(r.read.fields.last_name.value, "Villareal");
  assert.equal(r.read.fields.barangay.value, "San Antonio");
  assert.equal(r.passes.length, 2);
});

test("OCR1h a service error on the quick pass still gets the positions pass", async () => {
  const s = service({ status1: 502 });
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.deepEqual(s.calls, ["text", "positions"]);
  assert.equal(r.via, "positions");
});

test("OCR1h no key, or a file the service will not take, is answered at once, not tried twice", async () => {
  const none = service();
  const a = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: { ...none.ocr, key: "" } });
  assert.equal(a.status, 503); assert.deepEqual(none.calls, []);
  const big = service();
  const b = await readPagtatasaPhoto({ ...file(), buffer: Buffer.alloc(1024 * 1024 + 1) }, { barangays: BARANGAYS, ocr: big.ocr });
  assert.equal(b.status, 422); assert.deepEqual(big.calls, []);
});

test("OCR1h when the positions pass fails, the quick pass's partial reading is kept, not thrown away", async () => {
  const partial = textReply("| Apelyido | Pangalan |\n|---|---|\n| Villareal | Rosario |");
  const s = service({ text: partial, status2: 502 });
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.deepEqual(s.calls, ["text", "positions"]);
  assert.ok(!r.error);
  assert.equal(r.via, "text");
  assert.equal(r.read.fields.last_name.value, "Villareal");
  assert.equal(r.passes[1].error, 502);
});

test("OCR1h when both passes fail, the error is the service's", async () => {
  const s = service({ status1: 502, status2: 502 });
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.equal(r.status, 502); assert.ok(r.error);
});

test("OCR1h the quick pass is kept when it found more boxes than the positions pass", async () => {
  // The table has the names and address but no phone (so it is not 'complete'); positions finds only two names.
  const rich = textReply("| Apelyido | Pangalan | Gitnang Pangalan |\n|---|---|---|\n| Villareal | Rosario | Dimagiba |\n| Tirahan |\n| 47 Sampaguita St., San Antonio |");
  const sparse = { OCRExitCode: 1, ParsedResults: [{ ParsedText: "x", TextOverlay: { Lines: [
    { Words: [W("Apelyido", 700, 557), W("Pangalan", 917, 557)] }, { Words: [W("Villareal", 682, 575, 22), W("Rosario", 918, 575, 22)] }] } }] };
  const s = service({ text: rich, positions: sparse });
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.deepEqual(s.calls, ["text", "positions"]);
  assert.equal(r.via, "text");
  assert.equal(r.read.fields.street.value, "Sampaguita St.");
  assert.ok(r.read.found > 2);
});

test("OCR1h OCR_FORM_READ=positions keeps the earlier single pass", async () => {
  const s = service();
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr, mode: "positions" });
  assert.deepEqual(s.calls, ["positions"]);
  assert.equal(r.via, "positions");
});

test("OCR1h a photo with no text at all is answered after one request", async () => {
  const s = service({ text: textReply("") });
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: s.ocr });
  assert.deepEqual(s.calls, ["text"]);
  assert.equal(r.annotation.text, "");
});

test("OCR1h a late second pass is not started when too little of the minute is left", async () => {
  let now = 0;
  const s = service({ text: textReply(FLAT) });
  const slow = { ...s.ocr, fetchImpl: async (u, o) => { now += 50000; return s.ocr.fetchImpl(u, o); } };
  const r = await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: slow, clock: () => now });
  assert.deepEqual(s.calls, ["text"]);
  assert.equal(r.via, "text");
});

test("OCR1h every request can be cut off, so a stuck service cannot hold the route past its minute", async () => {
  const seen = [];
  const s = service({ text: textReply(FLAT) });
  const fetchImpl = async (u, o) => { seen.push(o.signal); return s.ocr.fetchImpl(u, o); };
  await readPagtatasaPhoto(file(), { barangays: BARANGAYS, ocr: { ...s.ocr, fetchImpl } });
  assert.equal(seen.length, 2);
  assert.ok(seen.every((sig) => sig && typeof sig.aborted === "boolean"));
});
