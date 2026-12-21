"use strict";
const { phToday } = require("../lib/phdate");
/**
 * Loan applications: submission, verification, approval, disbursement.
 *
 * Two rules are enforced here as well as in the database, because a readable
 * refusal is better than a constraint violation — but the database is what
 * makes them true:
 *
 *   - one live loan per borrower
 *   - status moves only along legal transitions
 */
const express = require("express");
const { admin, unwrap } = require("../lib/db");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { validate, schemas, mobileOf, composeName } = require("../middleware/validate");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");
const mail = require("../lib/mail");
const loan = require("../lib/loan");
const { notify, PROGRAMME_STAFF } = require("../lib/notify");
const crypto = require("crypto");
const { BUCKET, handleUpload, extensionFor } = require("../lib/upload");
const { resolveBarangay } = require("./barangays");
const identity = require("../lib/identity");
const contactsLib = require("../lib/contacts");

const router = express.Router();
router.use(authenticate);

const BLOCKING = ["Pending", "Under Verification", "Under CI", "Approved", "Released", "Active", "Overdue"];

/** GET /api/applications */
router.get("/", asyncRoute(async (req, res) => {
  const { status, barangay, q, from, to, limit = 50, offset = 0 } = req.query;
  let query = req.db.from("loan_applications").select("*", { count: "exact" });

  // RLS already restricts a borrower to their own rows; this makes the intent
  // visible at the route rather than relying on the reader knowing the policy.
  if (req.user.role === "msme_borrower") query = query.eq("borrower_user_id", req.user.id);
  if (status) query = query.eq("status", status);
  if (barangay) query = query.eq("barangay", barangay);
  if (from) query = query.gte("submitted_on", from);
  if (to) query = query.lte("submitted_on", to);
  if (q) query = query.or(`full_name.ilike.%${q}%,ref.ilike.%${q}%,business.ilike.%${q}%`);

  const { data, count } = await query
    .order("submitted_on", { ascending: false })
    .range(Number(offset), Number(offset) + Number(limit) - 1);

  // IMP-03: ?include=forms attaches each application's forms (005's read policy
  // decides which), so the browser loads them in one request instead of one per file.
  let rows = data || [];
  if (req.query.include === "forms" && rows.length) {
    const { data: forms } = await req.db.from("application_forms")
      .select("application_ref, form_code, data").in("application_ref", rows.map((a) => a.ref));
    const byRef = {};
    for (const f of forms || []) (byRef[f.application_ref] = byRef[f.application_ref] || []).push({ form_code: f.form_code, data: f.data });
    rows = rows.map((a) => ({ ...a, forms: byRef[a.ref] || [] }));
  }
  res.json({ data: rows, total: count ?? 0, limit: Number(limit), offset: Number(offset) });
}));

/** GET /api/applications/identity-decisions: the officers' "same person / different person" answers (R11, migration 027). Staff only. */
router.get("/identity-decisions", requireCap("view.program"), asyncRoute(async (req, res) => {
  const { data } = await req.db.from("identity_decisions").select("application_ref, other_ref, decision, decided_by, decided_at");
  res.json({ data: data || [] });
}));

/**
 * POST /api/applications/:ref/identity: { other_ref, decision: "same" | "different" } (R11).
 * Says whether this application is from the same person as an earlier loan. decide_identity() (migration 027)
 * checks who may answer, links the borrower record on "same", and keeps one answer for the pair.
 */
router.post("/:ref/identity", requireCap("app.verify", "app.ci", "app.approve"), asyncRoute(async (req, res) => {
  const checked = identity.checkIdentityAnswer(req.body, req.params.ref);
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const { data, error } = await req.db.rpc("decide_identity", { p_ref: req.params.ref, p_other: checked.other, p_decision: checked.decision });
  if (error) {
    await audit.refused(req, { module: "Applications", action: `Same person answer refused (${checked.decision} with ${checked.other})`, record: req.params.ref, updatedValue: error.message });
    return res.status(error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 409).json({ error: error.message });
  }
  await audit.record(req, { module: "Applications", action: checked.decision === "same" ? `Confirmed the same person as ${checked.other}` : `Confirmed a different person from ${checked.other}`,
                            record: req.params.ref, updatedValue: checked.decision });
  res.status(201).json({ data });
}));

