"use strict";
/**
 * Geocoding proxy.
 *
 * Nominatim's usage policy requires an identifying User-Agent and at most one
 * request per second. A browser cannot honour either — it cannot set a
 * User-Agent, and a hundred users each hold their own rate limit, so a page
 * that geocodes on the client will get the whole deployment blocked rather than
 * one user throttled.
 *
 * Proxying puts both obligations in one place that can actually meet them.
 */
const express = require("express");
const { authenticate, require: requireCap } = require("../middleware/auth");
const { asyncRoute } = require("../middleware/error");
const audit = require("../lib/audit");

const router = express.Router();
router.use(authenticate);

// San Pedro's bounding box. A result outside it is not a San Pedro address, and
// silently accepting one puts a borrower pin in another province.
const BOUNDS = { minLat: 14.30, maxLat: 14.42, minLng: 120.98, maxLng: 121.12 };
const inService = (lat, lng) =>
  lat >= BOUNDS.minLat && lat <= BOUNDS.maxLat && lng >= BOUNDS.minLng && lng <= BOUNDS.maxLng;

// One request per second, enforced across every caller.
let lastCall = 0;
const throttle = async () => {
  const wait = Math.max(0, 1000 - (Date.now() - lastCall));
  if (wait) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
};

/** GET /api/geocode?q=24+Maharlika+Hi-way+Landayan */
router.get("/", requireCap("location.confirm"), asyncRoute(async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 4) return res.status(422).json({ error: "Enter more of the address." });

  await throttle();
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=ph" +
              `&viewbox=${BOUNDS.minLng},${BOUNDS.maxLat},${BOUNDS.maxLng},${BOUNDS.minLat}&bounded=1` +
              `&q=${encodeURIComponent(q + ", San Pedro, Laguna, Philippines")}`;

  let results = [];
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": `DagdagPuhunan/1.0 (LGU San Pedro, Laguna; ${process.env.MAIL_FROM || "noreply@sanpedro.gov.ph"})`,
        "Accept-Language": "en",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return res.status(502).json({ error: "The geocoding service is unavailable." });
    results = await r.json();
  } catch {
    return res.status(504).json({ error: "The geocoding service did not respond in time." });
  }

  const data = results
    .map((x) => ({
      label: x.display_name,
      latitude: Number(x.lat),
      longitude: Number(x.lon),
      confidence: Number(x.importance ?? 0),
    }))
    .filter((x) => inService(x.latitude, x.longitude));

  await audit.record(req, { module: "Borrower Map", action: "Geocoded an address",
                            record: q.slice(0, 80), updatedValue: `${data.length} result(s)` });

  res.json({
    data,
    // Said plainly rather than returning an empty list: an officer needs to know
    // the difference between "no match" and "matched somewhere else entirely".
    note: data.length === 0 && results.length > 0
      ? "Matches were found but all fall outside the San Pedro service area."
      : undefined,
  });
}));

/** PATCH /api/geocode/:ref — confirm or correct a pin by hand. */
router.patch("/:ref", requireCap("location.confirm"), asyncRoute(async (req, res) => {
  const { latitude, longitude, verified = true } = req.body || {};
  const lat = Number(latitude), lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(422).json({ error: "Both latitude and longitude are required." });
  }
  if (!inService(lat, lng)) {
    return res.status(422).json({ error: "That location is outside the San Pedro service area." });
  }

  const { unwrap } = require("../lib/db");
  const data = unwrap(await req.db.from("loan_applications")
    .update({ latitude: lat, longitude: lng, location_verified: Boolean(verified) })
    .eq("ref", req.params.ref).select().single(), "save location");

  await audit.record(req, { module: "Borrower Map", action: verified ? "Confirmed a borrower location" : "Saved an unverified location",
                            record: data.ref, updatedValue: `${lat.toFixed(5)}, ${lng.toFixed(5)}` });
  res.json({ data });
}));

module.exports = router;
