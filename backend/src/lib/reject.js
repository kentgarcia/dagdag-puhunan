"use strict";
// F3 (26 Nov): a rejection always carries a reason. It is kept in
// loan_applications.remarks (unused otherwise), shown on the application, sent
// in the borrower's notice and written to the activity log. The list holds the
// reasons the program already records; "Other" needs a written note.
const REJECT_REASONS = [
  "Incomplete supporting documents",
  "Existing unsettled loan with the cooperative",
  "Business not operating within the service area",
  "Did not pass the credit investigation",
  "Applicant withdrew the request",
  "Other",
];

function rejectRemarks(input = {}) {
  const reason = String(input.reason || "").trim();
  const note = String(input.note || "").replace(/\s+/g, " ").trim();
  if (!reason) return { ok: false, error: "Choose a reason for the rejection." };
  if (!REJECT_REASONS.includes(reason)) return { ok: false, error: "Choose one of the listed reasons, or Other with a note." };
  if (reason === "Other" && note.length < 5) return { ok: false, error: "Write the reason in the note (at least 5 characters)." };
  if (note.length > 240) return { ok: false, error: "The note is too long (240 characters at most)." };
  const remarks = reason === "Other" ? note : note ? `${reason} — ${note}` : reason;
  return { ok: true, reason, note, remarks };
}

module.exports = { REJECT_REASONS, rejectRemarks };
