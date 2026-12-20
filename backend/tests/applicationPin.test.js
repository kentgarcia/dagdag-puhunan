"use strict";
/** An exact pin can come with a new application: inside San Pedro, both numbers, never "verified". */
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://127.0.0.1:9";
process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "x";
const { schemas } = require("../src/middleware/validate");

const base = { surname: "Cruz", first_name: "Ana", business: "Store", category_slug: "sari-sari",
  street: "Rizal St", barangay: "Landayan", amount: 5000, term_months: 12 };
const parse = (o) => schemas.application.safeParse({ ...base, ...o });

test("an application without a pin is still accepted", () => assert.ok(parse({}).success));
test("a pin inside the city is kept", () => {
  const r = parse({ latitude: 14.36, longitude: 121.05 });
  assert.ok(r.success); assert.equal(r.data.latitude, 14.36); assert.equal(r.data.longitude, 121.05);
});
test("a pin needs both numbers", () => {
  assert.ok(!parse({ latitude: 14.36 }).success);
  assert.ok(!parse({ longitude: 121.05 }).success);
});
test("a pin outside the service area is refused", () => {
  assert.ok(!parse({ latitude: 14.9, longitude: 121.05 }).success);
  assert.ok(!parse({ latitude: 14.36, longitude: 125 }).success);
});
test("a caller cannot mark its own pin as verified", () => {
  const r = parse({ latitude: 14.36, longitude: 121.05, location_verified: true });
  assert.ok(r.success); assert.equal(r.data.location_verified, undefined);
});
