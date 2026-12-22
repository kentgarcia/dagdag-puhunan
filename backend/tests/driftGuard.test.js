"use strict";
// R5 drift guard. The page file grew by copy: seven prefixed families each drew their own heading, tile and accent colour (R5-A1), and the
// brand green was a hex literal in 43 places, too light for text on white (R5-A4). Until the shared parts replace the families, these tests
// stop the problem from growing: the accent has to pass WCAG AA on every surface it is drawn on, there is one light value of it, and a
// new family or a new copy of the accent fails here with the reason. They do not forbid colour in general: the redesign brings its own.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const JSX = fs.readFileSync(path.join(__dirname, "..", "..", "src", "dagdagpuhunan-system.jsx"), "utf8");

const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (fg, bg, alpha) => "#" + rgb(fg).map((c, i) => Math.round(c * alpha + rgb(bg)[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("");

const LIGHT_ACCENT = "#1A7C45", LIGHT_INK = "#1B6B3F", DARK_ACCENT = "#4ADE80";
const palette = (name) => { const m = new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(JSX); assert.ok(m, name); return Object.fromEntries([...m[1].matchAll(/(\w+):\s*"(#[0-9A-Fa-f]{6})"/g)].map((x) => [x[1], x[2]])); };

test("R5-A4 the light accent passes AA as text on white, on the page tints and on its own 10% tint, and carries white text", () => {
  const surfaces = { white: "#FFFFFF", "page tint": "#F4F9F6", "light tint": "#E5F3EB", "its own 10% tint": over(LIGHT_ACCENT, "#FFFFFF", 0x1a / 255) };
  for (const [name, bg] of Object.entries(surfaces)) assert.ok(ratio(LIGHT_ACCENT, bg) >= 4.5, `${LIGHT_ACCENT} on ${name} ${bg}: ${ratio(LIGHT_ACCENT, bg).toFixed(2)}`);
  assert.ok(ratio("#FFFFFF", LIGHT_ACCENT) >= 4.5, "white text on the accent button");
  assert.ok(ratio(LIGHT_INK, "#E5F3EB") >= 4.5, "the ink green on the lightest tint");
  // the old value, which the browser scan flagged at 4.37 on white and 3.85 on its tint, must not come back
  assert.ok(ratio("#1F8A4E", "#FFFFFF") < 4.5, "the helper measures what the scan measured");
  assert.doesNotMatch(JSX, /#1F8A4E/i, "the old accent is gone");
  assert.doesNotMatch(JSX, /rgba\(31, ?138, ?78/, "and so are its shadows");
});

test("R5-A4 the dark accent passes AA on the dark surfaces", () => {
  const dark = palette("DARK_G");
  for (const k of ["pageBg", "cardBg", "elevated", "surfaceAlt"]) assert.ok(ratio(DARK_ACCENT, dark[k]) >= 4.5, `${DARK_ACCENT} on ${k} ${dark[k]}: ${ratio(DARK_ACCENT, dark[k]).toFixed(2)}`);
});

test("R5-A1 the accent is one pair of values, and the copies of it only go down", () => {
  // The chart series colour (dshSeries) is a graphic, held to 3:1, and is its own value.
  const text = JSX.split("\n").filter((l) => !/dshSeries/.test(l)).join("\n");
  const pairs = text.match(/THEME\.dark \? "#4ADE80" : "#[0-9A-Fa-f]{6}"/g) || [];
  assert.ok(pairs.length > 20, "the pattern the next check counts is still the pattern");
  // the accent, or the darker green the alerts use for words (6.5 on white); a third value is a new green
  for (const p of pairs) assert.ok(p.endsWith(`"${LIGHT_ACCENT}"`) || p.endsWith(`"${LIGHT_INK}"`), `a third light green: ${p}`);
  // Ratchet: 35 on 22 Dec 2026. Fewer is progress (a part that reads the accent once); more means another copy was pasted.
  assert.ok(pairs.length <= 35, `${pairs.length} copies of THEME.dark ? "#4ADE80" : "${LIGHT_ACCENT}": use an existing accent helper (apxAccent, pplAccent...) or the shared one`);
  assert.ok((JSX.match(/#1A7C45/gi) || []).length <= 43, "the literal is written more often than on 22 Dec 2026");
});

test("R5-A1 no new prefixed family of headings, tiles, pills or accents", () => {
  const found = (re) => [...JSX.matchAll(re)].map((m) => m[1]).sort();
  // Each list is the families that existed on 22 Dec 2026. Remove a name when its part is replaced by the shared one; never add one.
  assert.deepStrictEqual(found(/^const ([a-z]+Accent) = \(\) =>/gm), ["admAccent", "apxAccent", "cixAccent", "clxAccent", "dshAccent", "ovsAccent", "pplAccent"], "accent helpers");
  assert.deepStrictEqual(found(/^function ([A-Z][a-z]+Heading)\(/gm), ["ApxHeading", "CixHeading", "ClxHeading", "DshHeading", "OvsHeading", "PplHeading"], "page headings");
  const tiles = found(/^function ([A-Z][A-Za-z]*Tile)\(/gm);
  assert.deepStrictEqual(tiles, ["AdmStatTile", "BorrowerStatTile", "CixTile", "DshTile", "KpiTile"], "tiles");
  const pills = found(/^function ([A-Z][A-Za-z]*Pill)\(/gm);
  assert.deepStrictEqual(pills, ["AdmRolePill", "BorrowerPill", "OvsActionPill"], "pills");
  // the colour of a tone (green, amber, red...) is declared once per family: eight copies of one palette
  assert.deepStrictEqual(found(/^const ([A-Z]+_(?:TONE|HEX)) = \{ green:/gm), ["ADM_HEX", "APX_TONE", "CH_TONE", "CIX_TONE", "CLX_TONE", "DSH_TONE", "OVS_TONE", "PPL_TONE"], "tone palettes");
});
