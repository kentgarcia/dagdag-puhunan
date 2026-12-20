"use strict";
// Scores Kausap on questions written by real people (data/kausap-people-questions.csv).
const fs = require("fs");
const K = require("../src/lib/kausap");
const S = require("./kausap.score");
const LABEL = Object.fromEntries(Object.entries({ ...K.INTENT_HELP, greet: "greeting", help: "what you can ask" }).map(([k, v]) => [v.toLowerCase(), k]));
function parseCSV(txt) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < txt.length; i++) { const ch = txt[i];
    if (q) { if (ch === '"' && txt[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && txt[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [h, ...rest] = rows; return rest.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(h.map((k, i) => [k.trim(), (r[i] || "").trim()])));
}
const file = process.argv[2] || require("path").join(__dirname, "..", "data", "kausap-people-questions.csv");
const rows = parseCSV(fs.readFileSync(file, "utf8").replace(/^﻿/, "")).filter((r) => r.written_by.toLowerCase() !== "example");
const set = []; const bad = [];
for (const r of rows) {
  const want = LABEL[r.meant.toLowerCase()] || (K.INTENTS.includes(r.meant) ? r.meant : null);
  if (!want || !r.question) { bad.push(r.question || "(empty)"); continue; }
  const det = {}; if (r.barangay) det.barangay = r.barangay; if (r.month) det.month = r.month; if (r.borrower) det.name = r.borrower;
  set.push([want, r.question, det]);
}
if (!set.length) { console.log(`No questions to score yet in ${file} (example rows are skipped).`); process.exit(0); }
const res = S.score(K, set);
console.log(`Questions from real people: ${res.right}/${res.total} = ${res.accuracy}% right question type; details ${res.detailsRight}/${res.detailsTotal}.`);
if (bad.length) console.log(`Skipped (no recognised "meant" label): ${bad.join(" | ")}`);
console.log("Most confused:", res.confusions.slice(0, 6));
console.log("Missed:\n  " + res.missed.join("\n  "));
