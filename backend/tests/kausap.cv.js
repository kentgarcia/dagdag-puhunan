"use strict";
// T4 · 5-fold cross-validation on the training bank only (the held-out sets are not used here).
// Folds are grouped by the question's core (courtesy words and detail place-holders removed), so a
// pattern variant is never tested against its own hand-written source. Score per setting:
// right answers − wrong answers ("not sure" counts 0): a wrong figure costs more than "not sure".
const K = require("../src/lib/kausap");
const BANK = K.TRAINING;
const core = (t) => t.replace(/<[a-z]+>/g, " ").replace(/\b(po|pakisabi|paki-check|can you tell me|tanong lang|kausap|please show|please|nga|ba|ngayon|sa|mula|noong|para)\b/g, " ").replace(/[,]/g, " ").replace(/\s+/g, " ").trim();
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const fold = (t) => hash(core(t)) % 5;
const SETTINGS = [];
for (const algo of ["nb", "lr"]) for (const chars of [false, true]) SETTINGS.push({ algo, chars });
const THRESHOLDS = [0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5];
const results = [];
for (const st of SETTINGS) {
  const preds = [];
  const t0 = Date.now();
  for (let f = 0; f < 5; f++) {
    const tr = BANK.filter(([, t]) => fold(t) !== f), te = BANK.filter(([, t]) => fold(t) === f);
    const m = K.train(tr, st);
    for (const [want, t] of te) { const c = K.classify(t, m); preds.push({ ok: c.intent === want, p: c.confidence, known: c.known }); }
  }
  const ms = Date.now() - t0;
  const top1 = preds.filter((x) => x.ok).length / preds.length;
  const byTh = THRESHOLDS.map((th) => { let right = 0, wrong = 0, unsure = 0; for (const x of preds) { if (x.p < th || x.known === 0) unsure++; else if (x.ok) right++; else wrong++; } return { th, right, wrong, unsure, score: right - wrong }; });
  const best = byTh.reduce((a, b) => (b.score > a.score ? b : a));
  results.push({ ...st, n: preds.length, top1: +(top1 * 100).toFixed(1), best, byThreshold: byTh, trainMs5Folds: ms });
}
results.sort((a, b) => b.best.score - a.best.score);
module.exports = results;
if (require.main === module) {
  for (const r of results) console.log(`${r.algo.toUpperCase()}${r.chars ? " + letter triples" : ""}: top-1 ${r.top1}%  best threshold ${r.best.th}: right ${r.best.right}, wrong ${r.best.wrong}, not sure ${r.best.unsure} (score ${r.best.score})  [${r.trainMs5Folds} ms]`);
  require("fs").writeFileSync(require("path").join(__dirname, "..", "data", "kausap-cv.json"), JSON.stringify({ run: new Date().toISOString(), folds: 5, bank: BANK.length, results }, null, 1));
}
