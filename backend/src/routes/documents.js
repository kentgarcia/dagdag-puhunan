"use strict";
/**
 * Document evidence and OCR.
 *
 * Files go to Supabase Storage; only metadata is stored in a row. That split is
 * what makes retrieval, previewing and permission checks tractable — the
 * browser-storage version of this hit its quota after eight documents.
 *
 * The bucket is private. A file is reached through a short-lived signed URL
 * issued only after the same permission check the table would apply.
 */
const express = require("express");
const { admin, unwrap } = require("../lib/db");
const { authenticate, require: requireCap, can } = require("../middleware/auth");
const { BUCKET, handleUpload, extensionFor } = require("../lib/upload");
const crypto = require("crypto");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");

const router = express.Router();
router.use(authenticate);

// Type and size rules are shared with assisted applications (lib/upload.js).


// Never sent to the browser: where a file sits in the bucket.
const publicDoc = ({ storage_path, ...d }) => d;

/**
 * GET /api/documents?application_id= — an application's documents (IMP-03).
 * Read as the caller, so 002's docs_read decides: staff, or the borrower the
 * application belongs to. Replaced files are listed too, marked superseded.
 */
router.get("/", asyncRoute(async (req, res) => {
  // One of the two: an application's documents, or an investigation's evidence.
  const appId = Number(req.query.application_id);
  const invId = Number(req.query.investigation_id);
  const byApp = Number.isInteger(appId) && appId > 0;
  const byInv = Number.isInteger(invId) && invId > 0;
  if (byApp === byInv) return res.status(422).json({ error: "Give application_id or investigation_id." });
  let q = req.db.from("documents")
    .select("id, application_id, investigation_id, doc_type, file_name, mime_type, byte_size, uploaded_by, uploaded_at, witness_name, superseded_by, superseded_at, superseded_reason");
  q = byApp ? q.eq("application_id", appId) : q.eq("investigation_id", invId);
  const rows = unwrap(await q.order("id", { ascending: true }), "read documents");
  res.json({ data: (rows || []).map(publicDoc) });
}));

/** POST /api/documents — attach evidence to an application or investigation. */
router.post("/", requireCap("app.ci", "app.verify", "ocr.upload"), handleUpload("file"),
  asyncRoute(async (req, res) => {
    if (!req.file) return res.status(422).json({ error: "No file was received." });
    const { application_id, investigation_id, doc_type, witness_name } = req.body;
    if (!application_id && !investigation_id) {
      return res.status(422).json({ error: "A document must belong to an application or an investigation." });
    }
    // IMP-08: a replacement names the file it replaces and why (migration 012).
    const replaces = req.body.replaces ? Number(req.body.replaces) : null;
    const reason = String(req.body.reason || "").trim();
    if (replaces && reason.length < 5) return res.status(422).json({ error: "Say why the document is being replaced (at least 5 characters)." });
    // R1: a thumbmarked form is consent evidence for an assisted application.
    // Only staff who encode on a borrower's behalf may add one (for instance a
    // clearer copy); the first one arrives with the application itself.
    const isThumbmark = doc_type === "Thumbmark Form";
    if (isThumbmark && !(can(req.user.role, "app.encode") && application_id)) {
      await audit.refused(req, { module: "Documents", action: "Attempted to attach a thumbmarked form without permission" });
      return res.status(403).json({ error: "Only staff who encode applications for borrowers can attach a thumbmarked form." });
    }

    // A random key for thumbmarked forms: the borrower's file name never becomes a path.
    const key = isThumbmark
      ? `${application_id}/thumbmark-${crypto.randomUUID()}${extensionFor(req.file.mimetype)}`
      : `${application_id || "inv-" + investigation_id}/${Date.now()}-${req.file.originalname.replace(/[^\w.-]/g, "_")}`;
    const { error: upErr } = await admin().storage.from(BUCKET)
      .upload(key, req.file.buffer, { contentType: req.file.mimetype, upsert: false });
    if (upErr) return res.status(502).json({ error: "The file could not be stored." });

    const data = unwrap(await req.db.from("documents").insert({
      application_id: application_id ? Number(application_id) : null,
      investigation_id: investigation_id ? Number(investigation_id) : null,
      doc_type: doc_type || "Other",
      file_name: req.file.originalname, mime_type: req.file.mimetype,
      byte_size: req.file.size, storage_path: key, uploaded_by: req.user.full_name,
      witness_name: String(witness_name || "").trim().slice(0, 120) || null,
    }).select().single(), "record document");

    if (replaces) {
      // The database checks both files belong to one application, the old one is
      // not already replaced, and the file is not locked. If it refuses, the new
      // upload is removed again so nothing is half-saved.
      const { error: supErr } = await req.db.rpc("supersede_document", { p_old: replaces, p_new: data.id, p_reason: reason });
      if (supErr) {
        await admin().from("documents").delete().eq("id", data.id);
        await admin().storage.from(BUCKET).remove([key]).catch(() => {});
        return res.status(supErr.code === "42501" ? 403 : 409).json({ error: supErr.message });
      }
    }

    if (isThumbmark) {
      const { data: app } = await req.db.from("loan_applications").select("ref").eq("id", Number(application_id)).maybeSingle();
      if (app?.ref) await req.db.rpc("record_on_behalf", { p_ref: app.ref, p_event: "Thumbmarked form attached" });
    }
    // A thumbmarked form's file name is kept out of the log.
    await audit.record(req, { module: "Documents", action: `Attached document evidence — ${data.doc_type}`,
                              record: isThumbmark ? `application ${application_id}` : data.file_name });
    res.status(201).json({ data: publicDoc(data) });
  }));

