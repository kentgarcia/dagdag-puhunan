"use strict";
/**
 * R11: which borrower record, if any, an application belongs to.
 *
 * Until now a returning applicant was joined to an earlier borrower by their name alone, so two people
 * with the same name became one record. Here a name is only the start: the application is linked to an
 * existing borrower when it is the same online account, or the officer said "same person" (migration 027),
 * or the names are alike AND something else agrees (birth date, contact number or email: personMatch in
 * creditHistory.js). A name and a barangay is a question for the officer, never a link.
 */
const { chooseBorrower } = require("./creditHistory");
const { nameScore, LIMITS } = require("./verify");

/** Earlier applications worth looking at: those that already have a borrower record and a name that could be this person's. */
const nameCouldMatch = (app, other) => nameScore(app.full_name || app.name, other.full_name || other.name) >= LIMITS.nameLike;

/** A database row of loan_applications (+ the birth date from the assessment form) as the shared code reads it. */
const identityOf = (row, birthDate) => ({
  ref: row.ref, name: row.full_name || row.name || "", contact: row.contact || "", email: row.email || "", barangay: row.barangay || "",
  birthDate: birthDate || "", borrowerId: row.borrower_id ?? row.borrowerId ?? null, borrowerUserId: row.borrower_user_id ?? row.borrowerUserId ?? null,
});

/** Rows of identity_decisions as the shared code reads them. */
const decisionsOf = (rows) => (rows || []).map((d) => ({ applicationRef: d.application_ref, otherRef: d.other_ref, decision: d.decision }));

/** The body of POST /api/applications/:ref/identity. → { ok, other, decision } or { ok: false, error }. */
function checkIdentityAnswer(body, ref) {
  const other = String(body && body.other_ref || "").trim(), decision = String(body && body.decision || "").trim();
  if (!other) return { ok: false, error: "Say which earlier application this is about." };
  if (other === ref) return { ok: false, error: "Choose a different application." };
  if (decision !== "same" && decision !== "different") return { ok: false, error: "Choose same person or different person." };
  return { ok: true, other, decision };
}

module.exports = { nameCouldMatch, identityOf, decisionsOf, chooseBorrower, checkIdentityAnswer };