// ─── R9 · a co-maker and a trusted contact (migration 028) ──────────────────────────────────────────────────────
// A reference only: nothing here records a promise to pay (spec D-G). The database decides who may write and
// when (save_application_contact / remove_application_contact / record_contact_check); these routes check the
// shape with the same rules the browser uses (lib/contacts.js) and map the answers.
const contactOut = (r) => ({
  id: Number(r.id), ref: r.application_ref, role: r.role, name: r.full_name, relationship: r.relationship, phone: r.phone,
  barangay: r.barangay || "", address: r.address || "", occupation: r.occupation || "",
  monthlyIncome: r.monthly_income == null ? null : Number(r.monthly_income),
  consentOn: String(r.consent_on || "").slice(0, 10), consentHow: r.consent_how, consentBy: r.consent_recorded_by, addedAt: r.created_at,
});
const checkOut = (r) => ({
  contactId: Number(r.contact_id), attempts: Array.isArray(r.attempts) ? r.attempts : [], knowsBorrower: r.knows_borrower, willing: r.willing,
  capacitySeen: r.capacity_seen, conflict: r.conflict, standing: r.standing || "", consentConfirmed: r.consent_confirmed,
  effect: r.effect, effectNote: r.effect_note || "", suggested: r.suggested_effect, checkedBy: r.checked_by, checkedAt: r.checked_at,
});
const contactStatus = (error) => (error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 409);

/**
 * GET /api/applications/contacts: every co-maker and trusted contact the caller may read, with the officer's check.
 * A borrower gets their own people and no checks (the policies on both tables decide; the second table is staff-only).
 */
router.get("/contacts", asyncRoute(async (req, res) => {
  const { data: rows } = await req.db.from("application_contacts").select("*").order("id");
  let checks = [];
  if (req.user.role !== "msme_borrower" && (rows || []).length) {
    const r = await req.db.from("contact_checks").select("*");
    checks = r.data || [];
  }
  res.json({ data: { contacts: (rows || []).map(contactOut), checks: checks.map(checkOut) } });
}));

/**
 * POST /api/applications/:ref/contacts: { role, name, relationship, phone, barangay, address, occupation, monthlyIncome, consent: true, consentHow, consentOn }.
 * Adds the person, or replaces them when that kind is already on the application. The borrower may do this on their own file
 * before review; a Coop Officer may until the credit investigation is submitted.
 */
router.post("/:ref/contacts", requireCap("app.verify", "app.submit"), asyncRoute(async (req, res) => {
  const checked = contactsLib.checkContact(req.body, phToday());
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const v = checked.value;
  const { data, error } = await req.db.rpc("save_application_contact", {
    p_ref: req.params.ref, p_role: v.role,
    p_data: { full_name: v.name, relationship: v.relationship, phone: v.phone, barangay: v.barangay, address: v.address, occupation: v.occupation,
              monthly_income: v.monthlyIncome, consent_given: true, consent_on: v.consentOn, consent_how: v.consentHow },
  });
  if (error) {
    await audit.refused(req, { module: "Co-maker and trusted contact", action: `Adding the ${v.role === "comaker" ? "co-maker" : "trusted contact"} was refused`, record: req.params.ref, updatedValue: error.message });
    return res.status(contactStatus(error)).json({ error: error.message });
  }
  await audit.record(req, { module: "Co-maker and trusted contact", action: `Saved the ${v.role === "comaker" ? "co-maker" : "trusted contact"}`, record: req.params.ref });
  res.status(201).json({ data: contactOut(data) });
}));

/** DELETE /api/applications/:ref/contacts/:role */
router.delete("/:ref/contacts/:role", requireCap("app.verify", "app.submit"), asyncRoute(async (req, res) => {
  const { role } = req.params;
  if (!contactsLib.CONTACT_ROLES[role]) return res.status(422).json({ error: "Choose co-maker or trusted contact." });
  const { error } = await req.db.rpc("remove_application_contact", { p_ref: req.params.ref, p_role: role });
  if (error) {
    await audit.refused(req, { module: "Co-maker and trusted contact", action: `Removing the ${role === "comaker" ? "co-maker" : "trusted contact"} was refused`, record: req.params.ref, updatedValue: error.message });
    return res.status(contactStatus(error)).json({ error: error.message });
  }
  await audit.record(req, { module: "Co-maker and trusted contact", action: `Removed the ${role === "comaker" ? "co-maker" : "trusted contact"}`, record: req.params.ref });
  res.json({ data: { ref: req.params.ref, role } });
}));