/** GET /api/documents/:id/url — a signed URL, valid for five minutes. */
router.get("/:id/url", asyncRoute(async (req, res) => {
  // Reading through the user's client first means RLS decides whether they may
  // see this row at all. Only then is a URL minted.
  const doc = unwrap(await req.db.from("documents").select("*").eq("id", req.params.id).single(), "read");
  const { data, error } = await admin().storage.from(BUCKET).createSignedUrl(doc.storage_path, 300);
  if (error) return res.status(502).json({ error: "The file could not be retrieved." });
  // R1: each viewing is logged; a thumbmarked form's file name is kept out of the log.
  await audit.record(req, { module: "Documents", action: `Viewed document — ${doc.doc_type}`,
                            record: doc.doc_type === "Thumbmark Form" ? `application ${doc.application_id}` : doc.file_name });
  res.json({ url: data.signedUrl, expires_in: 300, file_name: doc.file_name, mime_type: doc.mime_type });
}));

/** DELETE /api/documents/:id */
router.delete("/:id", requireCap("app.ci"), asyncRoute(async (req, res) => {
  const doc = unwrap(await req.db.from("documents").select("*").eq("id", req.params.id).single(), "read");
  // R1: consent evidence is never deleted (the database refuses it too: 008 docs_delete).
  if (doc.doc_type === "Thumbmark Form") {
    return res.status(403).json({ error: "A thumbmarked form is the borrower's consent record and cannot be removed." });
  }
  // The row goes first, as the caller, so the database's rule (011 docs_delete:
  // investigation evidence only) decides. The stored file is removed only once
  // the row is gone; the old order removed the file even when the row stayed.
  const gone = unwrap(await req.db.from("documents").delete().eq("id", doc.id).select("id"), "delete");
  if (!gone || !gone.length) return res.status(403).json({ error: "This document cannot be removed." });
  await admin().storage.from(BUCKET).remove([doc.storage_path]).catch(() => {});
  await audit.record(req, { module: "Documents", action: "Removed document evidence",
                            record: doc.file_name, previousValue: doc.doc_type });
  res.json({ ok: true });
}));

/**
 * POST /api/documents/ocr — handwriting recognition.
 *
 * The Vision credential lives here because a key in the browser bundle is
 * readable by anyone who opens the page and billable to the project's account.
 */
// OCR1 (28 Nov): the key may be a Vercel setting (lib/vision.js); everyone who may encode
// an application on a borrower's behalf may read its scan, not only the Coop Officer.
const { visionConfig } = require("../lib/vision");
const { readPagtatasa, wordsOf } = require("../lib/formReader");
const { readWithOcrSpace, ocrSpaceKey } = require("../lib/ocrSpace");
const { readPagtatasaPhoto } = require("../lib/pagtatasaRead");
const { readLabels } = require("../lib/labelReader");
const BARANGAY_NAMES = Object.keys(require("../lib/barangayCoords"));
const OCR_CAPS = ["ocr.digitize", "app.encode"];
let visionClient = null;
// OCR1h: the Google library takes 1.5-2 s to load and only the fallback reader needs it, so it is
// loaded on first use, not by every API start (the notebook route loads it the same way).
const visionLib = () => require("@google-cloud/vision");

/** GET /api/documents/ocr/status — may this session's scans be read? Says nothing about the key. */
router.get("/ocr/status", requireCap(...OCR_CAPS), (req, res) => {
  res.json({ available: Boolean(ocrSpaceKey() || visionConfig().config) });
});

