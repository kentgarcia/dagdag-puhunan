"use strict";
/**
 * Barangay reference list (R3, migration 009).
 *
 * One table is the source for every dropdown, filter, report and map. It is
 * reference data with no personal information, so reading it needs no session.
 */
const express = require("express");
const { admin, unwrap } = require("../lib/db");
const { asyncRoute } = require("../middleware/error");

const router = express.Router();

/** GET /api/barangays — active barangays in display order. */
router.get("/", asyncRoute(async (_req, res) => {
  const data = unwrap(await admin().from("barangays")
    .select("id, name, psgc_code, confirmed").eq("active", true).order("sort_order"), "read barangays");
  res.json({ data });
}));

/**
 * The list's id for a submitted value, or null. Asked of the database so the
 * API and the insert trigger can never disagree about what is on the list.
 */
async function resolveBarangay(value) {
  const { data, error } = await admin().rpc("resolve_barangay", { t: String(value ?? "") });
  if (error) { const err = new Error("The barangay list could not be read."); err.status = 503; throw err; }
  return data ?? null;
}

module.exports = router;
module.exports.resolveBarangay = resolveBarangay;
