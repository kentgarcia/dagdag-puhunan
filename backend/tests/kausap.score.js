"use strict";
// Scores Kausap on a held-out set through the same path the assistant takes
// ("not sure" counts as wrong). Used by the unit tests and the evaluation report.
const BRGYS = Object.keys(require("../src/lib/barangayCoords").BARANGAY_COORDS || require("../src/lib/barangayCoords"));
const CATS = ["Food & Beverage", "Transport Services", "Sari-Sari Store", "Agriculture & Farming", "Handicraft & Retail", "Personal Services"];
const NAMES = ["Imelda V. Mendiola", "Efren E. Mendiola", "Josefina A. Yabut"];
const CTX = { loans: [], apps: [], today: "2026-11-24", barangays: BRGYS, categories: CATS,
  accounts: NAMES.map((n, i) => ({ ref: `T${i}`, name: n, barangay: "Narra", status: "Active", balance: 1000, due: 100, dueDate: "2026-12-01" })) };
function score(K, set, ctx = CTX) {
  let right = 0, detailsRight = 0, detailsTotal = 0; const per = {}, conf = {}, missed = [];
  for (const [want, q, det] of set) {
    const r = K.answer(q, ctx);
    const p = per[want] || (per[want] = { right: 0, total: 0 }); p.total++;
    const okI = r.intent === want;
    let okD = true;
    if (det && Object.keys(det).length) { detailsTotal++; okD = Object.entries(det).every(([k, v]) => r.slots[k] === v); if (okI && okD) detailsRight++; }
    if (okI) { right++; p.right++; } else { const k = `${want} → ${r.intent}`; conf[k] = (conf[k] || 0) + 1; missed.push(`${q} → ${r.intent}`); }
  }
  return { right, total: set.length, accuracy: +(right / set.length * 100).toFixed(1), detailsRight, detailsTotal, perType: per,
           confusions: Object.entries(conf).sort((a, b) => b[1] - a[1]), missed };
}
module.exports = { score, CTX, BRGYS, CATS, NAMES };