router.post("/ocr", requireCap(...OCR_CAPS), handleUpload("document"),
  asyncRoute(async (req, res) => {
    if (!req.file) return res.status(422).json({ error: "No document was received." });
    // OCR1-b: OCR.space (free, no card) when its key is set; Google Cloud Vision otherwise.
    const useOcrSpace = Boolean(ocrSpaceKey());
    const { config, reason } = useOcrSpace ? { config: null, reason: "" } : visionConfig();
    if (!useOcrSpace && !config) return res.status(503).json({ error: reason });
    if (!/^image\//.test(req.file.mimetype)) {
      return res.status(422).json({ error: "Automatic reading works on a photo (JPG, PNG or WebP). A PDF is saved but not read; type the details." });
    }
    const docType = String(req.body.docType || "loan_application_form");
    let annotation, engine, formRead = null;
    if (useOcrSpace && docType === "pagtatasa") {
      // OCR1h: the application form: a quick read of the text first, word positions only if that is not enough.
      const r = await readPagtatasaPhoto(req.file, { barangays: BARANGAY_NAMES });
      if (r.error) return res.status(r.status).json({ error: r.error });
      annotation = r.annotation; formRead = r; engine = "ocr.space:engine3";
    } else if (useOcrSpace) {
      const read = await readWithOcrSpace(req.file, { positions: false });
      if (read.error) return res.status(read.status).json({ error: read.error });
      annotation = read.annotation; engine = "ocr.space:engine3";
    } else {
      visionClient = visionClient || new (visionLib().ImageAnnotatorClient)(config);
      // documentTextDetection is the handwriting-capable model. The default,
      // textDetection, is tuned for printed signage and does badly on cursive.
      const [result] = await visionClient.documentTextDetection({
        image: { content: req.file.buffer },
        imageContext: { languageHints: ["en", "fil"] },
      });
      annotation = result.fullTextAnnotation; engine = "google-cloud-vision:documentTextDetection";
    }
    if (!annotation?.text) {
      return res.status(422).json({ error: "No readable text was found. Retake the photo in better light." });
    }

    const confidenceFor = (pages, matched) => {
      const want = matched.replace(/\s+/g, "").toLowerCase();
      const scores = [];
      for (const page of pages || []) for (const block of page.blocks || [])
        for (const para of block.paragraphs || []) for (const word of para.words || []) {
          const text = (word.symbols || []).map((s) => s.text).join("");
          if (text && want.includes(text.toLowerCase()))
            for (const sym of word.symbols || []) if (typeof sym.confidence === "number") scores.push(sym.confidence);
        }
      return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0.5;
    };

    // OCR1: the program's own form, box by box: by its table (formText.js) or by word position (formReader.js).
    if (docType === "pagtatasa") {
      const read = formRead?.read || readPagtatasa(annotation, { barangays: BARANGAY_NAMES });
      const via = formRead ? formRead.via : "positions";
      const took = formRead ? formRead.passes.map((p) => `${p.positions ? "positions" : "text"} ${Math.round(p.ms / 100) / 10}s`).join(", ") : "";
      await audit.record(req, { module: "Applications", action: "Read an application form scan (OCR)",
                                record: `${read.found} field(s) read (${via}${took ? `: ${took}` : ""})` });
      // When no box matched, say what came back (the words and where), so the reader can be tuned
      // to this form. It is the same text the person is looking at on the scan; it is not logged.
      const diagnostic = read.found ? undefined : (() => {
        const ws = wordsOf(annotation);
        return { words: ws.length, text: String(annotation?.text || "").slice(0, 600),
                 sample: ws.slice(0, 60).map((w) => [w.text, Math.round(w.x0), Math.round(w.y0), Math.round(w.x1 - w.x0), Math.round(w.h)]) };
      })();
      return res.json({ fields: read.fields, layout: "pagtatasa", engine, via, ...(diagnostic ? { diagnostic } : {}) });
    }

    // OCR1g: "LABEL value" lines, each value ending at its line (lib/labelReader.js).
    const read = readLabels(annotation.text, { barangays: BARANGAY_NAMES });
    const fields = {};
    for (const key of ["applicant_name", "loan_amount", "date_submitted", "purpose", "barangay"]) {
      const value = read[key] || "";
      // An unmatched field reports zero rather than being omitted, so the
      // reviewer sees an empty box to fill instead of a missing row.
      fields[key] = { value, confidence: value ? confidenceFor(annotation.pages, value) : 0 };
    }

    await audit.record(req, { module: "OCR Digitizer", action: "Ran document recognition",
                              record: req.body.docType || "loan_application_form" });
    res.json({ fields, engine });
  }));

module.exports = router;
