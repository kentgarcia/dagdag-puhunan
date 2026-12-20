"use strict";
/**
 * Request validation.
 *
 * Schemas are the same rules the database enforces, stated earlier so a bad
 * request gets a readable message instead of a constraint violation. The
 * database remains the authority — this is courtesy, not security.
 */
const { z } = require("zod");

const validate = (schema, source = "body") => (req, res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const first = result.error.issues[0];
    return res.status(422).json({
      error: first ? `${first.path.join(".")}: ${first.message}` : "Invalid request.",
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  req[source] = result.data;
  next();
};

// R3: the barangay list is the barangays table (migration 009). The route asks
// the database whether a value is on it; no second copy is kept here.

const NAME_PART = /^[A-Za-zÑñ][A-Za-zÑñ .'-]*$/;

/** A Philippine mobile number as 09XXXXXXXXX, or null when it is not one. */
function mobileOf(raw) {
  const typed = String(raw ?? "").trim();
  if (!typed || /[^\d+\s()-]/.test(typed)) return null;
  const digits = typed.replace(/\D/g, "");
  const local = /^\+?63/.test(typed.replace(/[\s()-]/g, "")) ? "0" + digits.slice(2) : digits;
  return /^09\d{9}$/.test(local) ? local : null;
}

/** "First M. Surname", the one-line form every list, search and duplicate check uses. */
function composeName({ first_name, middle_initial, surname }) {
  const mi = String(middle_initial || "").replace(/[.\s]/g, "").toUpperCase();
  return [String(first_name || "").trim(), mi ? mi + "." : "", String(surname || "").trim()].filter(Boolean).join(" ").replace(/\s+/g, " ");
}

// OR1 (28 Nov): every payment carries the number of the official receipt that was issued.
const OR_REQUIRED = "Enter the OR number from the receipt you issued.";
const schemas = {
  application: z.object({
    // Item 1.1: the name arrives in parts; full_name is still accepted on its own
    // for older clients and is otherwise composed from the parts by the route.
    full_name: z.string().trim().min(2).max(120).optional(),
    surname: z.string().trim().min(2).max(60).regex(NAME_PART, "letters, spaces, hyphens and apostrophes only").optional(),
    first_name: z.string().trim().min(2).max(60).regex(NAME_PART, "letters, spaces, hyphens and apostrophes only").optional(),
    middle_initial: z.string().trim().regex(/^[A-Za-zÑñ]{1,2}\.?$/, "one or two letters").optional(),
    business: z.string().trim().min(2).max(120),
    category_slug: z.string().trim().min(2),
    category_other: z.string().trim().max(60).optional(),
    house_no: z.string().trim().max(20).optional(),
    // A barangay alone is roughly a square kilometre. A field officer needs a
    // street, so it is required here as it is in the form.
    street: z.string().trim().min(3, "a street is required — a barangay is not an address").max(80),
    subdivision: z.string().trim().max(80).optional(),
    barangay: z.string().trim().min(2).max(60),
    // Item 1.2: a mobile number, 11 digits starting 09 or +63 and 10 digits.
    contact: z.string().trim().refine((c) => mobileOf(c) !== null,
      { message: "enter an 11-digit mobile number starting with 09, or +63 followed by 10 digits" }).optional(),
    email: z.string().trim().email().optional(),
    amount: z.number().int().min(2000, "the minimum loan is 2,000").max(50000, "the maximum loan is 50,000"),   // item 1.3
    term_months: z.union([z.literal(6), z.literal(12), z.literal(18), z.literal(24)]),
    purpose: z.string().trim().max(300).optional(),
    // An exact spot recorded when the application is taken (optional). Always saved as
    // unverified; staff confirm it on the map. Same service-area box as the database check.
    latitude: z.number().min(14.30).max(14.42).optional(),
    longitude: z.number().min(120.98).max(121.12).optional(),
  }).refine((d) => (d.latitude === undefined) === (d.longitude === undefined),
    { message: "a pin needs both a latitude and a longitude", path: ["latitude"] })
    .refine((d) => !!d.full_name || (!!d.surname && !!d.first_name),
    { message: "enter the borrower's surname and first name", path: ["surname"] })
    .refine((d) => d.category_slug !== "other" || (d.category_other || "").length >= 3,
    { message: "describe the business type for an 'Other' category", path: ["category_other"] }),

  // Items 5.1, 5.2: an edit request on a locked file, and its decision.
  // Fields a Coop Officer may save while an investigation is in progress. The
  // finishing fields (weighted total, recommendation, override, completed_at)
  // are set only by POST /:ref/assessment, which scores them on the server.
  // .strict(): anything else in the body is refused, not silently passed on.
  ciDraft: z.object({
    stage: z.enum(["assigned", "field", "employment", "scoring"]).optional(),
    employment_type: z.string().trim().max(60).optional(),
    employer: z.string().trim().max(160).optional(),
    monthly_income: z.number().min(0).max(10_000_000).nullable().optional(),
    income_frequency: z.string().trim().max(30).optional(),
    income_verified: z.boolean().optional(),
    score_financial: z.number().int().min(1).max(10).optional(),
    score_character: z.number().int().min(1).max(10).optional(),
    score_viability: z.number().int().min(1).max(10).optional(),
    visit_notes: z.string().max(5000).optional(),
    character_notes: z.string().max(5000).optional(),
  }).strict().refine((d) => Object.keys(d).length > 0, { message: "nothing to save" }),

  editRequest: z.object({
    application_ref: z.string().trim().min(1).max(40),
    reason: z.string().trim().min(10, "say what needs to change and why, in at least 10 characters").max(500),
  }),
  editDecision: z.object({
    approve: z.boolean(),
    note: z.string().trim().max(500).optional(),
  }).refine((d) => d.approve || (d.note || "").length >= 5, { message: "give the reason for denying the request", path: ["note"] }),

  borrowerAccounts: z.object({
    enabled: z.boolean().optional(),
    message: z.string().trim().max(500).optional(),
    // IMP-22: what a first-time borrower is told on the sign-in page.
    first_time_message: z.string().trim().max(500).optional(),
  }).refine((d) => d.enabled !== undefined || d.message !== undefined || d.first_time_message !== undefined,
    { message: "nothing to change" }),

  payment: z.object({
    amount: z.number().positive(),
    paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    method: z.enum(["Cash", "Bank Transfer", "GCash", "Cheque"]).default("Cash"),
    receipt_no: z.string({ required_error: OR_REQUIRED }).trim().min(1, OR_REQUIRED).max(40),   // OR1 (28 Nov): required
    notes: z.string().trim().max(300).optional(),
    client_key: z.string().trim().min(8).max(80).optional(),   // R1: lets a resent request be recognised
  }),

  collectionRun: z.object({
    collected_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    collector: z.string().trim().min(2).max(120),
    method: z.enum(["Cash", "Bank Transfer", "GCash", "Cheque"]).default("Cash"),
    notes: z.string().trim().max(300).optional(),
    lines: z.array(z.object({
      repayment_id: z.number().int().positive(),
      amount: z.number().positive(),
      receipt_no: z.string({ required_error: OR_REQUIRED }).trim().min(1, OR_REQUIRED).max(40),   // OR1: each line carries its own receipt
      method: z.enum(["Cash", "Bank Transfer", "GCash", "Cheque"]).optional(),
    })).min(1, "enter at least one amount before posting"),
  }),

  ciAssessment: z.object({
    score_financial: z.number().int().min(1).max(10),
    score_character: z.number().int().min(1).max(10),
    score_viability: z.number().int().min(1).max(10),
    employment_type: z.string().trim().max(80).optional(),
    employer: z.string().trim().max(120).optional(),
    monthly_income: z.number().nonnegative().optional(),
    income_frequency: z.string().trim().max(40).optional(),
    income_verified: z.boolean().optional(),
    visit_notes: z.string().trim().max(2000).optional(),
    character_notes: z.string().trim().max(2000).optional(),
    override: z.string().trim().max(80).optional(),
    // An override without a justification is an unexplained decision.
    override_reason: z.string().trim().max(500).optional(),
  }).refine((d) => !d.override || (d.override_reason || "").length > 0,
    { message: "a justification is required to override the recommendation", path: ["override_reason"] }),

  registration: z.object({
    code: z.string().trim().min(4).max(40),
    full_name: z.string().trim().min(2).max(120),
    username: z.string().trim().min(4).max(64),
    password: z.string().min(10).max(128),
  }),

  // IMP-09 · H5 error prevention: a non-cash release names its transaction
  // (transfer, GCash or cheque number) so the money can be traced. Migration 012
  // enforces the same rule in the database.
  disbursement: z.object({
    released_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    collector: z.string().trim().max(120).optional(),
    method: z.enum(["Cash", "Bank Transfer", "GCash", "Cheque"]).default("Cash"),
    reference: z.string().trim().min(3).max(60).optional(),
  }).refine((d) => d.method === "Cash" || !!d.reference,
    { message: "Enter the transaction or cheque number for a non-cash release.", path: ["reference"] }),
};

module.exports = { validate, schemas, mobileOf, composeName };
