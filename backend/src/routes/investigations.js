"use strict";
/**
 * Credit investigation.
 *
 * The weighted score is computed here, not accepted from the client — the
 * weighting is the study's contribution and a caller must not be able to submit
 * a total that does not follow from its parts. The database checks it again.
 */
const express = require("express");
const { admin, unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { validate, schemas } = require("../middleware/validate");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const loan = require("../lib/loan");
const { notify } = require("../lib/notify");

const router = express.Router();
router.use(authenticate);

const STAGES = ["assigned", "field", "employment", "scoring", "completed"];

/** GET /api/investigations */
router.get("/", requireCap("ci.report.view"), asyncRoute(async (req, res) => {
  const { stage, officer, completed, q } = req.query;
  let query = req.db.from("ci_investigations").select("*, loan_applications(full_name, barangay, amount, address)");
  if (stage) query = query.eq("stage", stage);
  if (officer) query = query.eq("officer_name", officer);
  if (completed === "true") query = query.not("completed_at", "is", null);
  if (completed === "false") query = query.is("completed_at", null);
  if (q) query = query.ilike("application_ref", `%${q}%`);
  const { data } = await query.order("updated_at", { ascending: false });
  res.json({ data: data || [] });
}));

/** GET /api/investigations/metrics — what feeds the progress dashboard. */
router.get("/metrics", requireCap("ci.report.view"), asyncRoute(async (req, res) => {
  const { data } = await req.db.from("ci_investigations").select("*");
  const rows = data || [];
  const done = rows.filter((i) => i.completed_at);
  const days = done.map((i) => (new Date(i.completed_at) - new Date(i.started_at)) / 86400000);
  const week = 7 * 86400000;
  res.json({
    open: rows.length - done.length,
    completed: done.length,
    by_stage: STAGES.reduce((m, s) => ({ ...m, [s]: rows.filter((i) => i.stage === s && !i.completed_at).length }), {}),
    recommendations: done.reduce((m, i) => ({ ...m, [i.recommendation]: (m[i.recommendation] || 0) + 1 }), {}),
    avg_turnaround_days: days.length ? +(days.reduce((a, b) => a + b, 0) / days.length).toFixed(1) : null,
    // Work does not fail loudly, it stalls quietly — this is the number a
    // coordinator actually needs.
    stalled: rows.filter((i) => !i.completed_at && Date.now() - new Date(i.updated_at) > week).length,
  });
}));

/** POST /api/investigations/:ref — opens one when an application reaches CI. */
router.post("/:ref", requireCap("app.ci"), asyncRoute(async (req, res) => {
  const app = unwrap(await req.db.from("loan_applications").select("*").eq("ref", req.params.ref).single(), "read");
  const { data: existing } = await admin().from("ci_investigations")
    .select("*").eq("application_ref", app.ref).maybeSingle();
  if (existing) return res.json({ data: existing });

  const data = unwrap(await admin().from("ci_investigations").insert({
    application_id: app.id, application_ref: app.ref,
    officer_user_id: req.user.id, officer_name: req.user.full_name, stage: "assigned",
  }).select().single(), "open investigation");

  await admin().from("ci_history").insert({
    investigation_id: data.id, actor: req.user.full_name, event: "Investigation opened",
  });
  await audit.record(req, { module: "Credit Investigation", action: "Opened investigation", record: app.ref });
  res.status(201).json({ data });
}));

/** PATCH /api/investigations/:ref — field findings and stage moves. */
// Security fix (16 Nov 2026): this used to pass req.body straight to the
// update, so a caller could set completed_at, the recommendation or an override
// without the scored report. Only the draft fields in schemas.ciDraft pass now.
router.patch("/:ref", requireCap("app.ci"), validate(schemas.ciDraft), asyncRoute(async (req, res) => {
  const before = unwrap(await req.db.from("ci_investigations")
    .select("*").eq("application_ref", req.params.ref).single(), "read");
  if (before.completed_at) return res.status(409).json({ error: "This investigation is completed; its report can no longer be changed." });

  if (req.body.stage && STAGES.indexOf(req.body.stage) < STAGES.indexOf(before.stage)) {
    return res.status(409).json({ error: "An investigation cannot be moved backwards." });
  }

  const data = unwrap(await req.db.from("ci_investigations")
    .update(req.body).eq("application_ref", req.params.ref).select().single(), "update");

  if (req.body.stage && req.body.stage !== before.stage) {
    // Stage changes are timestamped here, which is why the field-visit date is
    // read back from this trail rather than typed on a form where the two could
    // disagree.
    await admin().from("ci_history").insert({
      investigation_id: data.id, actor: req.user.full_name,
      event: `Advanced to ${req.body.stage}`,
    });
  }
  await audit.record(req, { module: "Credit Investigation", action: "Updated investigation",
                            record: req.params.ref, previousValue: before.stage, updatedValue: data.stage });
  res.json({ data });
}));

/** POST /api/investigations/:ref/assessment — submits the scored report. */
router.post("/:ref/assessment", requireCap("app.ci"), validate(schemas.ciAssessment),
  asyncRoute(async (req, res) => {
    const b = req.body;
    const total = loan.weightedScore({
      financial: b.score_financial, character: b.score_character, viability: b.score_viability,
    });
    const systemBand = loan.band(total);
    const recommendation = b.override || systemBand;

    const data = unwrap(await req.db.from("ci_investigations").update({
      ...b, weighted_total: total, recommendation,
      overridden: Boolean(b.override), override_reason: b.override_reason || null,
      stage: "completed", completed_at: new Date().toISOString(),
    }).eq("application_ref", req.params.ref).select().single(), "submit assessment");

    await admin().from("ci_history").insert({
      investigation_id: data.id, actor: req.user.full_name,
      event: `Assessment submitted — ${recommendation} (${total})`,
    });

    // IMP-01/03: the recommendation is also kept on the application, which is
    // what the LGU Admin's queue reads. Written as the officer (012's guard
    // takes who and when from the session).
    const { error: recErr } = await req.db.from("loan_applications")
      .update({ ci_recommendation: recommendation }).eq("ref", req.params.ref);
    if (recErr) req.log?.warn({ err: recErr.message }, "CI recommendation not copied to the application");

    // An override is logged as its own entry, so the trail shows both what the
    // formula recommended and why a person departed from it.
    if (b.override) {
      await audit.record(req, {
        module: "Credit Investigation",
        action: `OVERRIDE — system recommended "${systemBand}", officer selected "${b.override}"`,
        record: req.params.ref, previousValue: systemBand, updatedValue: b.override_reason,
      });
    }
    await audit.record(req, { module: "Credit Investigation", action: "Submitted CI report",
                              record: req.params.ref, updatedValue: `${recommendation} (${total})` });
    // IMP-01/03: the LGU Admin is told a decision is waiting.
    await notify(req, { roles: ["lgu_admin"], title: "Awaiting Your Decision",
                        message: `${req.params.ref} — CI report submitted: ${recommendation} (${total}).`,
                        type: "application", module: "applications", recordLabel: req.params.ref });
    res.json({ data, weighted_total: total, system_band: systemBand });
  }));

module.exports = router;
