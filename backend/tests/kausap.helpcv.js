"use strict";
// T2 · choose the help cut-off end to end, by 5-fold cross-validation on the help wordings only
// (never the held-out set). In each fold the model is retrained and the help searched without that
// fold's wordings. Positives: those wordings, right if answered from their own section. Negatives:
// that fold's share of the bank's other questions, wrong if they are answered from the help instead.
// Score = right − wrong passage − negatives sent to the help.
const K = require("../src/lib/kausap");
const S = require("./kausap.score");
const { docs } = require("../data/kausap-help-docs.json");
const fold = (q) => [...q].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 11) % 5;
const OTHER = K.BANK.filter(([i]) => !["howto", "help", "greet", "define"].includes(i));
const THS = [];
for (const hi of [0.6, 0.66, 0.75]) for (const lo of [0.3, 0.4, 0.5, 0.6, 0.66, 0.75]) if (lo <= hi) THS.push(`${hi}/${lo}`);
const tally = Object.fromEntries(THS.map((t) => [t, { th: t, right: 0, wrongPassage: 0, notFromHelp: 0, negativesToHelp: 0 }]));
for (let f = 0; f < 5; f++) {
  const qaTrain = K.HELP_QA.filter(([, q]) => fold(q) !== f), qaTest = K.HELP_QA.filter(([, q]) => fold(q) === f);
  const negTest = OTHER.filter(([, q]) => fold(q) === f);
  const model = K.train(K.BANK.filter(([, q]) => fold(q) !== f).concat(qaTrain.map(([, q]) => ["howto", q])));
  for (const th of THS) {
    const [hi, lo] = th.split("/").map(Number); K.setHelpMinCover(hi, lo);
    const ctx = { ...S.CTX, docs };
    for (const [id, q] of qaTest) { const r = K.answer(q, ctx, null, { model, qa: qaTrain }); if (r.intent !== "howto" || !r.sources) tally[th].notFromHelp++; else if (r.sources[0] === id) tally[th].right++; else tally[th].wrongPassage++; }
    for (const [, q] of negTest) { const r = K.answer(q.replace(/<[a-z]+>/g, " "), ctx, null, { model, qa: qaTrain }); if (r.intent === "howto" && r.sources) tally[th].negativesToHelp++; }
  }
}
const res = Object.values(tally).map((r) => ({ ...r, score: r.right - r.wrongPassage - r.negativesToHelp }));
K.setHelpMinCover(0.75, 0.75);
module.exports = res;
if (require.main === module) { console.table(res); require("fs").writeFileSync(require("path").join(__dirname, "..", "data", "kausap-helpcv.json"), JSON.stringify({ run: new Date().toISOString(), positives: K.HELP_QA.length, negatives: OTHER.length, res }, null, 1)); }
