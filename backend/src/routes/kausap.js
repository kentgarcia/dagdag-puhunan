"use strict";
/**
 * Kausap's optional local language model, through the server.
 *
 * The browser's built-in engine answers every question from the records. This
 * route only lets a local model (Ollama, on this computer or the LGU's own
 * server) do two narrow jobs: pick the question type of a freely worded
 * question, and smooth the wording of a reply. Nothing goes to an outside
 * service: OLLAMA_URL defaults to this machine. No borrower record is sent for
 * the question type; a reply to smooth is checked so no number changes.
 *
 * .env: OLLAMA_URL=http://127.0.0.1:11434  OLLAMA_MODEL=llama3.2:3b
 */
const express = require("express");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const K = require("../lib/kausap");

const router = express.Router();
router.use(authenticate);
const URL_ = () => (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
const MODEL = () => process.env.OLLAMA_MODEL || "llama3.2:3b";
const local = (u) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u);

async function chat(messages, timeoutMs = 12000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${URL_()}/api/chat`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL(), messages, stream: false, options: { temperature: 0 } }) });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.message?.content || null;
  } catch { return null; } finally { clearTimeout(t); }
}

/** GET /api/kausap/status — is a local model reachable? */
router.get("/status", requireCap("view.program", "payment.record"), asyncRoute(async (req, res) => {
  if (!local(URL_())) return res.json({ available: false, reason: "OLLAMA_URL must point to this computer or the LGU's own network." });
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 2500);
  try {
    const r = await fetch(`${URL_()}/api/tags`, { signal: ctl.signal });
    const j = r.ok ? await r.json() : null;
    const has = (j?.models || []).some((m) => m.name === MODEL() || m.model === MODEL());
    res.json({ available: !!has, model: MODEL(), reason: has ? "" : `Model ${MODEL()} is not installed (ollama pull ${MODEL()}).` });
  } catch { res.json({ available: false, model: MODEL(), reason: "Ollama is not running." }); } finally { clearTimeout(t); }
}));

/** POST /api/kausap/intent { message } → { intent | null } */
router.post("/intent", requireCap("view.program", "payment.record"), asyncRoute(async (req, res) => {
  const message = String(req.body?.message || "").slice(0, 400);
  if (!message.trim()) return res.status(422).json({ error: "Ask a question." });
  if (!local(URL_())) return res.json({ intent: null });
  res.json({ intent: K.parseIntent(await chat(K.intentPrompt(message))) });
}));

/** POST /api/kausap/rephrase { text } → { text } (unchanged unless every number survives) */
router.post("/rephrase", requireCap("view.program", "payment.record"), asyncRoute(async (req, res) => {
  const text = String(req.body?.text || "").slice(0, 1200);
  if (!text.trim()) return res.status(422).json({ error: "Nothing to rephrase." });
  if (!local(URL_())) return res.json({ text });
  res.json({ text: K.guardRephrase(text, await chat(K.rephrasePrompt(text))) });
}));

// ── K9 · ratings and unanswered questions (019). The question's words are never sent or kept. ──
const OUTCOMES = ["answered", "unsure", "helpful", "not_helpful"];
/** POST /api/kausap/events { intent, outcome, engine } */
router.post("/events", requireCap("view.program", "payment.record"), asyncRoute(async (req, res) => {
  const intent = String(req.body?.intent || ""), outcome = String(req.body?.outcome || ""), engine = req.body?.engine === "local-ai" ? "local-ai" : "built-in";
  // G1: a guardrail decision is logged by its kind only (guard_refuse, guard_escalate, …), never the words.
  if (!(K.INTENTS.includes(intent) || ["unsure", "frustration", "status_count"].includes(intent) || Object.values(K.GUARD_LOG).includes(intent)) || !OUTCOMES.includes(outcome)) return res.status(422).json({ error: "Unknown question type or outcome." });
  const { error } = await req.db.from("kausap_events").insert({ user_id: req.user.id, role: req.user.role, intent, outcome, engine });
  if (error) return res.status(403).json({ error: "This could not be recorded." });
  res.status(201).json({ ok: true });
}));
/** GET /api/kausap/events/summary — counts by question type and outcome (K11). */
router.get("/events/summary", requireCap("view.program"), asyncRoute(async (req, res) => {
  const { data, error } = await req.db.from("kausap_events").select("intent, outcome, engine, role, created_at").order("created_at", { ascending: false }).limit(5000);
  if (error) return res.status(500).json({ error: "The counts could not be read." });
  res.json({ data: K.eventSummary(data || []) });
}));

module.exports = router;