/**
 * PUT /api/applications/:ref/contacts/:role/check: the officer's check and rating of one person.
 * Body: { attempts: [{ on, how, reached, note }], knowsBorrower, willing, capacitySeen, conflict, standing, consentConfirmed, effect, effectNote, suggested }.
 * The browser sends the effect the rules suggested; a different rating needs a note (checked here and in the database).
 */
router.put("/:ref/contacts/:role/check", requireCap("app.verify", "app.ci"), asyncRoute(async (req, res) => {
  const { ref, role } = req.params;
  if (!contactsLib.CONTACT_ROLES[role]) return res.status(422).json({ error: "Choose co-maker or trusted contact." });
  const { data: row } = await req.db.from("application_contacts").select("*").eq("application_ref", ref).eq("role", role).maybeSingle();
  if (!row) return res.status(404).json({ error: "There is no such reference on this application." });
  const contact = contactOut(row);
  const checked = contactsLib.checkContactCheck(req.body, contact, phToday());
  if (!checked.ok) return res.status(422).json({ error: checked.error });
  const v = checked.value;
  const { data, error } = await req.db.rpc("record_contact_check", {
    p_ref: ref, p_role: role,
    p_check: { attempts: v.attempts, knows_borrower: v.knowsBorrower, willing: v.willing, capacity_seen: v.capacitySeen, conflict: v.conflict,
               standing: v.standing, consent_confirmed: v.consentConfirmed, effect: v.effect, effect_note: v.effectNote, suggested_effect: v.suggested },
  });
  if (error) {
    await audit.refused(req, { module: "Co-maker and trusted contact", action: `Checking the ${role === "comaker" ? "co-maker" : "trusted contact"} was refused`, record: ref, updatedValue: error.message });
    return res.status(contactStatus(error)).json({ error: error.message });
  }
  await audit.record(req, { module: "Co-maker and trusted contact", action: v.effect ? `Rated the ${role === "comaker" ? "co-maker" : "trusted contact"}: ${v.effect}` : `Saved checks on the ${role === "comaker" ? "co-maker" : "trusted contact"}`, record: ref });
  res.json({ data: checkOut(data) });
}));

/** GET /api/applications/:ref */
router.get("/:ref", asyncRoute(async (req, res) => {
  const data = unwrap(await req.db.from("loan_applications").select("*").eq("ref", req.params.ref).single(), "read");
  res.json({ data });
}));

/**
 * The checks every new application passes, whoever submits it. Shared by the
 * borrower's own submission and the assisted one, so assisted mode has no
 * shortcut past eligibility or the barangay list.
 */
async function refuseIfIneligible(req, res, body) {
  // Items 1.1 and 1.2: one stored form for the name and the mobile number,
  // whoever submits. Done first so the duplicate check compares the same text.
  if (body.surname && body.first_name) {
    body.middle_initial = String(body.middle_initial || "").replace(/[.\s]/g, "").toUpperCase() || null;
    body.full_name = composeName(body);
  }
  if (body.contact) body.contact = mobileOf(body.contact);

  // Eligibility before anything else, so the applicant gets the reason that
  // actually blocks them rather than fixing a field and being blocked anyway.
  const { data: live } = await admin().from("loan_applications")
    .select("ref, status").ilike("full_name", body.full_name).in("status", BLOCKING).maybeSingle();
  if (live) {
    await audit.refused(req, { module: "Applications", action: "Borrower has an unsettled loan", record: live.ref });
    res.status(409).json({
      error: `${live.ref} is still ${live.status}. It must be settled before another application can be submitted.`,
    });
    return true;
  }
  // R3: the barangay must be on the reference list. The insert trigger enforces
  // this too; asking first gives a readable answer.
  if ((await resolveBarangay(body.barangay)) == null) {
    res.status(422).json({ error: "barangay: choose a barangay from the City of San Pedro list." });
    return true;
  }
  return false;
}

