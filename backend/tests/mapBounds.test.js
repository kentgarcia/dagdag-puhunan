"use strict";
/** The map's service-area box in the browser must be the box the server enforces. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const num = (src, key) => Number(new RegExp(`${key}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`).exec(src)[1]);

test("front end and server use the same San Pedro bounds", () => {
  const server = fs.readFileSync(path.join(__dirname, "../src/routes/geocode.js"), "utf8");
  const client = fs.readFileSync(path.join(__dirname, "../../src/dagdagpuhunan-system.jsx"), "utf8");
  const sb = /const BOUNDS = \{([^}]*)\}/.exec(server)[1];
  const cb = /const SAN_PEDRO_BOUNDS = \{([^}]*)\}/.exec(client)[1];
  for (const k of ["minLat", "maxLat", "minLng", "maxLng"]) assert.equal(num(cb, k), num(sb, k), k);
});