/**
 * POST /api/applications — a borrower's own application.
 *
 * R1: staff no longer create applications here. A staff member encoding for a
 * borrower uses /assisted below, where the thumbmarked form is required; the
 * database refuses a direct staff insert as well (008: apps_borrower_submit).
 */
router.post("/", requireCap("app.submit"), validate(schemas.application),
  asyncRoute(async (req, res) => {
    const body = req.body;
    if (await refuseIfIneligible(req, res, body)) return;

    // The reference is assigned by the sequence default, never by the caller:
    // deriving it from a row count is what produced duplicates when a rejected
    // insert left the count unchanged.
    const data = unwrap(await req.db.from("loan_applications").insert({
      ...body,
      borrower_user_id: req.user.id,
      officer: req.user.full_name,
      status: "Pending",
    }).select().single(), "create application");

    await audit.record(req, { module: "Applications", action: "Created loan application",
                              record: data.ref, updatedValue: `${data.full_name} · ${data.amount}` });
    res.status(201).json({ data });
  }));

/**
 * POST /api/applications/assisted — an application encoded on a borrower's behalf.
 *
 * multipart/form-data: the same fields as POST /, plus the file field
 * "thumbmark" (the scanned or photographed paper form bearing the borrower's
 * thumbmark; required) and an optional "witness_name". Works whether borrower
 * online accounts are on or off.
 *
 * The application, the document row and the history entry ("Encoded by [staff]
 * on behalf of [borrower]") are written by one database function in one
 * transaction, which itself refuses a submission without the form.
 */
router.post("/assisted", requireCap("app.encode"), handleUpload("thumbmark"),
  asyncRoute(async (req, res) => {
    if (!req.file) {
      await audit.refused(req, { module: "Applications", action: "Assisted application without the thumbmarked form" });
      return res.status(422).json({ error: "Upload the scanned or photographed form with the borrower's thumbmark before submitting." });
    }

    // Multipart fields arrive as text. Convert the numbers, drop blanks, then
    // apply exactly the schema the borrower's own submission goes through.
    const { witness_name, ...raw } = req.body || {};
    for (const k of Object.keys(raw)) if (raw[k] === "") delete raw[k];
    if (raw.amount !== undefined) raw.amount = Number(raw.amount);
    if (raw.term_months !== undefined) raw.term_months = Number(raw.term_months);
    if (raw.latitude !== undefined) raw.latitude = Number(raw.latitude);
    if (raw.longitude !== undefined) raw.longitude = Number(raw.longitude);
    const parsed = schemas.application.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return res.status(422).json({
        error: first ? `${first.path.join(".")}: ${first.message}` : "Invalid request.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    const body = parsed.data;
    if (await refuseIfIneligible(req, res, body)) return;

    // A random key: the borrower's file name never becomes a path, and nothing
    // about the thumbmark is written to the request log.
    const key = `assisted/${Date.now()}-${crypto.randomUUID()}${extensionFor(req.file.mimetype)}`;
    const { error: upErr } = await admin().storage.from(BUCKET)
      .upload(key, req.file.buffer, { contentType: req.file.mimetype, upsert: false });
    if (upErr) return res.status(502).json({ error: "The thumbmarked form could not be stored, so nothing was submitted." });

    const result = await req.db.rpc("create_assisted_application", {
      p_app: body,
      p_thumbmark: {
        storage_path: key, file_name: req.file.originalname, mime_type: req.file.mimetype,
        byte_size: req.file.size, witness_name: String(witness_name || "").trim().slice(0, 120),
      },
    });
    if (result.error) {
      // Nothing was created, so the uploaded file must not be left orphaned.
      await admin().storage.from(BUCKET).remove([key]).catch(() => {});
    }
    const data = unwrap(result, "create assisted application");
    res.status(201).json({ data });
  }));

/** PATCH /api/applications/:ref/status */
router.patch("/:ref/status", requireCap("app.approve", "app.reject", "app.release", "app.forward"),
  asyncRoute(async (req, res) => {
    const { status } = req.body || {};
    const needed = { Approved: "app.approve", Rejected: "app.reject", Released: "app.release" }[status];
    const { can } = require("../middleware/auth");
    if (needed && !can(req.user.role, needed)) {
      await audit.refused(req, { module: "Applications", action: `Attempted to set ${status}`, record: req.params.ref });
      return res.status(403).json({ error: `Your role does not permit setting an application to ${status}.` });
    }

    // F3: a rejection needs a reason; it is saved with the status change.
    let rejection = null;
    if (status === "Rejected") {
      rejection = require("../lib/reject").rejectRemarks(req.body || {});
      if (!rejection.ok) return res.status(400).json({ error: rejection.error });
    }

    const before = unwrap(await req.db.from("loan_applications").select("*").eq("ref", req.params.ref).single(), "read");

    // Verification is a step of its own (Pending -> Under Verification -> Under CI), and the
    // database allows no shortcut. The Verification page offers one button, "Forward to Credit
    // Investigation", so for an application that is still Pending the first hop is made here, as
    // its own logged change; the second hop below is then checked as usual. If the second is
    // refused (the file is not complete), the application stays Under Verification, which is where
    // it belongs. Without this the live system answered 409 and nothing could reach CI.
    let from = before.status;
    if (status === "Under CI" && before.status === "Pending") {
      const hop = await req.db.from("loan_applications").update({ status: "Under Verification" }).eq("ref", req.params.ref).select().single();
      if (hop.error) {
        await audit.refused(req, { module: "Applications", action: "Invalid transition Pending to Under Verification", record: req.params.ref });
        // Migration 006 says what is missing ("Requirements incomplete for Under Verification: ...");
        // pass that on instead of a bare "cannot go".
        const missing = /^Requirements incomplete/.test(hop.error.message || "") ? hop.error.message : null;
        return res.status(409).json({ error: missing || `${before.ref} cannot go from Pending to Under CI.` });
      }
      await audit.record(req, { module: "Applications", action: "Changed status to Under Verification",
                                record: before.ref, previousValue: "Pending", updatedValue: "Under Verification" });
      from = "Under Verification";
    }

    // The transition trigger is the authority. This call will be refused by the
    // database if the move is illegal; the error is translated for the caller.
    const { data, error } = await req.db.from("loan_applications")
      .update(rejection ? { status, remarks: rejection.remarks } : { status }).eq("ref", req.params.ref).select().single();
    if (error) {
      await audit.refused(req, { module: "Applications", action: `Invalid transition ${from} to ${status}`,
                                 record: req.params.ref });
      // IMP-01 · H9: the decision rule (012) says what is missing in plain words; pass it on.
      const plain = /credit investigation|Only the LGU Admin|^Requirements incomplete/.test(error.message || "") ? error.message : null;
      return res.status(409).json({ error: plain || `${before.ref} cannot go from ${from} to ${status}.` });
    }

    // Approval is what makes an applicant eligible for an account, so approval
    // is what creates the borrower and issues their registration reference.
    let borrower = null, code = null;
    if (status === "Approved") {
      borrower = await ensureBorrower(data);
      code = await issueReference(data, req.user.full_name);
      if (data.email && code) {
        const tpl = mail.templates.applicationApproved({ name: data.full_name, ref: data.ref, code });
        await mail.send({ to: data.email, ...tpl, log: req.log });
      }
    }

    await audit.record(req, { module: "Applications", action: `Changed status to ${status}`,
                              record: data.ref, previousValue: from,
                              updatedValue: rejection ? `${status} — ${rejection.remarks}` : status });
    // IMP-03: notifications come from the server once the change is saved.
    // NOTIF1: an approval or a decision not to approve reaches every programme staff role.
    const next = { "Under Verification": ["coop_officer"], "Under CI": ["coop_officer"], Approved: PROGRAMME_STAFF, Rejected: PROGRAMME_STAFF }[status] || [];
    await notify(req, { roles: next, userId: data.borrower_user_id ?? null,
                        title: { Approved: "Application Approved", Rejected: "Application Not Approved" }[status] || `Application ${status}`,
                        message: rejection ? `${data.ref} (${data.full_name}) was not approved. Reason: ${rejection.remarks}`
                                           : `${data.ref} (${data.full_name}) is now ${status}.`,
                        type: "application", module: "applications", recordId: data.id, recordLabel: data.ref });
    res.json({ data, borrower, registration_code: code });
  }));

/** POST /api/applications/:ref/disburse — releases the money and builds the schedule. */
router.post("/:ref/disburse", requireCap("app.release"), validate(schemas.disbursement),
  asyncRoute(async (req, res) => {
    const db = admin();
    const app = unwrap(await req.db.from("loan_applications").select("*").eq("ref", req.params.ref).single(), "read");
    if (app.status !== "Approved") {
      return res.status(409).json({ error: `${app.ref} is ${app.status} — only an approved application can be released.` });
    }
    const { data: already } = await db.from("repayments").select("id").eq("ref", app.ref).maybeSingle();
    if (already) return res.status(409).json({ error: `${app.ref} has already been released.` });

    const releasedOn = req.body.released_on || phToday();
    if (releasedOn > phToday()) {
      return res.status(422).json({ error: "A disbursement cannot be dated in the future." });
    }

    const schedule = loan.buildSchedule({ principal: Number(app.amount), termMonths: app.term_months, startDate: releasedOn });
    const borrower = await ensureBorrower(app);

    const repayment = unwrap(await db.from("repayments").insert({
      application_id: app.id, ref: app.ref, borrower_id: borrower?.id ?? null,
      loaned: app.amount, paid: 0, balance: app.amount,
      instalment_due: schedule[0].amount, due_date: schedule[0].due_date,
      released_on: releasedOn, maturity_date: schedule[schedule.length - 1].due_date,
      term_months: app.term_months, method: req.body.method,
      disbursement_reference: req.body.reference || null,   // IMP-09
      status: "Active", collector: req.body.collector || req.user.full_name,
    }).select().single(), "create loan");

    unwrap(await db.from("payment_schedules")
      .insert(schedule.map((r) => ({ ...r, repayment_id: repayment.id }))), "create schedule");

    await db.from("loan_applications").update({ status: "Released" }).eq("ref", app.ref);
    if (borrower) await db.from("borrowers").update({ status: "Active Loan" }).eq("id", borrower.id);

    if (app.email) {
      const tpl = mail.templates.loanReleased({
        name: app.full_name, ref: app.ref, amount: app.amount, term: app.term_months,
        maturity: repayment.maturity_date, firstDue: schedule[0].due_date, firstAmount: schedule[0].amount,
      });
      await mail.send({ to: app.email, ...tpl, log: req.log });
    }

    await audit.record(req, { module: "Collections", action: `Released ${app.amount} over ${app.term_months} months — ${req.body.method}${req.body.reference ? ` ref. ${req.body.reference}` : ""}, dated ${releasedOn}`,
                              record: app.ref, previousValue: "Approved", updatedValue: "Released" });
    await notify(req, { roles: PROGRAMME_STAFF, userId: app.borrower_user_id ?? null, title: "Loan Released",
                        message: `${app.ref} — ₱${Number(app.amount).toLocaleString("en-PH")} released (${req.body.method}). First payment due ${schedule[0].due_date}.`,
                        type: "release", module: "accounts", recordId: app.id, recordLabel: app.ref });
    res.status(201).json({ data: { ...repayment, schedule } });
  }));

// ── helpers ─────────────────────────────────────────────────────────────────
/**
 * R11: the earlier borrower record this application belongs to, or null. Never by the name alone: see lib/identity.js.
 * Only borrower records that already have an application are compared, and only those with a name alike enough
 * (or one an officer said was the same person), so the birth dates are read for a handful of forms.
 */
async function findBorrowerFor(db, app) {
  if (app.borrower_id != null) {
    const { data } = await db.from("borrowers").select("*").eq("id", app.borrower_id).maybeSingle();
    if (data) return data;
  }
  const { data: decisions } = await db.from("identity_decisions").select("application_ref, other_ref, decision")
    .or(`application_ref.eq.${app.ref},other_ref.eq.${app.ref}`);
  const said = new Set((decisions || []).filter((d) => d.decision === "same").map((d) => (d.application_ref === app.ref ? d.other_ref : d.application_ref)));
  const { data: rows } = await db.from("loan_applications")
    .select("ref, full_name, contact, email, barangay, borrower_id, borrower_user_id").not("borrower_id", "is", null).neq("ref", app.ref);
  const near = (rows || []).filter((o) => said.has(o.ref) || (app.borrower_user_id != null && o.borrower_user_id === app.borrower_user_id) || identity.nameCouldMatch(app, o));
  if (!near.length) return null;
  const refs = [app.ref, ...near.map((o) => o.ref)];
  const { data: forms } = await db.from("application_forms").select("application_ref, data").eq("form_code", "assessment").in("application_ref", refs);
  const birth = Object.fromEntries((forms || []).map((x) => [x.application_ref, x.data && x.data.birthDate]));
  const pick = identity.chooseBorrower(identity.identityOf(app, birth[app.ref]), near.map((o) => identity.identityOf(o, birth[o.ref])), identity.decisionsOf(decisions));
  if (pick.borrowerId == null) return null;
  const { data } = await db.from("borrowers").select("*").eq("id", pick.borrowerId).maybeSingle();
  return data || null;
}

/** A repeat applicant keeps their identity rather than becoming a second row. */
async function ensureBorrower(app) {
  const db = admin();
  const existing = await findBorrowerFor(db, app);
  if (existing) {
    await db.from("loan_applications").update({ borrower_id: existing.id }).eq("id", app.id);
    return existing;
  }
  const { data } = await db.from("borrowers").insert({
    full_name: app.full_name, business: app.business,
    house_no: app.house_no, street: app.street, subdivision: app.subdivision,
    barangay: app.barangay, city: app.city, province: app.province, postal_code: app.postal_code,
    contact: app.contact, email: app.email, created_from: app.ref, status: "Approved",
  }).select().single();
  if (data) await db.from("loan_applications").update({ borrower_id: data.id }).eq("id", app.id);
  return data;
}

async function issueReference(app, issuedBy) {
  const db = admin();
  const { data: held } = await db.from("reference_numbers")
    .select("code").eq("issued_to_name", app.full_name).eq("status", "Available").maybeSingle();
  if (held) return held.code;
  const code = `SP-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 899999))}`;
  const { error } = await db.from("reference_numbers").insert({
    code, issued_to_name: app.full_name, role: "msme_borrower",
    issued_by: issuedBy, application_ref: app.ref, status: "Available",
  });
  return error ? null : code;
}

// ─── IMP-03: the four application forms, read and saved through the API ──────
const FORM_CODES = ["assessment", "review", "poverty", "ci", "routing"];

/** GET /api/applications/:ref/forms — what the caller may read (005's policy decides). */
router.get("/:ref/forms", asyncRoute(async (req, res) => {
  const { data } = await req.db.from("application_forms")
    .select("form_code, data, updated_at, updated_by").eq("application_ref", req.params.ref);
  res.json({ data: data || [] });
}));

// ─── N2 · Katuwang case verifier (018) ──────────────────────────────────────
const { verifyCase } = require("../lib/verify");
const COORDS = require("../lib/barangayCoords");

/** Everything the verifier compares, read as the signed-in person (RLS applies). */
async function caseInputs(db, ref) {
  const { data: app } = await db.from("loan_applications")
    .select("id, ref, full_name, surname, first_name, barangay, contact, amount, term_months, latitude, longitude, borrower_user_id, status")
    .eq("ref", ref).maybeSingle();
  if (!app) return null;
  const [forms, ci, scans, others, account] = await Promise.all([
    db.from("application_forms").select("form_code, data").eq("application_ref", ref),
    db.from("ci_investigations").select("monthly_income, income_frequency").eq("application_id", app.id).maybeSingle(),
    db.from("digitizations").select("fields, created_at").eq("application_id", app.id).eq("doc_type", "loan_application_form")
      .order("created_at", { ascending: false }).limit(1),
    db.from("loan_applications").select("id, ref, full_name, contact, barangay, status").neq("id", app.id).limit(5000),
    app.borrower_user_id ? db.from("users").select("full_name").eq("id", app.borrower_user_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const assessment = (forms.data || []).find((f) => f.form_code === "assessment")?.data || {};
  return {
    app,
    input: {
      app: { id: app.id, ref: app.ref, name: app.full_name, lastName: app.surname, firstName: app.first_name, barangay: app.barangay,
             contact: app.contact, amount: Number(app.amount), term: app.term_months,
             latitude: app.latitude, longitude: app.longitude },
      assessment,
      ci: ci.data ? { monthlyIncome: ci.data.monthly_income, incomeFrequency: ci.data.income_frequency } : {},
      readName: scans.data?.[0]?.fields?.applicant_name?.value || "",
      account: account.data ? { name: account.data.full_name } : null,
      others: (others.data || []).map((o) => ({ id: o.id, ref: o.ref, name: o.full_name, contact: o.contact, barangay: o.barangay, status: o.status })),
      coords: COORDS,
    },
  };
}

/**
 * GET /api/applications/:ref/verify — the case brief: findings with evidence,
 * what was compared and agreed, what could not be compared yet, and the notes
 * people left on findings. Advice only; nothing here changes the application.
 */
router.get("/:ref/verify", requireCap("ci.report.view"), asyncRoute(async (req, res) => {
  const c = await caseInputs(req.db, req.params.ref);
  if (!c) return res.status(404).json({ error: "Application not found." });
  const brief = verifyCase(c.input);
  const { data: notes } = await req.db.from("case_findings")
    .select("check_code, fingerprint, note, checked_by, checked_at").eq("application_id", c.app.id).order("checked_at");
  const marked = notes || [];
  for (const f of brief.findings) f.checkedNote = marked.find((n) => n.check_code === f.code && n.fingerprint === f.fingerprint) || null;
  res.json({ data: { ...brief, history: marked, generatedAt: new Date().toISOString() } });
}));

/** POST /api/applications/:ref/verify/checks — { code, fingerprint, note }: "I checked this." */
router.post("/:ref/verify/checks", requireCap("app.ci", "app.approve"), asyncRoute(async (req, res) => {
  const { code, fingerprint, note } = req.body || {};
  const text = String(note || "").trim();
  if (text.length < 5 || text.length > 300) return res.status(422).json({ error: "Write what you checked (5 to 300 characters)." });
  const c = await caseInputs(req.db, req.params.ref);
  if (!c) return res.status(404).json({ error: "Application not found." });
  // Only a finding that exists right now, with the same values, can be marked.
  const f = verifyCase(c.input).findings.find((x) => x.code === code && x.fingerprint === fingerprint);
  if (!f) return res.status(409).json({ error: "This finding has changed or no longer applies. Reload the case brief." });
  const { data, error } = await req.db.from("case_findings").insert({
    application_id: c.app.id, check_code: f.code, fingerprint: f.fingerprint, title: f.title.slice(0, 160), note: text,
    checked_by: req.user.full_name, checked_by_user_id: req.user.id,
  }).select("check_code, fingerprint, note, checked_by, checked_at");
  if (error) return res.status(error.code === "23505" ? 409 : 403).json({ error: error.code === "23505" ? "Someone already marked this finding." : "This finding could not be marked." });
  await audit.record(req, { module: "Case Verifier", action: `Checked finding ${f.code}: ${f.title}`, record: c.app.ref });
  res.status(201).json({ data: data[0] });
}));

/**
 * PUT /api/applications/:ref/forms/:code — saves one form.
 * Who may write which form, and when, is the database's rule (005 forms_writable,
 * 011 file lock); a refusal comes back as 403 with the database's reason.
 */
router.put("/:ref/forms/:code", asyncRoute(async (req, res) => {
  const { ref, code } = req.params;
  const data = req.body?.data;
  if (!FORM_CODES.includes(code)) return res.status(404).json({ error: "No such form." });
  if (!data || typeof data !== "object" || Array.isArray(data)) return res.status(422).json({ error: "data must be an object." });
  if (JSON.stringify(data).length > 200_000) return res.status(413).json({ error: "This form is too large to save." });

  const upd = await req.db.from("application_forms").update({ data })
    .eq("application_ref", ref).eq("form_code", code).select("form_code, updated_at");
  let saved = upd.data && upd.data[0];
  if (!upd.error && !saved) {
    const ins = await req.db.from("application_forms").insert({ application_ref: ref, form_code: code, data })
      .select("form_code, updated_at").single();
    if (ins.error) return res.status(403).json({ error: ins.error.message?.includes("locked") ? ins.error.message : "You cannot change this form now." });
    saved = ins.data;
  } else if (upd.error) {
    return res.status(403).json({ error: upd.error.message?.includes("locked") ? upd.error.message : "You cannot change this form now." });
  }
  res.json({ data: saved });
}));

module.exports = router;
