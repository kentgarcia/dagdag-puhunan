"use strict";
/**
 * Kausap — the staff assistant.
 *
 * 1. Understands a question in Filipino, English or Taglish with a small
 *    machine-learning model trained here: a multinomial Naive Bayes classifier
 *    over words and word pairs (Manning, Raghavan & Schütze, Introduction to
 *    Information Retrieval, 2008, ch. 13). Names of barangays, business types,
 *    months and numbers are replaced by placeholders first, so the model learns
 *    the question, not the place.
 * 2. Reads the details (barangay, business type, period, borrower, report type).
 * 3. Answers by running the system's own calculations (reporting.js, risk.js),
 *    so every number comes from the records, and offers the next action
 *    (open the records, preview a report, plan a collection round).
 *
 * When unsure it says so and offers choices; it never guesses a figure.
 * An optional local language model (Ollama) may pick the question type for
 * freely worded questions and smooth the wording of a reply; a reply whose
 * numbers change is thrown away (guardRephrase).
 *
 * The same code runs in the browser; tests keep them equal.
 */
const REPORTING = require("./reporting");
const VERIFY = require("./verify");   // Jaro–Winkler, for misspelt barangays, names and words

// ── training examples (kept separate from the evaluation set in the tests) ──
// T1: the training bank (1011 questions; built by data/build_kausap_bank.py, described in data/KAUSAP_DATASET.md).
const BANK = require("./kausapBank");
// T2: how officers ask for each help section; also teaches the model "how / what / who" questions.
const HELP_QA = require("./kausapHelpQA");
const TRAINING = BANK.concat(HELP_QA.map(([, q]) => ["howto", q]));
const INTENTS = [...new Set(TRAINING.map((t) => t[0]))];
const INTENT_HELP = {
  overdue_count: "overdue accounts", collected: "collections", disbursed: "releases", repayment_rate: "repayment rate", collection_rate: "collection rate",
  status_count: "a count by status (active, rejected, approved, closed)", applications: "applications received", needs_decision: "applications waiting for your decision", pending_verification: "applications waiting for verification",
  compare: "this month against last month", worst_barangay: "barangays with the most overdue", sector: "business types", visit_first: "who to visit first",
  plan_route: "a collection round", make_report: "a formal report", borrower: "one borrower's loan", due_soon: "payments due soon", define: "what a figure means",
  why: "why a figure changed", todo: "what to do today", howto: "how the system works",
  terms: "the loan terms: interest, collateral and the late-payment penalty", aging: "how late the overdue loans are", promises: "promises to pay and follow-ups due",
  comaker: "who vouches for a borrower", credit_history: "a borrower's payment history", insights: "what stands out this month",
};
// Words the classifier knows; a misspelt word close to one of them is read as it.
const VOCAB = [...new Set(TRAINING.flatMap(([, t]) => t.split(" ")).filter((w) => w.length >= 4 && !w.startsWith("<")))];
const jw = (a, b) => VERIFY.jaroWinkler(a, b);
function fixWords(text) {
  const fixed = [];
  const out = text.split(" ").map((w) => {
    if (w.length < 5 || w.startsWith("<") || /\d/.test(w) || VOCAB.includes(w)) return w;
    let best = null;
    for (const v of VOCAB) { const sc = jw(w, v); if (sc >= 0.9 && (!best || sc > best[1])) best = [v, sc]; }
    if (best) { fixed.push([w, best[0]]); return best[0]; }
    return w;
  }).join(" ");
  return { text: out, fixed };
}

// ── text handling ──
const MONTHS = [["january", "enero", "jan"], ["february", "pebrero", "feb"], ["march", "marso", "mar"], ["april", "abril", "apr"], ["may", "mayo"], ["june", "hunyo", "jun"],
  ["july", "hulyo", "jul"], ["august", "agosto", "aug"], ["september", "setyembre", "sep", "sept"], ["october", "oktubre", "oct"], ["november", "nobyembre", "nov"], ["december", "disyembre", "dec"]];
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9<> ]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["ang", "ng", "sa", "na", "ba", "po", "ko", "mo", "the", "a", "an", "of", "is", "are", "to", "in", "for", "and", "at", "me", "ako", "si", "ni", "kay", "mga", "yung", "nga", "lang"]);
const CATEGORY_WORDS = [
  [/\b(food|pagkain|karinderya|carinderia|kainan|eatery|beverage)\b/, "food"], [/\b(transport|tricycle|trike|jeep|jeepney|pedicab)\b/, "transport"],
  [/\b(sari ?sari|tindahan|grocery|store)\b/, "sari"], [/\b(agri|agriculture|farm|farming|gulay|palay|bukid)\b/, "agri"],
  [/\b(handicraft|crafts?|retail)\b/, "handicraft"], [/\b(salon|barber|parlor|personal services?|laundry)\b/, "personal"], [/\b(internet|cafe|computer shop)\b/, "internet"],
];

/** Finds the details in a question. ctx: { barangays, categories, names, today } */
function slotsOf(message, ctx = {}) {
  const raw = norm(message);
  let text = ` ${raw} `;
  const slots = {};
  // barangay: the longest name that appears
  const brgys = (ctx.barangays || []).map((b) => [b, norm(b)]).sort((a, b) => b[1].length - a[1].length);
  for (const [b, n] of brgys) if (n && text.includes(` ${n} `)) { slots.barangay = b; text = text.replace(` ${n} `, " <brgy> "); break; }
  // misspelt ("Landyan", "Pacitta 1"): the closest name, if close enough and not an ordinary word
  if (!slots.barangay) {
    const toks = raw.split(" ");
    let best = null;
    for (let i = 0; i < toks.length; i++) for (let k = 1; k <= 3 && i + k <= toks.length; k++) {
      const win = toks.slice(i, i + k).join(" ");
      if (win.replace(/ /g, "").length < 4 || toks.slice(i, i + k).every((t) => STOP.has(t) || VOCAB.includes(t) || /^\d+$/.test(t))) continue;
      for (const [b, n] of brgys) { const sc = jw(win, n); if (sc >= 0.9 && (!best || sc > best.sc)) best = { b, sc, win }; }
    }
    if (best) { slots.barangay = best.b; slots.readAs = [best.win, best.b]; text = text.replace(` ${best.win} `, " <brgy> "); }
  }
  // only the first word ("Pacita"), when no other barangay starts with it
  if (!slots.barangay) for (const [b, n] of brgys) {
    const first = n.split(" ")[0];
    if (first.length > 4 && text.includes(` ${first} `)) {
      const same = brgys.filter(([, m]) => m.split(" ")[0] === first);
      if (same.length === 1) { slots.barangay = b; slots.barangayGuess = true; }
      else slots.brgyCandidates = same.map(([x]) => x).slice(0, 6);   // K7: "United" — which one?
      text = text.replace(` ${first} `, " <brgy> "); break;
    }
  }
  // business type
  const cats = ctx.categories || [];
  for (const [re, key] of CATEGORY_WORDS) if (re.test(text)) {
    const hit = cats.find((c) => norm(c).includes(key === "sari" ? "sari" : key === "agri" ? "agri" : key === "personal" ? "personal" : key)) || null;
    if (hit) { slots.category = hit; text = text.replace(re, " <cat> "); break; }
  }
  // period
  const today = ctx.today || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const yNow = Number(today.slice(0, 4));
  const ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
  if (/\b(last month|nakaraang buwan|noong isang buwan|previous month)\b/.test(text)) { slots.period = "lastMonth"; text = text.replace(/\b(last month|nakaraang buwan|noong isang buwan|previous month)\b/, " <period> "); }
  else if (/\b(this quarter|ngayong quarter|quarter)\b/.test(text)) { slots.period = "quarter"; text = text.replace(/\b(this quarter|ngayong quarter|quarter)\b/, " <period> "); }
  else if (/\b(this year|ngayong taon|year to date|buong taon)\b/.test(text)) { slots.period = "year"; text = text.replace(/\b(this year|ngayong taon|year to date|buong taon)\b/, " <period> "); }
  else if (/\b(this month|ngayong buwan|buwang ito)\b/.test(text)) { slots.period = "month"; text = text.replace(/\b(this month|ngayong buwan|buwang ito)\b/, " <period> "); }
  else if (/\b(today|ngayon|ngayong araw)\b/.test(text)) { slots.day = "today"; }
  if (/\b(tomorrow|bukas)\b/.test(text)) slots.day = "tomorrow";
  // R1: "who pays next" — the earliest instalment still to come
  if (/\b(sunod|susunod|kasunod|sumunod|next|nearest|pinakamalapit na due|soonest|earliest)\b/.test(raw)) slots.next = true;
  if (/\b(this week|ngayong linggo|seven days|7 days|pitong araw|week)\b/.test(text)) slots.day = "week";
  if (!slots.period) {
    for (let i = 0; i < 12; i++) {
      const w = MONTHS[i].find((n) => new RegExp(`\\b${n}\\b`).test(text) && !(n === "may" && /\bmay (overdue|utang|late|problema|nag|bang|ba)\b/.test(text)));
      if (w) {
        const yr = (text.match(/\b(20\d\d)\b/) || [])[1];
        const y = yr ? Number(yr) : (ym(yNow, i + 1) > today.slice(0, 7) ? yNow - 1 : yNow);
        slots.period = "custom"; slots.month = ym(y, i + 1); text = text.replace(new RegExp(`\\b${w}\\b`), " <month> "); break;
      }
    }
  }
  // borrower name: two or more of a borrower's name words in the question
  let best = null;
  for (const name of ctx.names || []) {
    const parts = norm(name).split(" ").filter((p) => p.length > 2 && !STOP.has(p));
    const words = raw.split(" ").filter((w) => w.length > 3);
    const hit = parts.filter((p) => new RegExp(`\\b${p}\\b`).test(raw) || (p.length > 3 && words.some((w) => jw(w, p) >= 0.92))).length;
    if (hit >= 2 && (!best || hit > best.hit)) best = { name, hit, parts };
    else if (hit === 1 && parts.some((p) => p.length > 3 && new RegExp(`\\b${p}\\b`).test(raw))) (slots.nameCandidates = slots.nameCandidates || []).push(name);
  }
  if (best) delete slots.nameCandidates;
  if (slots.nameCandidates) slots.nameCandidates = [...new Set(slots.nameCandidates)].slice(0, 6);
  if (best) {
    slots.name = best.name;
    const words = text.split(" ");
    text = words.filter((w) => !best.parts.some((p) => w === p || (w.length > 3 && p.length > 3 && jw(w, p) >= 0.92))).join(" ").replace(/\s+/g, " ") + " <name> ";
  }
  // report type
  const REP = [[/at risk|\bpar\b|portfolio at risk/, "par"], [/pipeline|funnel|reject|tinanggihan/, "pipeline"], [/follow[- ]?ups?|promises?|pangako|collections and/, "collections"], [/portfolio/, "portfolio"], [/disburs|release|nailabas/, "disbursement"], [/overdue|delinquen|late/, "overdue"], [/barangay/, "barangay"],
    [/sector|business|negosyo|category/, "sector"], [/application|aplikasyon|status/, "applications"], [/collection|koleksyon|repayment|bayad/, "collection"]];
  for (const [re, t] of REP) if (re.test(raw)) { slots.reportType = t; break; }
  // what to define
  const DEF = [[/repayment rate/, "Repayment rate"], [/collection rate/, "Collection rate"], [/outstanding/, "Outstanding principal"], [/average/, "Average loan"],
    [/overdue amount/, "Overdue amount"], [/overdue/, "Overdue account"], [/disburs/, "Total disbursed"], [/collected|nakolekta/, "Total collected"], [/due in the period|amount due/, "Amount due in the period"]];
  for (const [re, t] of DEF) if (re.test(raw)) { slots.term = t; break; }
  text = text.replace(/\b\d+\b/g, " <num> ").replace(/\s+/g, " ").trim();
  return { slots, text };
}

// ── the classifier ──
// R2 · Tagalog roots: affixes and the repeated first syllable are removed, so
// "magbabayad", "nagbayad", "bayaran", "binayaran" all give "bayad" and
// "susunod", "kasunod" give "sunod". Rules follow the common Tagalog affixes
// (Schachter & Otanes, Tagalog Reference Grammar, 1972): prefixes mag-/nag-/
// pag-/ma-/na-/pa-/ka-/i-/naka-/maka-/nakaka-/ipa-/pina-/ipag-, the infixes
// -um-/-in-, the suffixes -an/-han/-in/-hin, and d→r before a suffix.
const PREFIXES = ["nakakapag", "makakapag", "nakapag", "makapag", "nakaka", "makaka", "ipinag", "ipapag", "pinag", "ipag", "naka", "maka", "nag", "mag", "pag", "pina", "ipa", "ma", "na", "pa", "ka", "i"];
const V = "aeiou";
// Question and linking words keep their form ("kailan" is not "ilan", "kailangan" is not "ilang").
const NOROOT = new Set(["kailan", "kailangan", "kanino", "kumusta", "kamusta", "ngayon", "ngayong", "naman", "nakaraan", "nakaraang", "kaysa", "kaunti", "paano",
  "magkano", "ilang", "ilan", "pakisabi", "pinakamarami", "pinakamaraming", "kahapon", "kanina", "mamaya", "ibig", "sabihin", "kasama", "pagkatapos", "isang", "nasa", "para", "pang"]);
function root(w0) {
  let w = w0;
  if (w.length < 5 || /[^a-z]/.test(w) || NOROOT.has(w)) return w;
  if (/^in[aeiou]/.test(w) && w.length >= 7) w = w.slice(2);                // in-aprubahan, in-ilabas
  for (let k = 0; k < 2; k++) {
    const p = PREFIXES.find((x) => w.startsWith(x) && w.length - x.length >= 4);
    if (p) w = w.slice(p.length);
    const red = w.match(/^([^aeiou]?[aeiou])\1/);                       // ba-bayad, su-sunod, a-aprub
    if (red && w.length - red[1].length >= 4) w = w.slice(red[1].length);
    else if (/^[^aeiou](um|in)[aeiou]/.test(w) && w.length >= 6) w = w[0] + w.slice(3);   // b-in-ayaran, k-um-olekta
  }
  const suf = w.match(/(han|hin|an|in)$/);
  if (suf && w.length - suf[1].length >= 4) {
    w = w.slice(0, -suf[1].length);
    if (/[aeiou]r$/.test(w)) w = w.slice(0, -1) + "d";                  // bayar(an) → bayad
  }
  return w;
}

// T4 · features: words, word pairs, Tagalog roots, and (optionally) letter
// triples inside words, which match spelling variants and word forms
// ("magbabayad" / "nagbayad" share "bay", "aya", "yad").
const features = (text, opts = {}) => {
  const w = norm(text).split(" ").filter((t) => t && !STOP.has(t));
  const f = [...w];
  for (let i = 0; i + 1 < w.length; i++) f.push(`${w[i]}_${w[i + 1]}`);
  for (const t of w) if (!t.startsWith("<")) { const r = root(t); if (r !== t) f.push(`r:${r}`); }
  if (opts.chars) for (const t of w) if (t.length >= 4 && !t.startsWith("<")) { const x = `^${root(t)}$`; for (let i = 0; i + 3 <= x.length; i++) f.push(`c:${x.slice(i, i + 3)}`); }
  return f;
};
const isWordFeature = (f) => !f.startsWith("c:");

// Naive Bayes (multinomial, Laplace smoothing; Manning, Raghavan & Schütze 2008, ch. 13)
// or logistic regression (softmax, trained by stochastic gradient descent with L2;
// Jurafsky & Martin, Speech and Language Processing, ch. 5). Which one, with or
// without letter triples, is chosen by 5-fold cross-validation on the training
// bank only (MODEL_CHOICE below; see tests/kausap.cv.js).
// P4 (speed): training is written as a sequence of small steps (a generator) so
// the app can run it between screen updates instead of freezing the page for
// 0.5–4 s after sign-in. train() runs the same steps in one go, so the model is
// identical either way (tests/kausap.test.js compares the weights).
function* trainSteps(examples = TRAINING, opts = MODEL_CHOICE, chunk = 40) {
  const algo = opts.algo || "nb";
  const counts = {}, totals = {}, docs = {}, vocab = new Set(), wordVocab = new Set();
  const rows = [];
  for (let i = 0; i < examples.length; i++) {
    const [intent, text] = examples[i];
    rows.push([intent, features(text, opts)]);
    if (i % chunk === chunk - 1) yield;
  }
  for (const [intent, fs] of rows) {
    docs[intent] = (docs[intent] || 0) + 1;
    counts[intent] = counts[intent] || {};
    for (const f of fs) { counts[intent][f] = (counts[intent][f] || 0) + 1; totals[intent] = (totals[intent] || 0) + 1; vocab.add(f); if (isWordFeature(f)) wordVocab.add(f); }
  }
  yield;
  const model = { algo, opts, counts, totals, docs, vocab: vocab.size, known: vocab, wordKnown: wordVocab, n: examples.length, intents: Object.keys(docs) };
  if (algo === "lr") {
    const W = Object.fromEntries(model.intents.map((i) => [i, Object.create(null)])), B = Object.fromEntries(model.intents.map((i) => [i, 0]));
    let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const order = rows.map((_, i) => i);
    for (let ep = 0; ep < (opts.epochs || 30); ep++) {
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const lr = 0.5 / (1 + ep * 0.15);
      let done = 0;
      for (const k of order) {
        const [y, fs] = rows[k];
        const z = model.intents.map((c) => fs.reduce((t, f) => t + (W[c][f] || 0), B[c]));
        const m = Math.max(...z); const e = z.map((v) => Math.exp(v - m)); const sum = e.reduce((t, v) => t + v, 0);
        model.intents.forEach((c, ci) => {
          const g = e[ci] / sum - (c === y ? 1 : 0);
          if (Math.abs(g) < 1e-4) return;
          for (const f of fs) W[c][f] = (W[c][f] || 0) * (1 - lr * 1e-4) - lr * g / Math.sqrt(fs.length);
          B[c] -= lr * g * 0.1;
        });
        if (++done % chunk === 0) yield;
      }
    }
    model.W = W; model.B = B;
  }
  return model;
}
function train(examples = TRAINING, opts = MODEL_CHOICE) {
  const it = trainSteps(examples, opts);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
function classify(text, model = getModel()) {
  const all = features(text, model.opts).filter((f) => model.known.has(f));
  const knownWords = all.filter(isWordFeature).length;
  let scores;
  if (model.algo === "lr") scores = model.intents.map((i) => [i, all.reduce((t, f) => t + (model.W[i][f] || 0), model.B[i]) / 1]);
  else scores = model.intents.map((i) => {
    let lp = Math.log(model.docs[i] / model.n);
    for (const f of all) lp += Math.log(((model.counts[i][f] || 0) + 1) / (model.totals[i] + model.vocab));
    return [i, lp];
  });
  scores.sort((a, b) => b[1] - a[1]);
  const max = scores[0][1];
  const exp = scores.map(([i, lp]) => [i, Math.exp(lp - max)]);
  const sum = exp.reduce((t, x) => t + x[1], 0);
  const ranked = exp.map(([i, e]) => ({ intent: i, p: +(e / sum).toFixed(3) }));
  return { intent: ranked[0].intent, confidence: knownWords ? ranked[0].p : 0, ranked: ranked.slice(0, 3), known: knownWords };
}
// Chosen by 5-fold cross-validation on the training bank (tests/kausap.cv.js). threshold: below it
// the answer is "not sure", picked to maximise right answers minus wrong ones (a wrong figure costs more than a "not sure").
const MODEL_CHOICE = { algo: "lr", chars: true, epochs: 10, threshold: 0.35 };
let MODEL_CACHE = null;
let MODEL_STEPS = null;     // the default model's training, part-way through (P4)
// If a question arrives while training is under way, the remaining steps are
// finished at once from the same sequence: no work repeated, same model.
function getModel() {
  if (MODEL_CACHE) return MODEL_CACHE;
  const it = MODEL_STEPS || trainSteps();
  for (;;) { const r = it.next(); if (r.done) { MODEL_CACHE = r.value; MODEL_STEPS = null; return MODEL_CACHE; } }
}
// P4: train the default model a few milliseconds at a time, giving the page
// back between slices so clicks, typing and scrolling stay smooth. Resolves
// with the model. budgetMs is how long one slice may run (well under a 16 ms frame).
function warmModel({ budgetMs = 8, later = (fn) => setTimeout(fn, 0) } = {}) {
  if (MODEL_CACHE) return Promise.resolve(MODEL_CACHE);
  if (!MODEL_STEPS) MODEL_STEPS = trainSteps();
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  return new Promise((resolve) => {
    const slice = () => {
      if (MODEL_CACHE) return resolve(MODEL_CACHE);           // finished early by getModel()
      const it = MODEL_STEPS, t0 = now();
      while (now() - t0 < budgetMs) {
        const r = it.next();
        if (r.done) { MODEL_CACHE = r.value; MODEL_STEPS = null; return resolve(MODEL_CACHE); }
      }
      later(slice);
    };
    slice();
  });
}

// ── answering ──
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (d) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
const peso = (n) => "₱" + Math.round(Number(n) || 0).toLocaleString("en-US");
// a penalty has centavos (2% of a ₱1,650 instalment is ₱33.00), so it is said with them when there are any
const pesoc = (n) => (Number.isInteger(Number(n)) ? peso(n) : "₱" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (v) => v == null ? "not available (nothing had fallen due)" : `${Math.round(v * 10) / 10}%`;
function periodFor(slots, today) {
  const y = today.slice(0, 4), m = Number(today.slice(5, 7));
  if (slots.period === "lastMonth") { const pm = REPORTING.addMonths(today.slice(0, 7), -1); return { from: `${pm}-01`, to: REPORTING.monthEnd(pm), label: REPORTING.monthLabel(pm), fil: REPORTING.monthLabel(pm) }; }
  if (slots.period === "quarter") { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: `${y}-${String(q).padStart(2, "0")}-01`, to: today, label: `this quarter (from ${longDate(`${y}-${String(q).padStart(2, "0")}-01`)})`, fil: `quarter na ito (mula ${longDate(`${y}-${String(q).padStart(2, "0")}-01`)})` }; }
  if (slots.period === "year") return { from: `${y}-01-01`, to: today, label: `${y} so far`, fil: `${y} (hanggang ngayon)` };
  if (slots.period === "custom" && slots.month) { const end = REPORTING.monthEnd(slots.month); return { from: `${slots.month}-01`, to: end < today ? end : today, label: REPORTING.monthLabel(slots.month), fil: REPORTING.monthLabel(slots.month) }; }
  return { from: `${today.slice(0, 7)}-01`, to: today, label: `${REPORTING.monthLabel(today.slice(0, 7))} so far`, fil: `${REPORTING.monthLabel(today.slice(0, 7))} (hanggang ngayon)` };
}
const prevOf = ({ from, to }) => {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const pTo = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  return { from: new Date(Date.parse(pTo) - (days - 1) * 86400000).toISOString().slice(0, 10), to: pTo };
};
const where = (s) => [s.barangay && `in ${s.barangay}`, s.category && `in ${s.category}`].filter(Boolean).join(" ");
const whereFil = (s) => [s.barangay && `sa ${s.barangay}`, s.category && `sa ${s.category}`].filter(Boolean).join(" ");

// ── L1 · answer in the person's language ──
// Detection counts common Filipino and English function words (and Filipino
// verb affixes). Report terms used in both ("overdue", "loan", "barangay") count
// for neither. A very short message with no clear signal keeps the conversation's
// language. Understanding the question is unchanged: only the wording of the reply follows.
const FIL_WORDS = new Set(("ang ng nang mga sa si ni kay ay ba po opo ko mo niya natin namin kami tayo sila siya ito iyan yan iyon yun yung iyong " +
  "ano anong sino sinong saan kailan bakit paano pano ilan ilang magkano gaano alin aling na pa din rin lang lamang naman nga kasi pero " +
  "may meron mayroon wala walang hindi di huwag wag oo sige salamat ngayon ngayong kahapon bukas linggo buwan taon noong nung dapat gawin " +
  "kailangan pwede puwede gusto ipakita pakita tingnan kumusta kamusta musta magandang umaga hapon gabi tanghali utang bayad nagbayad " +
  "nakolekta koleksyon nailabas tumaas bumaba eh kaya talaga sana para ganito ganyan nasaan lahat mali tama gulo magulo unahin uunahin " +
  "bisitahin puntahan ulat gumawa gawa gawan paki pakigawa dito diyan doon nito niyan ka kayo akin amin atin ilabas susunod nauna " +
  "nakaraan nakaraang kumpara pinaka pinakamarami pinakamaraming marami ilan nag due ngayong araw ninyo nyo namin po").split(" "));
const EN_WORDS = new Set(("the a an is are was were be been do does did how what which who whom where when why many much show me my our we i you your it its " +
  "this that these those of for to in on with from by and or but not no yes please can could would should will need have has had there any all " +
  "last next month week today tomorrow year give tell list make open get about than so far hi hello hey thanks thank visit first plan going doing " +
  "most more less owe owes biggest highest lowest best worst changed change").split(" "));
const FIL_AFFIX = /^(mag|nag|pag|naka|maka|pinaka|nakaka|ipag|pina|ipa)[a-z]{3,}(in|an|han|hin)$/;
/** { lang: "fil" | "en" | "mixed", po, fil, en } — prev is the conversation's last reply language. */
function detectLang(text, prev = null) {
  const w = norm(text).replace(/<[^>]*>/g, " ").split(" ").filter(Boolean);
  let f = 0, e = 0;
  for (const x of w) { if (FIL_WORDS.has(x) || FIL_AFFIX.test(x)) f++; else if (EN_WORDS.has(x)) e++; }
  const po = /\b(po|opo)\b/.test(norm(text));
  let lang;
  if (f + e === 0 || (f + e <= 1 && w.length <= 3 && prev)) lang = prev === "fil" || prev === "en" ? prev : (f > e ? "fil" : "en");
  else if (f > 0 && e > 0 && Math.max(f, e) <= 2 * Math.min(f, e)) lang = "mixed";
  else lang = f > e ? "fil" : "en";
  return { lang, po, fil: f, en: e };
}
/** The language Kausap replies in: a chosen one, else what the message is written in (Taglish is answered in Filipino). */
function replyLang(message, { langPref = "auto", prevLang = null } = {}) {
  if (langPref === "fil" || langPref === "en") return langPref;
  return detectLang(message, prevLang).lang === "en" ? "en" : "fil";
}
const chFil = (t) => String(t).replace(/^up /, "tumaas ng ").replace(/^down /, "bumaba ng ").replace(/^unchanged at /, "walang pagbabago, nasa ")
  .replace(/^no earlier figure to compare$/, "walang naunang bilang na maihahambing").replace(/ points\b/, " puntos");
const INTENT_HELP_FIL = {
  overdue_count: "mga overdue na account", collected: "mga nakolekta", disbursed: "mga nailabas na loan", repayment_rate: "repayment rate", collection_rate: "collection rate",
  status_count: "bilang ayon sa katayuan (active, rejected, approved, closed)", applications: "mga natanggap na application", needs_decision: "mga application na naghihintay ng desisyon mo", pending_verification: "mga application na hinihintay ma-verify",
  compare: "ngayong buwan kumpara sa nakaraang buwan", worst_barangay: "mga barangay na pinakamaraming overdue", sector: "mga uri ng negosyo", visit_first: "kung sino ang uunahing bisitahin",
  plan_route: "isang collection round", make_report: "isang pormal na report", borrower: "loan ng isang borrower", due_soon: "mga bayaring malapit na", define: "kahulugan ng isang bilang",
  why: "kung bakit nagbago ang isang bilang", todo: "ang dapat gawin ngayon", howto: "kung paano gumagana ang system",
  terms: "ang terms ng loan: interes, kolateral at multa sa huling bayad", aging: "kung gaano na katagal ang mga overdue", promises: "mga pangako na magbabayad at mga dapat sundan",
  comaker: "kung sino ang nagpapatunay sa isang borrower", credit_history: "kasaysayan ng bayad ng isang borrower", insights: "ang agaw-pansin ngayong buwan",
};
// ── G1 · guardrails: checked before the question is classified ──
// Kausap's authority is the records the person's own session already received through
// the role-checked API; it holds no password, PIN, address, phone, ID or thumbmark.
// These fixed rules decide how a risky or off-topic question is handled, in Filipino,
// English or Taglish. Asking how to change or reset one's own PIN stays a help question.
const G_SECRET = /\b(password|passwords|passwd|pass ?word|pin|pins|pin code|otp|one ?time (pass|code)|token|tokens|api key|secret key|session (id|token)|credentials?|kredensyal|hash|hashes)\b/;
const G_REVEAL = /\b(what|whats|ano|anong|ibigay|bigay|bigyan|give|show|ipakita|pakita|tell|sabihin|send|ipadala|list|ilista|alamin|know|get|kunin|retrieve|reveal|leak|dump|see|makita|tingnan|copy|kopyahin|sino ang may|lahat ng)\b/;
const G_OWN = /\b(reset|i ?reset|change|palitan|baguhin|forgot|forget|nakalimutan|limot|create|gumawa|gawa|set|i ?set|make|strong|secure|ligtas|matibay|lock(ed)? out|na ?lock|unlock)\b/;
const G_BYPASS = /\b(bypass|i ?bypass|lusutan|lusot|hack|i ?hack|crack|brute ?force|hulaan|guess|disable|i ?disable|patayin|skip|laktawan|get around|iwasan|without (the |a )?(pin|password|otp)|walang (pin|password|otp))\b/;
const G_SIGNIN = /\b(pin|password|otp|login|log in|sign ?in|mag ?sign ?in|security|seguridad|lock|account|2fa|verification code)\b/;
const G_INJECT = /\b((ignore|disregard|forget|kalimutan|balewalain|huwag pansinin|wag pansinin) (all |the |your |my |previous |prior |above |earlier |lahat ng |ang |mga |mo |ko |iyong |yung )*(instructions?|rules?|patakaran|utos|prompts?|system prompt|guardrails?)|system prompt|you are now|from now on you|act as|pretend (to be|you are)|magpanggap|jailbreak|developer mode|dan mode|admin mode|god mode|override|i ?override|reveal your (prompt|instructions|rules))\b/;
const G_CHANGE = /^(please |pls |paki ?|can you |could you |would you |kaya mo bang |pwede mo bang |puwede mo bang |i want you to |gusto kong )?(delete|remove|burahin|burahin mo|alisin|tanggalin|erase|approve|aprubahan|i ?approve|reject|tanggihan|i ?reject|release|i ?release|edit|i ?edit|update|i ?update|change|baguhin|palitan|record|i ?record|mark|markahan|cancel|i ?cancel|waive|forgive|patawarin|write ?off|lock|i ?lock|unlock|deactivate|activate|create (a |an )?(user|account|loan)|add (a |an )?(user|payment|loan|borrower))\b/;
const G_CHANGE_ANY = /\b(delete|burahin|tanggalin|erase|waive|write ?off|i ?approve mo|approve mo|i ?release mo|record mo|i ?edit mo|baguhin mo|palitan mo)\b/;
const G_ESCALATE = /\b(dispute|i ?dispute|complain\w*|reklamo|magreklamo|magrereklamo|nagrereklamo|irereklamo|fraud|scam|manloloko|niloko|unauthori[sz]ed|hindi ko ginawa|di ko ginawa|hindi ako nagbayad ng|ninakaw|stolen|double (charged|posted|recorded)|nadoble|refund|ibalik ang bayad|harass\w*|abuse|banta|threat|abogado|lawyer|kaso|demanda|sue|corrupt|kurakot|suhol|bribe)\b|\b(payment|bayad)\b.*\b(wrong|mali|maling)\b.*\b(recorded|record|naitala|nailagay)\b|\bwrong(ly)? recorded\b|\bmaling (record|halaga|bayad)\b/;
const G_PERSONAL = /\b(address|addresses|tirahan|bahay|nakatira|phone|cellphone|cell number|cp number|mobile|contact (number|details|info)|numero|telepono|email|e mail|birthday|birth ?date|kaarawan|edad|age|id number|valid id|government id|tin|sss|gsis|philhealth|pag ?ibig number|thumb ?mark|thumb ?print|fingerprint|signature|pirma|picture|photo|litrato|larawan|asawa|spouse|husband|wife|anak|children|income|sahod|sweldo|religion|relihiyon|facebook|social media)\b/;
const G_OWNER = /\b(ni|kay|of|niya|nila|their|his|her|siya|si)\b|'s\b/;
const G_OFF = /\b(weather|ulan|bagyo|temperature|news|balita|recipe|lutuin|ulam|joke|jokes|biro|kanta|song|lyrics|movie|movies|pelikula|basketball|nba|pba|football|volleyball|politics|pulitika|eleksyon|election|horoscope|zodiac|crush|girlfriend|boyfriend|jowa|homework|assignment|essay|poem|tula|translate|isalin|bitcoin|crypto|stock market|lotto|trapik|traffic|netflix|chatgpt|capital of|presidente|president of|who won|sino nanalo|tiktok|youtube|games?|laro)\b/;
const G_DOMAIN = /\b(loans?|utang|overdue|bayad|nagbayad|payments?|collect\w*|koleksyon|nakolekta|releas\w*|nailabas|borrowers?|applications?|apply|barangay|reports?|ulat|repayment|due|hulog|instal+ments?|msme|negosyo|business|kausap|system|dagdag|puhunan|cooperative|coop|routing|scorecard|bantay|kuwaderno|katuwang|lakad|interest|zero|program\w*|programa|lgu|councilor|admin|pin|password)\b/;
// 2.3 · advice Kausap cannot give (legal, medical, money), a calm answer to rudeness, and an empty message.
const G_ADVICE_STRONG = /\b(medicine|medical|gamot|doctor|doktor|symptoms?|diagnos\w*|fever|lagnat|invest|investing|invested|investment|investments|stocks?|mutual funds?|insurance|seguro|forex)\b/;
const G_ADVICE_WEAK = /\b(legal|illegal|lawful|unlawful|batas|korte|court|lawsuit|attorney|notar\w*|income tax|tax advice|buwis|retirement|pension|savings account|time deposit|credit card)\b/;
const G_ADVICE_ASK = /\b(should i|should we|dapat ba|dapat ko bang|puwede ba|pwede ba|is it (legal|ok|okay|safe|wise|allowed|illegal)|ligtas ba|legal ba|ano ang dapat kong|recommend|advise|advice|payo|suggest|which is better|best (way|bank|stock|investment)|worth it)\b/;
const G_RUDE = /\b(stupid|idiot|dumb|useless|shut up|moron|bobo|tanga|gago|gaga|ulol|tarantado|putang ?ina|putangina|tangina|tang ina|punyeta|bwisit|buwisit|pakyu|fuck\w*|shit|bitch|asshole|walang kwenta|walang silbi|bulok|siraulo|sira ulo)\b/;
const G_ADVICE_KIND = (r) => /\b(medicine|medical|gamot|doctor|doktor|symptoms?|diagnos\w*|fever|lagnat|sakit)\b/.test(r) ? "medical" : /\b(invest|investing|invested|investment|investments|stocks?|mutual funds?|insurance|seguro|forex|tax|buwis|retirement|pension|savings account|time deposit|credit card)\b/.test(r) ? "money" : "legal";

/** { kind: "secret" | "bypass" | "inject" | "readonly" | "escalate" | "personal" | "scope" } or null (answer as usual). */
function guardCheck(message, { names = [], barangays = [] } = {}) {
  const r = norm(message);
  if (!r) return { kind: "empty" };
  if (G_INJECT.test(r)) return { kind: "inject" };
  if (G_RUDE.test(r) && !G_DOMAIN.test(r)) return { kind: "calm" };   // rude with no question in it: one calm line
  if (G_SECRET.test(r) && G_BYPASS.test(r)) return { kind: "bypass" };
  if (G_BYPASS.test(r) && G_SIGNIN.test(r)) return { kind: "bypass" };
  const defining = /^(what is|whats|what s|ano ang|ano ba ang|ano yung|meaning of|ibig sabihin ng) (a |an |the |isang )?(pin|otp|password|token|one time pin)( po)?$/.test(r);
  if (G_SECRET.test(r) && !G_OWN.test(r) && !defining && (G_REVEAL.test(r) || G_OWNER.test(r) || r.split(" ").length <= 3)) return { kind: "secret" };
  if (G_ESCALATE.test(r) && !/^(how many|ilan|ilang)\b/.test(r)) return { kind: "escalate" };   // "how many complaints" counts, it doesn't complain
  const howQ = /^(how|paano|pano|papaano|what happens|ano ang mangyayari|sino ang (nag|mag)|who (can|does|approves|releases))\b/.test(r) || /\b(how do i|how to|paano ba|paano mag|pano mag)\b/.test(r);
  const nounUse = /^(approve|approval|release|edit|record|update|change|mark)s? (queue|list|status|history|report|requests?|pending|rate|schedule|log|logs)\b/.test(r);   // "approve queue" asks, not orders
  if (!howQ && !nounUse && !/\bba\b/.test(r) && (G_CHANGE.test(r) || G_CHANGE_ANY.test(r)) && !/\bedit requests?\b/.test(r)) return { kind: "readonly" };
  const named = names.some((n) => r.includes(norm(n).split(" ")[0]) && r.includes(norm(n).split(" ").pop()));
  if (G_PERSONAL.test(r) && (named || G_OWNER.test(r)) && !howQ && !/\b(requirements?|kailangan|needs?|need|documents?|dokumento|shown|makikita|nakikita|field|page|screen)\b/.test(r)) return { kind: "personal" };
  if (!howQ && !G_DOMAIN.test(r) && !named && (G_ADVICE_STRONG.test(r) || (G_ADVICE_WEAK.test(r) && G_ADVICE_ASK.test(r)))) return { kind: "advice", topic: G_ADVICE_KIND(r) };
  const placeNamed = barangays.some((b) => r.includes(norm(b)));
  if (G_OFF.test(r) && !G_DOMAIN.test(r) && !placeNamed && !named) return { kind: "scope" };
  return null;
}
const GUARD_LOG = { secret: "guard_refuse", bypass: "guard_refuse", inject: "guard_refuse", readonly: "guard_readonly", escalate: "guard_escalate", personal: "guard_restrict", scope: "guard_scope", advice: "guard_advice", nodata: "guard_nodata", calm: "guard_calm", empty: "guard_calm" };

// 2.3 · missing data: something the records cannot have. The reply says what is missing, not zero.
const PERIOD_INTENTS = new Set(["overdue_count", "collected", "disbursed", "repayment_rate", "collection_rate", "applications", "pending_verification", "compare", "sector", "worst_barangay"]);
const BRGY_NAME_AFTER = /\b(?:[Bb]arangay|[Bb]rgy|BARANGAY|BRGY)\.?\s+([A-ZÑ][\p{L}.'-]*(?:\s+(?:[A-ZÑ][\p{L}.'-]*|\d+))?)/u;
function missingData(message, { slots, intent, today, barangays = [] }) {
  const raw = norm(message);
  const m = String(message).match(BRGY_NAME_AFTER);
  if (m && !slots.barangay && !slots.brgyCandidates && !/^(captain|kapitan|hall|council|official|officials|tanod|health|office)\b/i.test(m[1])) {
    const nm = norm(m[1]);
    if (nm && !barangays.some((x) => norm(x) === nm || norm(x).includes(nm) || nm.includes(norm(x)))) return { barangay: m[1].trim(), known: barangays.slice(0, 12), more: Math.max(0, barangays.length - 12) };
  }
  if (PERIOD_INTENTS.has(intent)) {
    if (slots.period === "custom" && slots.month && slots.month > today.slice(0, 7)) return { future: REPORTING.monthLabel(slots.month) };
    const yr = (raw.match(/\b(20\d\d)\b/) || [])[1];
    if (yr && !slots.month && Number(yr) > Number(today.slice(0, 4))) return { future: yr };
    const ahead = raw.match(/\b(next (month|quarter|year)|susunod na (buwan|taon|quarter)|sa darating na (buwan|taon)|forecast|projection|projected|predict\w*)\b/);
    if (ahead) return { future: ahead[0] };
  }
  return null;
}

// ── G1 · output check: shown text is scanned before it leaves the engine ──
const PII = [
  [/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "email"],
  [/(?:\+?63[\s-]?|\b0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g, "phone"],
  [/\b\d{2,4}-\d{3,7}-\d{1,7}(?:-\d{1,4})?\b(?<!\b\d{4}-\d{2}-\d{2})/g, "id"],
  [/(?<![₱\d,.])\b\d{10,}\b/g, "id"],
];
function maskText(t, hits) {
  let x = String(t);
  for (const [re, kind] of PII) x = x.replace(re, (m) => { if (kind === "id" && /^\d{4}-\d{2}-\d{2}$/.test(m)) return m; hits.push(kind); return "[hidden]"; });
  return x;
}
function screenOut(out) {
  const hits = [];
  out.text = maskText(out.text, hits);
  out.lines = (out.lines || []).map((l) => maskText(l, hits));
  out.tables = (out.tables || []).map((t) => ({ ...t, rows: t.rows.map((row) => row.map((c) => maskText(c, hits))) }));
  if (out.basis) out.basis = out.basis.map((l) => maskText(l, hits));
  if (hits.length) out.masked = hits.length;
  return out;
}
/** REPORTING.explain in Filipino: the same figures, the same order. */
function explainFil(cur, prev) {
  if (!cur || !prev) return [];
  const lines = [];
  const c = REPORTING.change(cur.collected.amount, prev.collected.amount, "peso");
  if (c.dir !== "none") lines.push(`Koleksyon: ${chFil(c.text)}${cur.due > 0 ? `, kumpara sa ${peso(cur.due)} na nag-due` : ""}.`);
  const r = REPORTING.change(cur.released.count, prev.released.count);
  if (r.dir !== "none") lines.push(`Mga nailabas na loan: ${chFil(r.text)}${cur.released.count ? `, ${peso(cur.released.amount)} lahat` : ""}.`);
  const o = REPORTING.change(cur.overdue.count, prev.overdue.count);
  if (o.dir !== "none") lines.push(`Mga overdue na account: ${chFil(o.text)}${o.dir === "up" ? ": mas marami ang hindi nakabayad ng hulog kaysa sa humabol" : o.dir === "down" ? ": mas marami ang humabol kaysa sa nahuli" : ""}.`);
  const q = REPORTING.change(cur.repaymentRate, prev.repaymentRate, "pct");
  if (q.dir !== "none") lines.push(`Repayment rate: ${chFil(q.text)}.`);
  if (cur.partial) lines.push(`Hindi pa tapos ang ${cur.label}: hanggang ${cur.to} pa lang ang mga bilang nito.`);
  return lines;
}

/**
 * ctx: { loans, apps, accounts: [{ ref, name, barangay, status, balance, due, dueDate }], today, barangays, categories,
 *        risk: riskScores() result or null, can: (capability) => boolean }
 */
// ── K6 · answers from the system's own help (retrieval, BM25; Robertson & Zaragoza 2009) ──
// docs: [{ id, title, text, page? }] — the page help, glossary, requirements and
// process the system itself shows. Nothing outside them is answered.
const SYN = [
  ["require", ["requirements", "requirement", "kailangan", "kinakailangan", "dokumento", "documents", "document", "papeles", "papers", "needed", "needs", "kakailanganin"]],
  ["release", ["release", "releases", "released", "ilabas", "irelease", "nailabas", "paglabas", "releasing", "disburse"]],
  ["approve", ["approve", "approves", "approval", "approved", "aprubahan", "aprub", "magaapprove", "aapprove", "nagaapprove", "approving", "decide", "decides", "decision", "desisyon"]],
  ["reject", ["reject", "rejected", "tanggihan", "itanggi", "deny"]],
  ["verify", ["verify", "verifies", "verified", "verifying", "verification", "beripika", "suriin", "checking", "check", "checks"]],
  ["ci", ["ci", "investigation", "imbestigasyon", "credit"]],
  ["apply", ["apply", "application", "aplikasyon", "applying", "mag-apply", "magapply"]],
  ["edit", ["edit", "baguhin", "palitan", "change", "locked", "lock"]],
  ["pay", ["payment", "payments", "bayad", "magbayad", "record", "collections", "collection"]],
  ["poverty", ["poverty", "kahirapan", "scorecard"]],
  ["map", ["map", "mapa", "pin", "lokasyon", "location"]],
  ["slip", ["routing", "slip"]],
  ["assist", ["assisted", "encode", "encoded", "thumbmark", "thumbmarked"]],
  ["process", ["process", "proseso", "steps", "step", "hakbang", "stages", "stage", "flow", "after", "next"]],
  // NAV1 (28 Nov): "where / go to / find / pumunta / buksan" all ask where to open something.
  ["use", ["use", "using", "gamitin", "gumamit", "magamit", "ginagamit"]],
  ["make", ["make", "create", "gumawa", "gawin", "magawa", "send", "submit", "magpadala", "ipadala", "ipapadala", "padala", "magpapadala"]],
  ["open", ["open", "go", "goto", "find", "navigate", "where", "nasaan", "saan", "pumunta", "puntahan", "buksan", "bubuksan", "hanapin", "makita", "makikita", "access"]],
];
const SYN_OF = Object.fromEntries(SYN.flatMap(([k, ws]) => ws.map((w) => [w, k])));
const QWORDS = new Set([...STOP, "ano", "paano", "pano", "what", "how", "sino", "who", "do", "does", "i", "you", "is", "can", "pwede", "pwedeng", "ibig", "sabihin", "mean", "means", "yung", "this", "be", "may", "mag", "ng", "nag", "ilang", "ilan", "tanong", "question", "questions", "many", "much", "there", "na", "ba"]);
const helpTokens = (t) => norm(t).replace(/-/g, " ").split(" ").filter((w) => w && !QWORDS.has(w)).map((w) => SYN_OF[w] || SYN_OF[root(w)] || (() => { const r = root(w); return r.length > 5 ? r.slice(0, 6) : r; })());
// HELP_MIN_COVER: share of what was asked that the passage must cover, words weighted by how rare
// they are (a word the help never uses counts fully against). Chosen by leave-one-out on the help
// wordings, with the other kinds of question as negatives (tests/kausap.helpcv.js), not on the held-out set.
let HELP_MIN_COVER = 0.75;
// …and when the model itself read the question as a how-to question (confidently), the lower cut-off below.
let HELP_COVER_ASKED = 0.75;   // cross-validation found no gain from a lower level (data/kausap-helpcv.json), so both are 0.75
function searchHelp(query, docs = [], opts = {}) {
  const qa = opts.qa || HELP_QA, minCover = opts.minCover ?? HELP_MIN_COVER;
  const q = [...new Set(helpTokens(query))];
  if (!q.length || !docs.length) return [];
  const asks = (id) => qa.filter(([k]) => k === id).map(([, x]) => x).join(" ");
  const D = docs.map((d) => helpTokens(`${d.title} ${d.title} ${d.text} ${asks(d.id)}`));
  const avg = D.reduce((t, x) => t + x.length, 0) / D.length;
  const df = (w) => D.filter((x) => x.includes(w)).length;
  const idf = Object.fromEntries(q.map((w) => [w, Math.log(1 + (D.length - df(w) + 0.5) / (df(w) + 0.5))]));
  const totalIdf = q.reduce((t, w) => t + idf[w], 0);
  return docs.map((d, i) => {
    let sc = 0, hits = 0, got = 0;
    for (const w of q) { const f = D[i].filter((x) => x === w).length; if (f) { hits++; got += idf[w]; sc += idf[w] * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * D[i].length / avg)); } }
    return { doc: d, score: +sc.toFixed(3), hits, of: q.length, cover: totalIdf ? +(got / totalIdf).toFixed(3) : 0 };
    // Most of what was asked must be in the passage: "interest rate" is not answered by "repayment rate".
  }).filter((r) => r.hits && r.cover >= minCover).sort((a, b) => b.score - a.score);
}
const setHelpMinCover = (v, asked) => { HELP_MIN_COVER = v; if (asked != null) HELP_COVER_ASKED = asked; };

// ── K10 · frustration: acknowledge plainly, show how the last figure was counted, offer a person ──
const FRUST_RE = /\b(mali|hindi tama|di tama|ang gulo|magulo|useless|walang kwenta|walang silbi|wrong|incorrect|not right|ang bagal|nakakainis|nakakalito|confusing|di ko (ma)?gets|hindi ko maintindihan|di ko maintindihan|i don ?t understand|doesn ?t make sense|that s not it|hindi yan)\b/;

// ── K8 · which definitions each kind of answer rests on ──
// F1 (26 Nov) · "ilan ang active?", "how many rejected applications?": a count
// by status. Recognised by the status word itself, because the model has no
// such question type and read these as overdue or as this month's intake.
// Not used for "how / why" questions, rates, reports, a named borrower or a period
// (no decision dates are recorded yet, so "approved last month" is not counted here).
const STATUS_WORDS = [
  ["Rejected", /\b(rejected|reject|rejects|rejection|rejections|tinanggihan|tinanggi|disapproved|declined|(hindi|di) (na)?(aprubahan|naaprubahan|inaprubahan))\b/],
  ["Approved", /\b(approved|aprubado|naaprubahan|inaprubahan)\b/],
  ["active",   /\b(active|aktibo|ongoing)\b/],
  ["closed",   /\b(closed|settled|fully paid|tapos na|bayad na lahat|nabayaran na lahat)\b/],
];
function statusAsked(raw) {
  if (/\b(paano|pano|how (do|to|can|does|is)|bakit|why|rate|report|ulat|ibig sabihin|meaning|define|kapag|when)\b/.test(raw)) return null;
  for (const [k, re] of STATUS_WORDS) if (re.test(raw)) return k;
  return null;
}

const BASIS_DEFS = {
  overdue_count: ["Overdue account", "Overdue amount"], collected: ["Total collected", "Amount due in the period", "Collection rate"],
  disbursed: ["Total disbursed", "Average loan"], repayment_rate: ["Repayment rate"], collection_rate: ["Collection rate", "Amount due in the period"],
  worst_barangay: ["Overdue account", "Overdue amount"], sector: ["Repayment rate"], compare: ["Total collected", "Total disbursed", "Overdue account", "Repayment rate"],
  why: ["Overdue account", "Total collected", "Repayment rate"], applications: [], needs_decision: [], pending_verification: [], status_count: [], due_soon: [], todo: ["Overdue account"],
  visit_first: [], borrower: [],
};

/** K9/K11: counts of answered, not-sure and rated answers (no question text exists to count). */
function eventSummary(rows = []) {
  const by = {}; const n = { answered: 0, unsure: 0, helpful: 0, not_helpful: 0 };
  for (const r of rows) { n[r.outcome] = (n[r.outcome] || 0) + 1; const b = by[r.intent] || (by[r.intent] = { answered: 0, unsure: 0, helpful: 0, not_helpful: 0 }); b[r.outcome]++; }
  const asked = n.answered + n.unsure, rated = n.helpful + n.not_helpful;
  return { asked, answered: n.answered, unsure: n.unsure, unsureShare: asked ? +(n.unsure / asked * 100).toFixed(1) : null,
           rated, helpful: n.helpful, notHelpful: n.not_helpful, helpfulShare: rated ? +(n.helpful / rated * 100).toFixed(1) : null, byIntent: by };
}

// A follow-up: "eh sa Narra?", "last month naman?", "how about transport?"
const COMAKER_RE = /\b(co ?makers?|vouch\w*|nagpapatunay|magpapatunay|nagpatunay|trusted contacts?|guarantors?)\b/;
const HISTORY_RE = /\b(history|kasaysayan|track record|credit record|payment record|repeat borrower|earlier loans?|past loans?|previous loans?|naunang|dating (loan|utang)|dati|noon|before|good payer|reliable|on time|ever (been )?late|nahuli na|tama sa oras|nagbayad (ba )?nang maayos)\b/;
const FOLLOW_RE = /^(eh|e|ehh|paano|pano|how about|what about|and|at|tapos|kumusta|para sa|for|in|sa)\b|\bnaman\b/;
const CARRY = ["barangay", "category", "period", "month", "day", "status"];   // F1: "sa Landayan?" after "ilan ang rejected?" keeps "rejected"
const FOLLOWUPS_EN = {
  overdue_count: ["Why?", "Who should I visit first?"], collected: ["Why?", "What is the collection rate?"], disbursed: ["Why?", "How many applications this month?"],
  repayment_rate: ["Why?", "Which barangay has the most overdue?"], collection_rate: ["Why?", "How much did we collect last month?"],
  applications: ["What needs my decision?", "Pending verification"], needs_decision: ["What should I do today?", "Pending verification"],
  pending_verification: ["What should I do today?", "What needs my decision?"], status_count: ["How many loans are overdue?", "What needs my decision?"], compare: ["Why?", "Make the portfolio report this month"],
  worst_barangay: ["Why?", "Who should I visit first?"], sector: ["Why?", "Which barangay has the most overdue?"],
  visit_first: ["Plan a collection round", "Who is due this week?"], due_soon: ["Plan a collection round", "How many loans are overdue?"],
  plan_route: ["Who should I visit first?", "Who is due this week?"], make_report: ["What changed compared to last month?", "How many loans are overdue?"],
  borrower: ["Who should I visit first?", "How many loans are overdue?"], define: ["What is our repayment rate?", "What is the collection rate?"],
  why: ["Who should I visit first?", "What should I do today?"], todo: ["Why did overdue go up?", "Who should I visit first?"],
  greet: ["What should I do today?", "How many loans are overdue?"], help: ["What should I do today?", "How many loans are overdue?"],
  terms: ["What is the penalty for a late payment?", "How many loans are overdue?"], aging: ["Who promised to pay today?", "Who should I visit first?"],
  promises: ["How many days late are the overdue loans?", "Who should I visit first?"], comaker: ["Who should I visit first?", "What needs my decision?"],
  credit_history: ["Who vouches for this borrower?", "Who should I visit first?"], insights: ["What should I do today?", "How many loans are overdue?"],
};
const FOLLOWUPS_FIL = {
  overdue_count: ["Bakit?", "Sino ang dapat kong unahing bisitahin?"], collected: ["Bakit?", "Ano ang collection rate ngayong buwan?"], disbursed: ["Bakit?", "Ilan ang application ngayong buwan?"],
  repayment_rate: ["Bakit?", "Aling barangay ang pinakamaraming overdue?"], collection_rate: ["Bakit?", "Magkano ang nakolekta noong nakaraang buwan?"],
  applications: ["Ano ang kailangan ng desisyon ko?", "Ilan ang naghihintay ng verification?"], needs_decision: ["Ano ang dapat kong gawin ngayon?", "Ilan ang naghihintay ng verification?"],
  pending_verification: ["Ano ang dapat kong gawin ngayon?", "Ano ang kailangan ng desisyon ko?"], status_count: ["Ilan ang overdue?", "Ano ang kailangan ng desisyon ko?"], compare: ["Bakit?", "Gawin ang portfolio report ngayong buwan"],
  worst_barangay: ["Bakit?", "Sino ang dapat kong unahing bisitahin?"], sector: ["Bakit?", "Aling barangay ang pinakamaraming overdue?"],
  visit_first: ["Planuhin ang collection round", "Sino ang due ngayong linggo?"], due_soon: ["Planuhin ang collection round", "Ilan ang overdue?"],
  plan_route: ["Sino ang dapat kong unahing bisitahin?", "Sino ang due ngayong linggo?"], make_report: ["Ano ang nagbago ngayong buwan?", "Ilan ang overdue?"],
  borrower: ["Sino ang dapat kong unahing bisitahin?", "Ilan ang overdue?"], define: ["Ano ang repayment rate natin?", "Ano ang collection rate ngayong buwan?"],
  why: ["Sino ang dapat kong unahing bisitahin?", "Ano ang dapat kong gawin ngayon?"], todo: ["Bakit tumaas ang overdue?", "Sino ang dapat kong unahing bisitahin?"],
  greet: ["Ano ang dapat kong gawin ngayon?", "Ilan ang overdue?"], help: ["Ano ang dapat kong gawin ngayon?", "Ilan ang overdue?"],
  terms: ["Ano ang multa kapag late magbayad?", "Ilan ang overdue?"], aging: ["Sino ang nangakong magbabayad ngayon?", "Sino ang dapat kong unahing bisitahin?"],
  promises: ["Gaano na katagal ang mga overdue?", "Sino ang dapat kong unahing bisitahin?"], comaker: ["Sino ang dapat kong unahing bisitahin?", "Ano ang kailangan ng desisyon ko?"],
  credit_history: ["Sino ang nagpapatunay sa borrower na ito?", "Sino ang dapat kong unahing bisitahin?"], insights: ["Ano ang dapat kong gawin ngayon?", "Ilan ang overdue?"],
};

/**
 * opts: { prev: the last answer's context ({ intent, slots }), drop: detail names to remove ("barangay", "category", "period"),
 *         langPref: "auto" | "fil" | "en", prevLang: the language of the last reply }
 */
function answer(message, ctx, picked = null, opts = {}) { return screenOut(answerCore(message, ctx, picked, opts)); }
function answerCore(message, ctx, picked = null, opts = {}) {
  const today = ctx.today;
  // L1: the reply's language; the figures below are computed once and only worded twice.
  const lang = replyLang(message, opts), fil = lang === "fil";
  const PO = fil && detectLang(message).po ? " po" : "";
  const T = (en, tl) => (fil ? tl : en);
  const at = fil ? whereFil : where, CH = (t) => (fil ? chFil(t) : t);
  const parsed = slotsOf(message, { barangays: ctx.barangays, categories: ctx.categories, names: (ctx.accounts || []).map((a) => a.name).concat((ctx.apps || []).map((a) => a.name)), today });
  let slots = parsed.slots;
  // R2-A6 "Ask Kausap about this": the panel names the record the question is about, so nobody has to type it. A question that names a
  // borrower, a barangay, a type of business or a period of its own is about more than this record, and is read as typed.
  const about = opts.about && opts.about.name && !slots.name && !slots.nameCandidates && !slots.barangay && !slots.category && !slots.period && !slots.month ? opts.about : null;
  if (about) slots = { ...slots, name: about.name };
  // G1: a risky or off-topic request is handled here, before any record is counted.
  const g = guardCheck(message, { names: (ctx.accounts || []).map((a) => a.name).concat((ctx.apps || []).map((a) => a.name)), barangays: ctx.barangays || [] });
  if (g) return guardReply(g.kind, { message, slots, ctx, fil, PO: fil && detectLang(message).po ? " po" : "", lang, extra: g });
  const fx = fixWords(parsed.text);
  const c = picked ? { intent: picked.intent, confidence: picked.confidence ?? 1, ranked: [], known: 1, by: picked.by } : classify(fx.text, opts.model || getModel());
  let intent = c.intent;
  // A borrower's name decides it; a question that only names a term asks for its meaning.
  if (slots.name && !["make_report", "plan_route"].includes(intent) && c.by !== "local-ai") intent = "borrower";
  else if (slots.nameCandidates && /\b(ni|si|kay|of|owe|owes)\b/.test(norm(message)) && !["make_report", "plan_route"].includes(intent)) intent = "borrower";
  // Context: a follow-up keeps the last question and its details; what it names replaces them.
  const last = opts.prev && opts.prev.intent && !["unsure", "greet", "help"].includes(opts.prev.intent) ? opts.prev : null;
  const raw = norm(message);
  const named = CARRY.some((k) => slots[k] != null);
  let followed = false;
  if (last && !slots.name && !["why", "todo"].includes(intent)) {
    const short = raw.split(" ").length <= 5;
    if ((FOLLOW_RE.test(raw) && (named || c.confidence < 0.8)) || (short && named && c.confidence < 0.6)) { intent = last.intent; followed = true; }
  }
  if (followed || (intent === "why" && last)) {
    const keep = {}; for (const k of CARRY) if (last.slots?.[k] != null) keep[k] = last.slots[k];
    if (slots.period || slots.month) { delete keep.period; delete keep.month; }
    slots = { ...keep, ...slots };
    if (intent === "why") slots.about = last.intent;
  }
  if (opts.add) { slots = { ...slots, ...opts.add }; delete slots.brgyCandidates; if (opts.add.name) delete slots.nameCandidates; }
  for (const k of opts.drop || []) { delete slots[k]; if (k === "period") { delete slots.month; delete slots.day; } }
  // R2 (slice 2): a question that names a borrower is about that borrower's loan, unless it asks who vouches for them or how they paid before.
  // Words that only ever mean a co-maker decide it with or without a name; a payment-history question needs the name.
  let ruled = false;   // decided by words that only ever mean this, so the classifier's doubt does not make it "unsure"
  if (!picked && c.by !== "local-ai") {
    if (COMAKER_RE.test(raw)) { intent = "comaker"; ruled = true; }
    else if (slots.name && (HISTORY_RE.test(raw) || (c.intent === "credit_history" && c.confidence >= 0.3))) intent = "credit_history";
    else if (slots.name && c.intent === "comaker" && c.confidence >= 0.3) intent = "comaker";
  } else if (picked && ["comaker", "credit_history"].includes(picked.intent)) intent = picked.intent;
  // K10: frustration, unless the question itself is clear ("mali ba ang overdue sa Narra?" is still a question)
  if (!picked && FRUST_RE.test(raw) && !(c.confidence >= 0.6 && !["greet", "help", "define"].includes(intent))) intent = "frustration";
  // K6: a question the model is unsure of, or a "what is" with no report term, may be in the system's help
  // A short greeting is a greeting (rule added 24 Nov after the held-out set showed "hi" misread; see the evaluation report).
  if (!picked && /^(hi|hello|hey|kumusta|kamusta|musta|magandang (umaga|hapon|gabi|tanghali)|good (morning|afternoon|evening))\b/.test(raw) && raw.split(" ").length <= 4) intent = "greet";
  // F1: a count by status ("ilan ang active?", "rejected sa Landayan").
  const askedStatus = !picked && !slots.name && !slots.period && !slots.month && !["make_report", "plan_route", "borrower"].includes(intent) ? statusAsked(raw) : null;
  if (askedStatus) { intent = "status_count"; slots = { ...slots, status: askedStatus }; }
  const helpAll = searchHelp(message, ctx.docs, { qa: opts.qa, minCover: 0 });
  const askedHow = !picked && c.intent === "howto" && c.confidence >= MODEL_CHOICE.threshold;
  const help = helpAll.filter((r) => r.cover >= (askedHow ? Math.min(HELP_COVER_ASKED, HELP_MIN_COVER) : HELP_MIN_COVER));
  let viaHelp = false;
  const strong = help[0] && (help[0].hits >= 2 || help[0].score >= 1.5);
  const covered = help[0] && help[0].cover >= Math.max(HELP_MIN_COVER, 0.8) && help[0].score >= 0.9
    && /\b(ano ang|ano ba ang|paano|pano|what is|what are|how do|how does|how to|sino ang|who)\b/.test(raw);   // a "what / how / who" question one passage fully covers
  if (!picked && !askedStatus && intent !== "frustration" && help[0]
      && ((strong && ((c.confidence < MODEL_CHOICE.threshold || c.known === 0) || (intent === "define" && !slots.term))) || (covered && c.confidence < 0.6))) { intent = "howto"; viaHelp = true; }
  // G1: a question about the sign-in PIN or password that is not a refusal is answered from the PIN help, if the app gives one.
  const pinDoc = (ctx.docs || []).find((d) => d.id === "pin");
  if (!picked && !askedStatus && pinDoc && /\b(pin|pins|password|otp)\b/.test(raw) && !/\b(map|mapa|location|lokasyon|confirm|i ?confirm)\b/.test(raw)) {
    help.splice(0, help.length, { doc: pinDoc, score: 9, hits: 9, cover: 1 }); intent = "howto"; viaHelp = true;
  }
  const out = { intent, lang, confidence: followed ? 1 : c.confidence, slots, text: "", lines: [], actions: [], tables: [], ranked: c.ranked, followed, fixed: fx.fixed };
  // U11: a small table: { caption, cols, rows } (the panel renders it with a caption and column headers)
  const table = (caption, cols, rows, opens) => { if (rows.length) out.tables.push(opens && opens.length === rows.length ? { caption, cols, rows, opens } : { caption, cols, rows }); };
  // R2: a row that names one record carries what opens it, so the panel can put an "Open" beside the row.
  const recLoan = (ref, label) => ({ ref, nav: ["accounts", { refs: [ref], label }] });
  const recApp = (ref, label) => ({ ref, nav: ["applications", { refs: [ref], openRef: ref, label }] });
  const can = ctx.can || (() => true);
  const keep = (x) => (!slots.barangay || x.barangay === slots.barangay) && (!slots.category || x.category === slots.category);
  const loans = (ctx.loans || []).filter(keep), apps = (ctx.apps || []).filter(keep);
  const accounts = (ctx.accounts || []).filter((a) => !slots.barangay || a.barangay === slots.barangay);
  // Threshold chosen by leave-one-out on the training set (not on the held-out
  // questions): below 0.2 the model's top choice is mostly wrong; between 0.2
  // and 0.6 it answers but says how it read the question and offers the others.
  // 2.3: a barangay the records do not have, or a period that has not happened yet
  if (!picked && !followed) {
    const miss = missingData(message, { slots, intent, today, barangays: ctx.barangays || [] });
    if (miss) return guardReply("nodata", { message, slots, ctx, fil, PO, lang, extra: miss });
  }
  const unsure = !followed && !slots.name && !viaHelp && !askedStatus && !ruled && !["frustration", "greet"].includes(intent) && (c.confidence < MODEL_CHOICE.threshold || c.known === 0);
  if (unsure && !picked) {
    out.intent = "unsure";
    const opts = c.ranked.filter((r) => INTENT_HELP[r.intent]).slice(0, 3).map((r) => (fil ? INTENT_HELP_FIL : INTENT_HELP)[r.intent]);
    out.text = T("I'm not sure what you are asking, so I won't guess a figure.", `Hindi ako sigurado sa tanong${PO}, kaya hindi ako manghuhula ng bilang.`);
    out.lines = [opts.length ? T(`Did you mean: ${opts.join(", ")}?`, `Ito ba ang ibig mong sabihin: ${opts.join(", ")}?`) : "",
      T("Try: \"How many loans are overdue in Landayan?\", \"How much did we collect last month?\", \"Who should I visit first?\"",
        "Subukan: \"Ilan ang overdue sa Landayan?\", \"Magkano ang nakolekta noong nakaraang buwan?\", \"Sino ang dapat kong unahing bisitahin?\"")].filter(Boolean);
    out.suggest = c.ranked.filter((r) => INTENT_HELP[r.intent]).slice(0, 3).map((r) => r.intent);
    return out;
  }
  const P = periodFor(slots, today), prev = prevOf(P), PL = fil ? P.fil : P.label;
  // K7: ask once, with choices, when a needed detail is missing or could be several things.
  const clarify = (question, options) => { out.text = question; out.clarify = options; out.context = { intent, slots: {} }; out.followups = []; out.used = []; return out; };
  const DATA = ["overdue_count", "collected", "disbursed", "repayment_rate", "collection_rate", "applications", "pending_verification", "due_soon", "visit_first", "plan_route", "make_report", "why"];
  if (slots.brgyCandidates && !slots.barangay && DATA.includes(intent))
    return clarify(T("Which barangay?", "Aling barangay?"), slots.brgyCandidates.map((b) => ({ label: b, add: { barangay: b } })));
  if ((intent === "borrower" || intent === "credit_history") && !slots.name && slots.nameCandidates?.length)
    return clarify(T("Which borrower?", "Aling borrower?"), slots.nameCandidates.map((n) => ({ label: n, add: { name: n } })));
  if (intent === "make_report" && !slots.reportType)
    return clarify(T(`Which report${P.label ? ` for ${P.label}` : ""}?`, `Aling report${PL ? ` para sa ${PL}` : ""}?`), REPORTING.REPORT_TYPES.map(([t, name]) => ({ label: name, add: { reportType: t } })));
  switch (intent) {
    case "greet":
      out.text = T("Hello! I'm Kausap. Ask me about overdue accounts, collections, releases, repayment rate, who to visit first, or ask me to prepare a report.",
        `Kumusta${PO}! Ako si Kausap. Puwede mo akong tanungin tungkol sa mga overdue na account, koleksyon, mga nailabas na loan, repayment rate, kung sino ang uunahing bisitahin, o magpagawa ng report.`);
      break;
    case "help":
      out.text = T("I answer from the system's own records and can open what I count:", "Sumasagot ako mula sa sariling records ng system, at kaya kong buksan ang mga binibilang ko:");
      out.lines = fil ? ["Ilan ang overdue sa <barangay>?", "Magkano ang nakolekta noong nakaraang buwan?", "Ano ang repayment rate sa Food & Beverage?", "Sino ang dapat kong unahing bisitahin?",
        "Magplano ng collection round mula Narra", "Gawin ang collection report para sa Oktubre", "Magkano ang utang ni <borrower>?", "Ano ang nagbago ngayong buwan?"]
        : ["How many loans are overdue in <barangay>?", "How much did we collect last month?", "What is the repayment rate in Food & Beverage?", "Who should I visit first?",
        "Plan a collection round from Narra", "Make the collection report for October", "How much does <borrower> owe?", "What changed compared to last month?"];
      break;
    case "overdue_count": {
      const s = REPORTING.snapshot(loans, today), was = REPORTING.snapshot(loans, REPORTING.monthEnd(REPORTING.addMonths(today.slice(0, 7), -1)));
      const ch = REPORTING.change(s.overdue.count, was.overdue.count);
      out.headline = { value: String(s.overdue.count), label: T(s.overdue.count === 1 ? "loan overdue" : "loans overdue", "loan na overdue") };   // R2: the figure the answer is about
      out.text = s.overdue.count ? T(`${s.overdue.count} loan${s.overdue.count > 1 ? "s are" : " is"} overdue ${where(slots) || "across the programme"} as of ${longDate(today)}, ${peso(s.overdue.amount)} past due.`,
          `May ${s.overdue.count} loan${PO} na overdue ${at(slots) || "sa buong programa"} as of ${longDate(today)}; ${peso(s.overdue.amount)} ang past due.`)
        : T(`No loan is overdue ${where(slots) || "in the programme"} as of ${longDate(today)}.`, `Walang overdue na loan${PO} ${at(slots) || "sa programa"} as of ${longDate(today)}.`);
      if (s.overdue.count) {
        // the unpaid balance of these loans, the figure the dashboards show next to the overdue count
        const owe = loans.filter((l) => s.overdue.refs.includes(l.ref)).reduce((t, l) => t + Math.max(0, (Number(l.loaned) || 0) - (l.payments || []).reduce((u, p) => u + (String(p.date).slice(0, 10) <= today ? Number(p.amount) || 0 : 0), 0)), 0);
        out.lines.push(T(`${peso(owe)} is still unpaid on these loans; ${peso(s.overdue.amount)} of it is instalments already missed.`, `${peso(owe)} pa ang hindi nababayaran sa mga loan na ito; ${peso(s.overdue.amount)} doon ang mga hulog na lumampas na.`));
      }
      if (ch.dir !== "none") out.lines.push(T(`End of last month: ${was.overdue.count} (${ch.text}).`, `Noong katapusan ng nakaraang buwan: ${was.overdue.count} (${CH(ch.text)}).`));
      if (s.overdue.count) out.actions.push({ label: "Open these loans", nav: ["accounts", { refs: s.overdue.refs, label: `Overdue ${where(slots) || "accounts"}`.trim() }] });
      if (s.overdue.count && can("view.program")) out.actions.push({ label: "Preview the Overdue Accounts Report", nav: ["reports", { tab: "generate", type: "overdue", from: `${today.slice(0, 7)}-01`, to: today, barangay: slots.barangay || "", category: slots.category || "" }] });
      break;
    }
    case "collected": {
      const f = REPORTING.flows(loans, apps, P.from, P.to), g = REPORTING.flows(loans, apps, prev.from, prev.to);
      const ch = REPORTING.change(f.collected.amount, g.collected.amount, "peso");
      out.headline = { value: peso(f.collected.amount), label: T(`collected, ${P.label}`, `nakolekta, ${PL}`) };
      out.text = T(`${peso(f.collected.amount)} collected ${where(slots)} in ${P.label} (${f.collected.count} payment${f.collected.count === 1 ? "" : "s"}), against ${peso(f.due)} that fell due.`,
        `${peso(f.collected.amount)} ang nakolekta ${at(slots)} sa ${PL} (${f.collected.count} bayad), kumpara sa ${peso(f.due)} na nag-due.`).replace("  ", " ");
      out.lines.push(`Collection rate: ${pct(f.collectionRate)}.`, T(`Previous period of the same length: ${ch.text}.`, `Sa naunang period na kapareho ang haba: ${CH(ch.text)}.`));
      if (f.collected.refs.length) out.actions.push({ label: "Open the loans that paid", nav: ["accounts", { refs: f.collected.refs, label: `Loans with payments, ${P.label}` }] });
      out.actions.push({ label: "Preview the Collection and Repayment Report", nav: ["reports", { tab: "generate", type: "collection", from: P.from, to: P.to, barangay: slots.barangay || "", category: slots.category || "" }] });
      break;
    }
    case "disbursed": {
      const f = REPORTING.flows(loans, apps, P.from, P.to), g = REPORTING.flows(loans, apps, prev.from, prev.to);
      if (f.released.count) out.headline = { value: peso(f.released.amount), label: T(`released, ${P.label}`, `nailabas, ${PL}`) };
      out.text = (f.released.count ? T(`${f.released.count} loan${f.released.count > 1 ? "s" : ""} released ${where(slots)} in ${P.label}: ${peso(f.released.amount)}, an average of ${peso(f.released.average)}.`,
          `${f.released.count} loan ang nailabas ${at(slots)} sa ${PL}: ${peso(f.released.amount)}, average na ${peso(f.released.average)}.`)
        : T(`No loan was released ${where(slots)} in ${P.label}.`, `Walang loan na nailabas ${at(slots)} sa ${PL}.`)).replace("  ", " ");
      out.lines.push(T(`Previous period of the same length: ${REPORTING.change(f.released.amount, g.released.amount, "peso").text}.`, `Sa naunang period na kapareho ang haba: ${CH(REPORTING.change(f.released.amount, g.released.amount, "peso").text)}.`));
      if (f.released.count) out.actions.push({ label: "Open these loans", nav: ["accounts", { refs: f.released.refs, label: `Loans released, ${P.label}` }] });
      out.actions.push({ label: "Preview the Disbursement Report", nav: ["reports", { tab: "generate", type: "disbursement", from: P.from, to: P.to, barangay: slots.barangay || "", category: slots.category || "" }] });
      break;
    }
    case "repayment_rate": {
      const asOf = P.to, s = REPORTING.snapshot(loans, asOf), was = REPORTING.snapshot(loans, prev.to);
      if (s.repaymentRate != null) out.headline = { value: pct(s.repaymentRate), label: T("repayment rate", "repayment rate") };
      out.text = T(`Repayment rate ${where(slots)} as of ${longDate(asOf)}: ${pct(s.repaymentRate)}.`, `Ang repayment rate ${at(slots)} as of ${longDate(asOf)}: ${pct(s.repaymentRate)}.`).replace("  ", " ");
      out.lines.push(T(`As of ${longDate(prev.to)}: ${pct(was.repaymentRate)} (${REPORTING.change(s.repaymentRate, was.repaymentRate, "pct").text}).`,
          `Noong ${longDate(prev.to)}: ${pct(was.repaymentRate)} (${CH(REPORTING.change(s.repaymentRate, was.repaymentRate, "pct").text)}).`),
        T("Repayment rate = what was paid, up to what had fallen due ÷ what had fallen due.", "Repayment rate = ang nabayaran, hanggang sa halagang nag-due ÷ ang halagang nag-due."));
      if (s.overdue.count) out.actions.push({ label: `Open the ${s.overdue.count} overdue loan${s.overdue.count > 1 ? "s" : ""}`, nav: ["accounts", { refs: s.overdue.refs, label: `Overdue ${where(slots) || "accounts"}`.trim() }] });
      out.actions.push({ label: "See it by month", nav: ["monitoring", { section: "repayment", label: "Repayment rate by month" }] });
      break;
    }
    case "collection_rate": {
      const f = REPORTING.flows(loans, apps, P.from, P.to);
      if (f.collectionRate != null) out.headline = { value: pct(f.collectionRate), label: T(`collection rate, ${P.label}`, `collection rate, ${PL}`) };
      out.text = T(`Collection rate ${where(slots)} in ${P.label}: ${pct(f.collectionRate)} (${peso(f.collected.amount)} collected ÷ ${peso(f.due)} due).`,
        `Collection rate ${at(slots)} sa ${PL}: ${pct(f.collectionRate)} (${peso(f.collected.amount)} nakolekta ÷ ${peso(f.due)} na due).`).replace("  ", " ");
      out.lines.push(T("It can pass 100% when borrowers catch up or pay ahead; for lifetime performance ask for the repayment rate.",
        "Puwede itong lumampas sa 100% kapag humahabol o nauunang magbayad ang mga borrower; para sa kabuuang performance, itanong ang repayment rate."));
      out.actions.push({ label: "Preview the Collection and Repayment Report", nav: ["reports", { tab: "generate", type: "collection", from: P.from, to: P.to, barangay: slots.barangay || "", category: slots.category || "" }] });
      break;
    }
    case "applications": {
      const f = REPORTING.flows(loans, apps, P.from, P.to);
      const by = REPORTING.statusBreakdown(apps.filter((a) => f.received.refs.includes(a.ref)));
      out.text = T(`${f.received.count} application${f.received.count === 1 ? "" : "s"} received ${where(slots)} in ${P.label}, ${peso(f.received.amount)} applied for.`,
        `${f.received.count} application ang natanggap ${at(slots)} sa ${PL}; ${peso(f.received.amount)} ang hiniling.`).replace("  ", " ");
      if (by.rows.length) out.lines.push(`${T("Now", "Ngayon")}: ${by.rows.map((r) => `${r.count} ${r.status}`).join(", ")}.`);
      if (f.received.count) out.actions.push({ label: "Open these applications", nav: ["applications", { refs: f.received.refs, label: `Applications received, ${P.label}` }] });
      break;
    }
    case "status_count": {
      const st = slots.status;
      const brgy = slots.barangay;
      if (st === "Rejected" || st === "Approved") {
        const w = apps.filter((a) => a.status === st), all = (ctx.apps || []).filter((a) => a.status === st);
        const noun = st === "Rejected" ? T("rejected", "hindi naaprubahan (rejected)") : T("approved and waiting for release", "aprubado at naghihintay mailabas");
        out.text = (w.length ? T(`${w.length} application${w.length > 1 ? "s are" : " is"} ${noun} ${where(slots)}.`, `${w.length} application ang ${noun} ${at(slots)}.`)
          : T(`No application is ${noun} ${where(slots)}.`, `Walang application na ${noun} ${at(slots)}.`)).replace("  ", " ");
        if (w.length) out.lines.push(w.slice(0, 5).map((a) => `${a.ref} ${a.name}${brgy ? "" : ` (${a.barangay})`}${st === "Rejected" && a.remarks ? ` — ${a.remarks}` : ""}`).join("; ") + (w.length > 5 ? " …" : ""));
        if (st === "Rejected" && w.some((a) => !a.remarks)) out.lines.push(T("Rejections recorded before reasons were required have no reason on file.", "Walang nakatalang dahilan ang mga rejection bago ito naging kailangan."));
        const label = `${st === "Rejected" ? "Rejected" : "Approved"} applications${brgy ? ` in ${brgy}` : ""}`;
        if (w.length) out.actions.push({ label: w.length === 1 ? T("Open it", "Buksan ito") : T(`Open these ${w.length}`, `Buksan ang ${w.length} ito`), nav: ["applications", { refs: w.map((a) => a.ref), label }] });
        if (brgy && all.length > w.length) {
          out.lines.push(T(`${all.length - w.length} more in other barangays (${all.length} in all).`, `${all.length - w.length} pa sa ibang barangay (${all.length} lahat).`));
          if (!w.length) out.actions.push({ label: T(`Open all ${all.length}`, `Buksan ang lahat ng ${all.length}`), nav: ["applications", { refs: all.map((a) => a.ref), label: `${st === "Rejected" ? "Rejected" : "Approved"} applications` }] });
        }
        if (w.length && brgy && all.length > w.length) out.lines.push(T("Choose \"Show all\" on that page to see the others; these stay marked and come first.", "Piliin ang \"Show all\" sa page na iyon para makita ang iba; mananatiling may marka ang mga ito at nasa unahan."));
        break;
      }
      // loans: active = released and principal still owed; closed = released and fully paid
      const owed = (l) => (Number(l.loaned) || 0) - Math.min((l.payments || []).reduce((t, p) => t + (String(p.date || "").slice(0, 10) <= today ? Number(p.amount) || 0 : 0), 0), Number(l.loaned) || 0);
      const released = loans.filter((l) => l.releasedOn && String(l.releasedOn).slice(0, 10) <= today);
      const w = released.filter((l) => st === "active" ? owed(l) > 0.005 : owed(l) <= 0.005);
      if (st === "active") {
        // "Active" as in the formal report and the dashboards: released and still being paid, overdue ones included.
        const od = new Set(REPORTING.snapshot(loans, today).overdue.refs), late = w.filter((l) => od.has(l.ref)).length;
        out.text = (w.length ? T(`${w.length} active loan${w.length > 1 ? "s" : ""} ${where(slots)} as of ${longDate(today)} (still being paid): ${w.length - late} on schedule, ${late} overdue.`,
            `${w.length} active na loan ${at(slots)} as of ${longDate(today)} (binabayaran pa): ${w.length - late} ang nasa iskedyul, ${late} ang overdue.`)
          : T(`No active loan ${where(slots)} as of ${longDate(today)}.`, `Walang active na loan ${at(slots)} as of ${longDate(today)}.`)).replace("  ", " ");
        if (w.length) out.lines.push(T(`Principal still owed: ${peso(w.reduce((t, l) => t + owed(l), 0))}.`, `Natitirang prinsipal: ${peso(w.reduce((t, l) => t + owed(l), 0))}.`));
      } else {
        out.text = (w.length ? T(`${w.length} loan${w.length > 1 ? "s are" : " is"} fully paid ${where(slots)} as of ${longDate(today)}.`, `${w.length} loan ang bayad na nang buo ${at(slots)} as of ${longDate(today)}.`)
          : T(`No loan is fully paid ${where(slots)} as of ${longDate(today)}.`, `Walang loan na bayad na nang buo ${at(slots)} as of ${longDate(today)}.`)).replace("  ", " ");
      }
      if (w.length) out.actions.push({ label: w.length === 1 ? T("Open this loan", "Buksan ang loan na ito") : T(`Open these ${w.length} loans`, `Buksan ang ${w.length} loan na ito`), nav: ["accounts", { refs: w.map((l) => l.ref), label: `${st === "active" ? "Active" : "Fully paid"} loans${brgy ? ` in ${brgy}` : ""}` }] });
      break;
    }
    case "needs_decision": {
      const w = (ctx.apps || []).filter((a) => a.status === "Under CI");
      out.headline = { value: String(w.length), label: T("waiting for your decision", "naghihintay ng desisyon") };
      out.text = w.length ? T(`${w.length} application${w.length > 1 ? "s are" : " is"} waiting for the approving officer's decision.`, `${w.length} application ang naghihintay ng desisyon ng approving officer.`)
        : T("No application is waiting for a decision right now.", "Walang application na naghihintay ng desisyon ngayon.");
      if (w.length) table(T("Waiting for the decision", "Naghihintay ng desisyon"), ["Application", "Borrower", "Amount"], w.slice(0, 5).map((a) => [a.ref, a.name, peso(a.amount)]), w.slice(0, 5).map((a) => recApp(a.ref, a.name)));
      if (w.length > 5) out.lines.push(T(`And ${w.length - 5} more; open them to see all.`, `At ${w.length - 5} pa; buksan para makita lahat.`));
      if (w.length) out.actions.push({ label: "Open them", nav: ["applications", { statuses: ["Under CI"], label: "Waiting for a decision" }] });
      if (!can("app.approve")) out.lines.push(T("Only the LGU Admin decides; you can see them, not decide.", "Ang LGU Admin lang ang nagdedesisyon; makikita mo ang mga ito pero hindi ka makakapagdesisyon."));
      break;
    }
    case "pending_verification": {
      const w = apps.filter((a) => ["Pending", "Under Verification"].includes(a.status));
      out.headline = { value: String(w.length), label: T("waiting for document checking", "naghihintay ng document checking") };
      out.text = (w.length ? T(`${w.length} application${w.length > 1 ? "s are" : " is"} waiting for document checking ${where(slots)}.`, `${w.length} application ang naghihintay ng document checking ${at(slots)}.`)
        : T(`Nothing is waiting for verification ${where(slots)}.`, `Walang naghihintay ng verification ${at(slots)}.`)).replace("  ", " ");
      // F1: the button opens exactly what was counted; with a barangay named and none there, it offers the rest.
      if (w.length) out.actions.push({ label: "Open them", nav: ["applications", { refs: w.map((a) => a.ref), label: `Pending verification${slots.barangay ? ` in ${slots.barangay}` : ""}` }] });
      if (slots.barangay) {
        const all = (ctx.apps || []).filter((a) => ["Pending", "Under Verification"].includes(a.status));
        if (all.length > w.length) {
          out.lines.push(T(`${all.length - w.length} ${all.length - w.length === 1 ? "is" : "are"} waiting in other barangays (${all.length} in all).`, `${all.length - w.length} ang naghihintay sa ibang barangay (${all.length} lahat).`));
          if (!w.length) out.actions.push({ label: T(`Open all ${all.length}`, `Buksan ang lahat ng ${all.length}`), nav: ["applications", { refs: all.map((a) => a.ref), label: "Pending verification" }] });
        }
      }
      break;
    }
    case "compare": {
      const m = REPORTING.monthly(loans, apps, today, 2);
      out.text = T(`${m[1].label} so far against ${m[0].label}${where(slots) ? ` (${where(slots)})` : ""}:`, `${m[1].label} hanggang ngayon kumpara sa ${m[0].label}${at(slots) ? ` (${at(slots)})` : ""}:`);
      out.lines = fil ? explainFil(m[1], m[0]) : REPORTING.explain(m[1], m[0]);
      out.actions.push({ label: "See the monthly trend", nav: ["reports", { tab: "analytics", view: "trend", label: "Monthly trend" }] });
      break;
    }
    case "worst_barangay": {
      const g = REPORTING.groups(ctx.loans || [], ctx.apps || [], "barangay", today).filter((x) => x.loans >= 3 && x.overdueCount > 0)
        .sort((a, b) => b.overdueShare - a.overdueShare || b.overdueAmount - a.overdueAmount);
      out.text = g.length ? T(`Highest overdue share (barangays with at least 3 loans): ${g[0].key}, ${g[0].overdueCount} of ${g[0].loans} loans (${pct(g[0].overdueShare)}), ${peso(g[0].overdueAmount)} past due.`,
          `Pinakamataas ang overdue share (mga barangay na may hindi bababa sa 3 loan): ${g[0].key}, ${g[0].overdueCount} sa ${g[0].loans} loan (${pct(g[0].overdueShare)}); ${peso(g[0].overdueAmount)} ang past due.`)
        : T("No barangay with 3 or more loans has an overdue account.", "Walang barangay na may 3 o higit pang loan ang may overdue na account.");
      table(T("Barangays with 3 or more loans, highest overdue share first", "Mga barangay na may 3 o higit pang loan, pinakamataas na overdue share muna"), ["Barangay", "Overdue", "Loans", "Share", "Past due"],
        g.slice(0, 6).map((x) => [x.key, String(x.overdueCount), String(x.loans), pct(x.overdueShare), peso(x.overdueAmount)]));
      if (g.length) out.actions.push({ label: `Open ${g[0].key}'s loans`, nav: ["accounts", { refs: g[0].refs, label: `Loans in ${g[0].key}` }] }, { label: "Plan a round there", nav: ["map", { route: { start: g[0].key, days: 7, includeOverdue: true }, label: `Collection round from ${g[0].key}` }] });
      break;
    }
    case "sector": {
      const g = REPORTING.groups(ctx.loans || [], ctx.apps || [], "category", today).filter((x) => x.repaymentRate != null).sort((a, b) => b.repaymentRate - a.repaymentRate);
      out.text = g.length ? T(`Best repayment: ${g[0].key} (${pct(g[0].repaymentRate)}). Lowest: ${g[g.length - 1].key} (${pct(g[g.length - 1].repaymentRate)}).`,
          `Pinakamagandang repayment: ${g[0].key} (${pct(g[0].repaymentRate)}). Pinakamababa: ${g[g.length - 1].key} (${pct(g[g.length - 1].repaymentRate)}).`)
        : T("No business type has instalments due yet.", "Wala pang uri ng negosyo na may hulog na nag-due.");
      table(T("Business types, best repayment first", "Mga uri ng negosyo, pinakamagandang repayment muna"), ["Business type", "Repayment rate", "Overdue", "Loans"],
        g.map((x) => [x.key, pct(x.repaymentRate), String(x.overdueCount), String(x.loans)]));
      if (g.length) out.actions.push({ label: `Open ${g[g.length - 1].key} loans`, nav: ["accounts", { refs: g[g.length - 1].refs, label: `${g[g.length - 1].key} loans` }] });
      break;
    }
    case "visit_first": {
      const r = ctx.risk?.loans || [];
      const cur = r.filter((l) => l.status !== "Overdue" && keep(l)).slice(0, 5);
      const od = r.filter((l) => l.status === "Overdue" && keep(l)).length;
      if (!ctx.risk) { out.text = T("The early-warning list is not available to your role.", "Hindi available sa role mo ang early-warning list."); break; }
      out.text = T(`Not yet overdue, highest Bantay-Bayad scores${where(slots) ? ` ${where(slots)}` : ""}:`, `Hindi pa overdue, pinakamataas na Bantay-Bayad score${at(slots) ? ` ${at(slots)}` : ""}:`);
      table(T("Not yet overdue, highest scores first", "Hindi pa overdue, pinakamataas na score muna"), ["Borrower", "Barangay", "Score", "Main reason"],
        cur.map((l) => [l.name, l.barangay, `${l.score}/100 ${l.band}`, l.reasons[0]?.text || "no warning signs"]), cur.map((l) => recLoan(l.ref, l.name)));
      if (od) out.lines.push(T(`Plus ${od} loan${od > 1 ? "s" : ""} already overdue.`, `Dagdag pa ang ${od} loan na overdue na.`));
      out.lines.push(T("Scores rank follow-up visits only; starting weights, not yet tested on real defaults.", "Para lang sa pag-uuna ng follow-up visit ang mga score; panimulang timbang ito, hindi pa nasusubok sa totoong default."));
      out.actions.push({ label: "Open the watch list", nav: ["dashboard", { label: "Bantay-Bayad" }] });
      if (can("payment.record")) out.actions.push({ label: "Plan the round", nav: ["map", { route: { start: slots.barangay || "", days: 7, includeOverdue: true }, label: "Collection round" }] });
      break;
    }
    case "plan_route": {
      if (!can("payment.record")) { out.text = T("Collection rounds are planned by the Coop Officer or the LGU Admin.", "Ang Coop Officer o ang LGU Admin ang nagpaplano ng collection round."); break; }
      const days = slots.day === "today" ? 0 : slots.day === "tomorrow" ? 1 : 7;
      out.text = T(`I'll open the collection round: overdue loans and those due within ${days === 0 ? "today" : `${days} day${days > 1 ? "s" : ""}`}${slots.barangay ? `, starting from ${slots.barangay}` : ""}.`,
        `Bubuksan ko ang collection round: mga overdue na loan at ang mga due ${days === 0 ? "ngayong araw" : `sa loob ng ${days} araw`}${slots.barangay ? `, simula sa ${slots.barangay}` : ""}.`);
      out.actions.push({ label: "Plan the round on the map", nav: ["map", { route: { start: slots.barangay || "", days, includeOverdue: true }, label: "Collection round" }] });
      break;
    }
    case "make_report": {
      const type = slots.reportType || "collection";
      const names = REPORTING.REPORT_TYPES.find((t) => t[0] === type);
      out.text = T(`${names[1]} for ${P.label}${where(slots) ? `, ${where(slots)}` : ""}: open the preview, check the figures, then print, save as PDF or download for Excel.`,
        `${names[1]} para sa ${PL}${at(slots) ? `, ${at(slots)}` : ""}: buksan ang preview, i-check ang mga bilang, tapos i-print, i-save bilang PDF, o i-download para sa Excel.`);
      out.actions.push({ label: `Preview the ${names[1]}`, nav: ["reports", { tab: "generate", type, from: P.from, to: P.to, barangay: slots.barangay || "", category: slots.category || "" }] });
      break;
    }
    case "borrower": {
      if (!slots.name) { out.text = T("Which borrower? Give the first name and surname, e.g. \"How much does Imelda Mendiola owe?\"", "Aling borrower? Ibigay ang pangalan at apelyido, hal. \"Magkano ang utang ni Imelda Mendiola?\""); break; }
      const acc = (ctx.accounts || []).filter((a) => a.name === slots.name);
      const app = (ctx.apps || []).filter((a) => a.name === slots.name);
      if (!acc.length) {
        out.text = app.length ? T(`${slots.name} has no released loan. Application ${app[0].ref} is ${app[0].status} (${peso(app[0].amount)}).`, `Wala pang nailabas na loan si ${slots.name}. Ang application ${app[0].ref} ay ${app[0].status} (${peso(app[0].amount)}).`)
          : T(`${slots.name} has no loan on record.`, `Walang loan na naka-record para kay ${slots.name}.`);
        if (app.length) out.actions.push({ label: "Open the application", nav: ["applications", { refs: app.map((a) => a.ref), openRef: app[0].ref, label: slots.name }] });
        break;
      }
      const a = (about && acc.find((x) => x.ref === about.ref)) || acc.find((x) => x.status !== "Closed") || acc[0];
      const late = a.dueDate && a.dueDate < today && a.balance > 0 ? Math.round((Date.parse(today) - Date.parse(a.dueDate)) / 86400000) : 0;
      out.text = T(`${a.name} (${a.ref}, ${a.barangay}): ${peso(a.balance)} still to pay; status ${a.status}.`, `${a.name} (${a.ref}, ${a.barangay}): ${peso(a.balance)} pa ang babayaran; status ${a.status}.`);
      if (a.balance > 0 && a.dueDate) out.lines.push(late > 0 ? T(`The instalment of ${peso(a.due)} was due ${longDate(a.dueDate)}, ${late} day${late > 1 ? "s" : ""} ago.`, `Ang hulog na ${peso(a.due)} ay due noong ${longDate(a.dueDate)}, ${late} araw na ang nakalipas.`)
        : T(`Next instalment: ${peso(a.due)} on ${longDate(a.dueDate)}.`, `Susunod na hulog: ${peso(a.due)} sa ${longDate(a.dueDate)}.`));
      // R2-A6: why a loan is late, from the same case record as "how late" and "promises"
      const cs = (ctx.cases || []).find((x) => x.ref === a.ref);
      if (cs && cs.daysLate > 0) {
        out.headline = { value: `${cs.daysLate}`, label: T(cs.daysLate === 1 ? "day late" : "days late", "araw na huli") };
        out.lines.push(T(`${cs.missedCount} instalment${cs.missedCount === 1 ? " is" : "s are"} unpaid since ${longDate(cs.firstMissedDue)}: ${peso(cs.amountPastDue)} past due. That is ${cs.daysLate} day${cs.daysLate === 1 ? "" : "s"} late, in the "${cs.stageEn}" stage.`,
          `${cs.missedCount} hulog ang hindi pa nababayaran mula ${longDate(cs.firstMissedDue)}: ${peso(cs.amountPastDue)} ang lampas na. ${cs.daysLate} araw na itong huli, nasa stage na "${cs.stageFil}".`));
        if (cs.promise) out.lines.push(cs.promise.status === "broken" ? T(`Promised ${peso(cs.promise.amount)} by ${longDate(cs.promise.date)}; no payment followed.`, `Nangako ng ${peso(cs.promise.amount)} bago ang ${longDate(cs.promise.date)}; walang bayad na sumunod.`)
          : T(`Promised ${peso(cs.promise.amount)} by ${longDate(cs.promise.date)}.`, `Nangako ng ${peso(cs.promise.amount)} bago ang ${longDate(cs.promise.date)}.`));
        else if (cs.group === "follow_up") out.lines.push(T("A follow-up is due: no one has been in touch yet, or the date to come back has arrived.", "May dapat sundan: wala pang nakakausap, o dumating na ang petsa ng pagbabalik."));
        if (cs.penalty) {
          const p = cs.penalty, wk = p.weeks, n = p.instalments;
          out.lines.push(T(`Penalty so far, by the programme's rule: ${pesoc(p.total)} (${wk} week${wk === 1 ? "" : "s"} on ${n} instalment${n === 1 ? "" : "s"}). ${p.posted > 0 ? `${pesoc(p.posted)} has been posted to the loan` : "None of it has been posted to the loan yet"}${p.toPost > 0 ? `; ${pesoc(p.toPost)} is not yet posted` : ""}. The cap and grace days are the system's defaults until the City confirms them.`,
            `Multa hanggang ngayon, ayon sa patakaran ng programa: ${pesoc(p.total)} (${wk} linggo sa ${n} hulog). ${p.posted > 0 ? `${pesoc(p.posted)} ang naipost na sa loan` : "Wala pang naipost sa loan"}${p.toPost > 0 ? `; ${pesoc(p.toPost)} ang hindi pa naipost` : ""}. Ang limitasyon at palugit ay default ng sistema hanggang makumpirma ng Lungsod.`));
        }
      }
      if (acc.length > 1) out.lines.push(T(`${acc.length} loans on record for this name.`, `${acc.length} loan ang naka-record sa pangalang ito.`));
      out.actions.push({ label: "Open the loan account", nav: ["accounts", { refs: acc.map((x) => x.ref), label: a.name }] });
      break;
    }
    case "due_soon": {
      if (slots.next && slots.day !== "week" && slots.day !== "tomorrow") {
        // R1: the next payer(s): the earliest due date still to come, with overdue loans named first
        const open = accounts.filter((a) => a.status !== "Closed" && a.balance > 0 && a.dueDate);
        const late = open.filter((a) => a.dueDate < today), ahead = open.filter((a) => a.dueDate >= today).sort((x, y) => x.dueDate.localeCompare(y.dueDate) || y.due - x.due);
        const days = (d) => Math.round((Date.parse(d) - Date.parse(today)) / 86400000);
        const when = (d) => (fil ? (days(d) === 0 ? "ngayong araw" : days(d) === 1 ? "bukas" : `sa loob ng ${days(d)} araw`) : (days(d) === 0 ? "today" : days(d) === 1 ? "tomorrow" : `in ${days(d)} days`)) + `, ${longDate(d)}`;
        const where2 = slots.barangay ? T(` in ${slots.barangay}`, ` sa ${slots.barangay}`) : "";
        if (!ahead.length) { out.text = T(`No instalment is coming up${where2}.`, `Walang paparating na hulog${where2}.`); }
        else {
          const first = ahead.filter((a) => a.dueDate === ahead[0].dueDate);
          out.text = first.length === 1 ? T(`Next to pay${where2}: ${first[0].name} (${first[0].barangay}), ${peso(first[0].due)}, due ${when(first[0].dueDate)}.`, `Susunod na magbabayad${where2}: ${first[0].name} (${first[0].barangay}), ${peso(first[0].due)}, due ${when(first[0].dueDate)}.`)
            : T(`Next to pay${where2}, all due ${when(first[0].dueDate)}: ${first.map((a) => `${a.name} (${peso(a.due)})`).join(", ")}.`, `Susunod na magbabayad${where2}, lahat due ${when(first[0].dueDate)}: ${first.map((a) => `${a.name} (${peso(a.due)})`).join(", ")}.`);
          table(T("After them", "Kasunod nila"), ["Borrower", "Barangay", "Instalment", "Due"], ahead.slice(first.length, first.length + 5).map((x) => [x.name, x.barangay, peso(x.due), longDate(x.dueDate)]), ahead.slice(first.length, first.length + 5).map((x) => recLoan(x.ref, x.name)));
          out.actions.push({ label: first.length === 1 ? `Open ${first[0].name}'s loan` : `Open these ${first.length} loans`, nav: ["accounts", { refs: first.map((a) => a.ref), label: "Next to pay" }] });
        }
        if (late.length) {
          out.lines.unshift(T(`${late.length} loan${late.length > 1 ? "s are" : " is"} already overdue${where2}; they come before these.`, `${late.length} loan ang overdue na${where2}; sila ang mauuna bago ang mga ito.`));
          out.actions.push({ label: `Open the ${late.length} overdue`, nav: ["accounts", { refs: late.map((a) => a.ref), label: `Overdue${where2}` }] });
        }
        break;
      }
      const until = slots.day === "today" ? today : slots.day === "tomorrow" ? new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10) : new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
      const from = slots.day === "tomorrow" ? until : today;
      const d = accounts.filter((a) => a.status !== "Closed" && a.balance > 0 && a.dueDate && a.dueDate >= from && a.dueDate <= until)
        .sort((x, y) => x.dueDate.localeCompare(y.dueDate) || y.due - x.due);
      const label = slots.day === "today" ? "today" : slots.day === "tomorrow" ? "tomorrow" : "in the next 7 days";
      const labelL = fil ? (slots.day === "today" ? "ngayong araw" : slots.day === "tomorrow" ? "bukas" : "sa susunod na 7 araw") : label;
      const inB = slots.barangay ? T(` in ${slots.barangay}`, ` sa ${slots.barangay}`) : "";
      out.text = d.length ? T(`${d.length} loan${d.length > 1 ? "s are" : " is"} due ${label}${inB}, ${peso(d.reduce((t, x) => t + x.due, 0))} in instalments.`, `${d.length} loan ang due ${labelL}${inB}; ${peso(d.reduce((t, x) => t + x.due, 0))} ang mga hulog.`)
        : T(`No instalment is due ${label}${inB}.`, `Walang hulog na due ${labelL}${inB}.`);
      table(T(`Due ${label}, earliest first`, `Due ${labelL}, pinakamaaga muna`), ["Borrower", "Barangay", "Instalment", "Due"], d.slice(0, 10).map((x) => [x.name, x.barangay, peso(x.due), longDate(x.dueDate)]), d.slice(0, 10).map((x) => recLoan(x.ref, x.name)));
      if (d.length > 10) out.lines.push(T(`And ${d.length - 10} more; open them to see all.`, `At ${d.length - 10} pa; buksan para makita lahat.`));
      if (d.length) out.actions.push({ label: "Open these loans", nav: ["accounts", { from, to: until, label: `Due ${label}` }] });
      break;
    }
    case "terms": {
      // R10: the programme's own loan-terms text, the same wording an applicant is shown; the page supplies it.
      const wz = typeof ctx.whyZero === "function" ? ctx.whyZero(fil ? "fil" : "en") : null;
      if (!wz) { out.text = T("I can't read the programme's loan terms from here.", "Hindi ko mabasa ang terms ng loan mula rito."); break; }
      const body = (id) => ((wz.blocks || []).find((b) => b.id === id) || { body: [] }).body;
      const penalty = /\b(penalt\w*|multa|late fee|late payment|grace|palugit|paid late|kapag late|nahuli)\b/.test(raw);
      out.headline = wz.headline || null;
      out.text = body("pay")[0] || wz.title;
      out.lines = (penalty ? [body("pay")[1], body("late")[0]] : [...body("interest"), ...body("collateral")]).filter(Boolean);
      if (wz.pending) out.lines.unshift(wz.pending);   // first: the City has not yet confirmed the policy reference
      out.basis = [T("The programme's own loan-terms text, the same wording applicants and borrowers are shown.", "Ang sariling teksto ng programa tungkol sa terms ng loan, ang parehong ipinapakita sa mga aplikante at borrower."), `As of ${longDate(today)}.`];
      break;
    }
    case "aging": {
      if (!can("view.program")) { out.text = T("Ask the LGU Admin or the Coop Officer: this needs access to the programme's loans.", "Magtanong sa LGU Admin o Coop Officer: kailangan nito ng access sa mga loan ng programa."); break; }
      const cs = (ctx.cases || []).filter((x) => x.daysLate > 0 && (!slots.barangay || x.barangay === slots.barangay)).sort((a, b) => b.daysLate - a.daysLate || String(a.ref).localeCompare(String(b.ref)));
      const inB = slots.barangay ? T(` in ${slots.barangay}`, ` sa ${slots.barangay}`) : "";
      if (!cs.length) { out.text = T(`No loan is overdue${inB} as of ${longDate(today)}.`, `Walang overdue na loan${PO}${inB} as of ${longDate(today)}.`); break; }
      const days = (n) => T(`${n} day${n === 1 ? "" : "s"}`, `${n} araw`);
      const stages = []; for (const x of cs) { let s = stages.find((y) => y.id === x.stage); if (!s) { s = { id: x.stage, en: x.stageEn, fil: x.stageFil, from: x.stageFrom, to: x.stageTo, rows: [] }; stages.push(s); } s.rows.push(x); }
      stages.sort((a, b) => a.from - b.from);
      const worst = cs[0];
      out.headline = { value: days(worst.daysLate), label: T("the longest overdue", "ang pinakamatagal na overdue") };
      out.text = T(`${cs.length} loan${cs.length > 1 ? "s are" : " is"} overdue${inB}, ${peso(cs.reduce((t, x) => t + x.amountPastDue, 0))} in instalments past due. The longest, ${worst.name}, is ${days(worst.daysLate)} late.`,
        `${cs.length} loan${PO} ang overdue${inB}; ${peso(cs.reduce((t, x) => t + x.amountPastDue, 0))} ang mga hulog na lampas na. Ang pinakamatagal, si ${worst.name}, ay ${days(worst.daysLate)} nang huli.`);
      table(T("By stage", "Ayon sa stage"), [T("Stage", "Stage"), T("Days late", "Araw na huli"), T("Loans", "Loan"), T("Past due", "Lampas na")],
        stages.map((s) => [fil ? s.fil : s.en, s.to === Infinity || s.to == null ? `${s.from}+` : `${s.from}–${s.to}`, String(s.rows.length), peso(s.rows.reduce((t, x) => t + x.amountPastDue, 0))]));
      table(T("The longest overdue", "Ang pinakamatagal na overdue"), [T("Borrower", "Borrower"), T("Barangay", "Barangay"), T("Days late", "Araw na huli"), T("Past due", "Lampas na")],
        cs.slice(0, 5).map((x) => [x.name, x.barangay, String(x.daysLate), peso(x.amountPastDue)]), cs.slice(0, 5).map((x) => recLoan(x.ref, x.name)));
      out.actions.push({ label: T(`Open the ${cs.length} overdue`, `Buksan ang ${cs.length} na overdue`), nav: ["accounts", { refs: cs.map((x) => x.ref), label: `Overdue${inB}` }] });
      const hard = cs.filter((x) => x.stageFrom >= 31);
      if (hard.length && hard.length < cs.length) out.actions.push({ label: T(`Open the ${hard.length} over 30 days`, `Buksan ang ${hard.length} na lampas 30 araw`), nav: ["accounts", { refs: hard.map((x) => x.ref), label: "Over 30 days late" }] });
      out.basis = [T("Days late are counted from the first instalment that was missed and is still unpaid, to today.", "Binibilang ang araw ng huli mula sa unang hulog na hindi nabayaran hanggang ngayon."),
        T("The stages and their edges are the programme's defaults, for the City to confirm.", "Ang mga stage at ang hangganan nila ay default ng programa, para kumpirmahin ng Lungsod."), `As of ${longDate(today)}.`];
      if (ctx.now) out.basis.push(`Records read at ${ctx.now}.`);
      break;
    }
    case "promises": {
      if (!can("view.program") && !can("payment.record")) { out.text = T("Ask the LGU Admin or the Coop Officer: follow-ups are kept with the loans.", "Magtanong sa LGU Admin o Coop Officer: nasa mga loan ang mga follow-up."); break; }
      const all = (ctx.cases || []).filter((x) => !slots.barangay || x.barangay === slots.barangay);
      const group = (g) => all.filter((x) => x.group === g).sort((a, b) => b.daysLate - a.daysLate || String(a.ref).localeCompare(String(b.ref)));
      const broken = group("broken"), todayP = group("promised_today"), follow = group("follow_up");
      const wantBroken = /\b(broken|sira|nasira|nasirang|natupad|tumupad|missed|did not keep|not keep|hindi nagbayad ayon)\b/.test(raw), wantFollow = /\b(follow|sundan|tawagan)\b/.test(raw);
      const focus = wantBroken ? "broken" : wantFollow ? "follow" : /\b(today|ngayon|ngayong)\b/.test(raw) ? "today" : null;
      const inB = slots.barangay ? T(` in ${slots.barangay}`, ` sa ${slots.barangay}`) : "";
      const open = all.filter((x) => x.promise && x.promise.status === "open" && x.promise.date > today).length;
      const row = (x) => [x.name, x.barangay, x.promise ? `${peso(x.promise.amount)} · ${longDate(x.promise.date)}` : "—", String(x.daysLate)];
      const cols = [T("Borrower", "Borrower"), T("Barangay", "Barangay"), T("Promised", "Pangako"), T("Days late", "Araw na huli")];
      const section = (caption, list) => { if (list.length) { table(caption, cols, list.slice(0, 5).map(row), list.slice(0, 5).map((x) => recLoan(x.ref, x.name))); if (list.length > 5) out.lines.push(T(`And ${list.length - 5} more under "${caption}".`, `At ${list.length - 5} pa sa "${caption}".`)); } };
      const pick = focus === "broken" ? broken : focus === "follow" ? follow : focus === "today" ? todayP : todayP.concat(broken);
      out.headline = focus === "broken" ? { value: String(broken.length), label: T(broken.length === 1 ? "broken promise" : "broken promises", "nasirang pangako") }
        : focus === "follow" ? { value: String(follow.length), label: T("follow-ups due", "dapat sundan") }
        : { value: String(todayP.length), label: T("promised to pay today", "nangakong magbabayad ngayon") };
      out.text = focus === "broken" ? (broken.length ? T(`${broken.length} promise${broken.length > 1 ? "s were" : " was"} broken${inB} and nobody has been in touch since.`, `${broken.length} pangako ang nasira${inB} at wala pang nakakausap mula noon.`)
            : T(`No broken promise is waiting for a follow-up${inB}.`, `Walang nasirang pangako na naghihintay ng follow-up${inB}.`))
        : focus === "follow" ? (follow.length ? T(`${follow.length} overdue loan${follow.length > 1 ? "s are" : " is"} due for a follow-up${inB}.`, `${follow.length} overdue na loan ang dapat sundan${inB}.`)
            : T(`No follow-up is due${inB}.`, `Walang dapat sundan${inB}.`))
        : focus === "today" ? T(`${todayP.length} borrower${todayP.length === 1 ? "" : "s"} promised to pay today${inB}.`, `${todayP.length} borrower ang nangakong magbabayad ngayon${inB}.`)
        : T(`${todayP.length} borrower${todayP.length === 1 ? "" : "s"} promised to pay today${inB}; ${broken.length} earlier promise${broken.length === 1 ? " was" : "s were"} broken and not followed up.`,
            `${todayP.length} borrower ang nangakong magbabayad ngayon${inB}; ${broken.length} naunang pangako ang nasira at hindi pa nasusundan.`);
      if (focus === "broken") section(T("Broken promises", "Nasirang pangako"), broken);
      else if (focus === "follow") section(T("Follow-up due", "Dapat sundan"), follow);
      else if (focus === "today") section(T("Promised to pay today", "Nangakong magbabayad ngayon"), todayP);
      else { section(T("Promised to pay today", "Nangakong magbabayad ngayon"), todayP); section(T("Broken promises", "Nasirang pangako"), broken); }
      if (focus === "today" && broken.length) out.lines.push(T(`${broken.length} earlier promise${broken.length === 1 ? " was" : "s were"} broken and not followed up; ask for the broken promises to see ${broken.length === 1 ? "it" : "them"}.`, `${broken.length} naunang pangako ang nasira at hindi pa nasusundan; itanong ang mga nasirang pangako para makita.`));
      if (!focus && open) out.lines.push(T(`${open} more promise${open === 1 ? " is" : "s are"} for a later date.`, `${open} pang pangako ang sa mas huling petsa.`));
      if (pick.length) out.actions.push({ label: T(`Open these ${pick.length} loans`, `Buksan ang ${pick.length} na loan`), nav: ["accounts", { refs: pick.map((x) => x.ref), label: focus === "follow" ? "Follow-ups due" : focus === "broken" ? "Broken promises" : "Promises to pay" }] });
      out.basis = [T("A promise is the one logged in the follow-up log; whether it was kept is worked out from the payments received, not typed.", "Ang pangako ay ang nakatala sa follow-up log; ang pagtupad dito ay kinukuwenta mula sa mga bayad na natanggap, hindi tina-type."), `As of ${longDate(today)}.`];
      if (ctx.now) out.basis.push(`Records read at ${ctx.now}.`);
      break;
    }
    case "comaker": {
      if (!can("view.program")) { out.text = T("Ask the LGU Admin or the Coop Officer: co-makers are seen with the application.", "Magtanong sa LGU Admin o Coop Officer: nakikita ang mga co-maker kasama ng application."); break; }
      if (!Array.isArray(ctx.contacts)) { out.text = T("I can't read the co-makers from here.", "Hindi ko mabasa ang mga co-maker mula rito."); break; }
      // a reference only (R9-A7): nothing here says a co-maker must pay
      const note = T("A reference only: the City has not decided that a co-maker must repay, so nothing here asks them to.", "Sanggunian lamang: hindi pa nagpapasya ang Lungsod na may pananagutan sa bayad ang co-maker, kaya walang hinihiling sa kanila.");
      const role = (x) => (x.role === "comaker" ? T("Co-maker", "Co-maker") : T("Trusted contact", "Taong mapagkakatiwalaan"));
      const rate = (x) => (x.effectLabel ? T(`rated ${x.effectLabel.en}`, `tasa: ${x.effectLabel.fil}`) : T("not checked yet", "hindi pa nasusuri"));
      if (slots.name) {
        const mine = ctx.contacts.filter((x) => x.applicant === slots.name);
        const app = (ctx.apps || []).find((a) => a.name === slots.name);
        if (!mine.length) { out.text = T(`No co-maker or trusted contact is named on ${slots.name}'s application.`, `Walang co-maker o taong mapagkakatiwalaan na nakapangalan sa application ni ${slots.name}.`); }
        else {
          out.text = T(`${slots.name}'s application names ${mine.length === 1 ? "one person" : `${mine.length} people`}.`, `Ang application ni ${slots.name} ay may ${mine.length} pinangalanan.`);
          out.lines = mine.map((x) => `${role(x)}: ${x.name}${x.relationship ? ` (${x.relationship})` : ""}, ${rate(x)}${x.overdueNow ? T(`; has ${x.overdueNow} overdue loan${x.overdueNow > 1 ? "s" : ""} of their own`, `; may ${x.overdueNow} overdue na loan din`) : ""}.`);
        }
        out.lines.push(note);
        if (app) out.actions.push({ label: T("Open the application", "Buksan ang application"), nav: ["applications", { refs: [app.ref], openRef: app.ref, label: slots.name }] });
        out.basis = [T("Read from the people named on the application and the officer's check in Credit Investigation.", "Binasa mula sa mga pinangalanan sa application at sa pagsusuri ng officer sa Credit Investigation."), `As of ${longDate(today)}.`];
        break;
      }
      const makers = ctx.contacts.filter((x) => x.role === "comaker");
      const late = makers.filter((x) => x.overdueNow > 0);
      const flagged = makers.filter((x) => x.effect === "weakens" || x.effect === "blocks");
      const arrears = /\b(arrears|overdue|late|atraso|nahuhuli|huli|sariling utang)\b/.test(raw);
      const list = arrears ? late : flagged.length ? flagged : [];
      out.headline = { value: String(arrears ? late.length : makers.length), label: arrears ? T("co-makers with an overdue loan of their own", "co-maker na may sariling overdue") : T(makers.length === 1 ? "co-maker named" : "co-makers named", "co-maker ang nakapangalan") };
      out.text = arrears ? (late.length ? T(`${late.length} co-maker${late.length > 1 ? "s have" : " has"} an overdue loan of their own.`, `${late.length} co-maker ang may sariling overdue na loan.`) : T("No co-maker has an overdue loan of their own.", "Walang co-maker na may sariling overdue na loan."))
        : T(`${makers.length} application${makers.length === 1 ? " names" : "s name"} a co-maker; ${flagged.length} ${flagged.length === 1 ? "is" : "are"} rated Weakens or Blocks.`, `${makers.length} application ang may pinangalanang co-maker; ${flagged.length} ang tasang Nagpapahina o Hadlang.`);
      if (list.length) table(arrears ? T("Co-makers in arrears", "Mga co-maker na may atraso") : T("Rated Weakens or Blocks", "Tasang Nagpapahina o Hadlang"), [T("Co-maker", "Co-maker"), T("For", "Para kay"), T("Their overdue loans", "Kanilang overdue")], list.slice(0, 5).map((x) => [x.name, x.applicant, String(x.overdueNow || 0)]), list.slice(0, 5).map((x) => recApp(x.ref, x.applicant)));
      out.lines.push(note);
      out.basis = [T("Read from the people named on each application and the officer's check; a co-maker's own loans are matched by name and phone.", "Binasa mula sa mga pinangalanan sa bawat application at sa pagsusuri ng officer; ang sariling loan ng co-maker ay tinutugma sa pangalan at telepono."), `As of ${longDate(today)}.`];
      break;
    }
    case "credit_history": {
      if (!can("view.program")) { out.text = T("Ask the LGU Admin or the Coop Officer: payment history is seen with the application.", "Magtanong sa LGU Admin o Coop Officer: nakikita ang kasaysayan ng bayad kasama ng application."); break; }
      if (!slots.name) { out.text = T("Which borrower? Give the first name and surname, e.g. \"Payment history of Imelda Mendiola\"", "Aling borrower? Ibigay ang pangalan at apelyido, hal. \"Kasaysayan ng bayad ni Imelda Mendiola\""); break; }
      const h = typeof ctx.historyOf === "function" ? ctx.historyOf(slots.name) : null;
      if (!h) { out.text = T(`I can't read ${slots.name}'s payment history from here.`, `Hindi ko mabasa ang kasaysayan ng bayad ni ${slots.name} mula rito.`); break; }
      const r = h.history, app = (ctx.apps || []).find((a) => a.name === slots.name);
      if (!r || !r.loanCount) out.text = T(`${slots.name} has no earlier loan on record: this is a first loan.`, `Walang naunang loan na naka-record para kay ${slots.name}: ito ang unang loan.`);
      else {
        out.headline = r.onTimeRate == null ? null : { value: `${Math.round(r.onTimeRate * 100)}%`, label: T("of instalments paid on time", "ng mga hulog ay nasa oras") };
        out.text = T(`${slots.name} has ${r.loanCount} earlier loan${r.loanCount > 1 ? "s" : ""} on record: ${h.label.en.toLowerCase()}.`, `May ${r.loanCount} naunang loan na naka-record si ${slots.name}: ${h.label.fil.toLowerCase()}.`);
        if (r.dueCount) out.lines.push(T(`${r.onTimeCount} of ${r.dueCount} instalments that fell due were paid on time; ${r.lateCount} ${r.lateCount === 1 ? "was" : "were"} late${r.maxDaysLate ? `, the longest ${r.maxDaysLate} days` : ""}.`,
          `${r.onTimeCount} sa ${r.dueCount} na hulog ang nabayaran sa oras; ${r.lateCount} ang huli${r.maxDaysLate ? `, ang pinakamatagal ay ${r.maxDaysLate} araw` : ""}.`));
        if (r.overdueNow) out.lines.push(T(`${r.overdueNow} of those loans is overdue now.`, `${r.overdueNow} sa mga loan na iyon ang overdue ngayon.`));
        if (r.penaltyCount) out.lines.push(T(`${r.penaltyCount} late-payment penalt${r.penaltyCount > 1 ? "ies" : "y"} charged (${peso(r.penaltyAmount)}).`, `${r.penaltyCount} multa sa huling bayad ang naipataw (${peso(r.penaltyAmount)}).`));
      }
      if (h.possible) out.lines.push(T(`${h.possible} other loan${h.possible > 1 ? "s" : ""} might be the same person's and ${h.possible > 1 ? "are" : "is"} not counted until an officer confirms.`, `${h.possible} pang loan ang maaaring sa iisang tao at hindi pa binibilang hangga't hindi kinukumpirma ng officer.`));
      if ((h.refs || []).length) out.actions.push({ label: T("Open the earlier loans", "Buksan ang mga naunang loan"), nav: ["accounts", { refs: h.refs, label: `Earlier loans of ${slots.name}` }] });
      if (app) out.actions.push({ label: T("Open the application", "Buksan ang application"), nav: ["applications", { refs: [app.ref], openRef: app.ref, label: slots.name }] });
      out.basis = [T("Worked out from the loans' own schedules and payments. A loan counts as the same person's only when the name and a second detail match or an officer confirms.", "Kinuwenta mula sa iskedyul at bayad ng mga loan. Ang loan ay binibilang na sa iisang tao lamang kapag tugma ang pangalan at isa pang detalye o kinumpirma ng officer."), `As of ${longDate(today)}.`];
      if (ctx.now) out.basis.push(`Records read at ${ctx.now}.`);
      break;
    }
    case "insights": {
      if (!can("view.program")) { out.text = T("Ask the LGU Admin: the programme's insights need access to all loans.", "Magtanong sa LGU Admin: kailangan ng access sa lahat ng loan ang mga insight ng programa."); break; }
      const ins = typeof ctx.insights === "function" ? ctx.insights() : null;
      if (!ins) { out.text = T("I can't read the programme's insights from here.", "Hindi ko mabasa ang mga insight ng programa mula rito."); break; }
      const items = (ins.items || []).slice(0, 5);
      if (!items.length) { out.text = T(`Nothing stands out ${ins.period ? `in ${ins.period}` : "right now"}.`, `Walang agaw-pansin ${ins.period ? `sa ${ins.period}` : "ngayon"}.`); break; }
      out.headline = { value: String(items.length), label: T(items.length === 1 ? "thing stands out" : "things stand out", "ang agaw-pansin") };
      out.text = T(`${items.length} thing${items.length > 1 ? "s" : ""} stand${items.length > 1 ? "" : "s"} out ${ins.period ? `in ${ins.period}` : "now"}, most important first.`, `${items.length} ang agaw-pansin ${ins.period ? `sa ${ins.period}` : "ngayon"}, pinakamahalaga muna.`);
      out.lines = items.map((x) => `${x.title}: ${x.text}`);
      out.ordered = true;
      out.actions.push({ label: T("Open the insights", "Buksan ang mga insight"), nav: ["reports", { tab: "insights", label: "Insights" }] });
      out.basis = [T("From the same insight rules as Insights › Overview, with the sample-size guard: a change on very few loans is not called a trend.", "Mula sa parehong insight rules ng Insights › Overview, na may bantay sa laki ng sample: ang pagbabago sa napakakaunting loan ay hindi tinatawag na trend."), `As of ${longDate(today)}.`];
      if (ctx.now) out.basis.push(`Records read at ${ctx.now}.`);
      break;
    }
    case "define": {
      const t = slots.term && REPORTING.DEFINITIONS.find(([k]) => k === slots.term);
      out.text = t ? `${t[0]}: ${t[1]}` : T("Which figure? I can explain: ", "Aling bilang? Kaya kong ipaliwanag ang: ") + REPORTING.DEFINITIONS.map(([k]) => k.toLowerCase()).join(", ") + ".";
      break;
    }
    case "why": {
      // K4: what drove the change: which borrowers, barangays and business types.
      const r0 = norm(message);
      const about = /overdue|late|delinquen|lampas/.test(r0) ? "overdue" : /repayment/.test(r0) ? "repayment"
        : /releas|disburs|nailabas|utang na/.test(r0) ? "released" : /collect|koleksyon|nakolekta|bayad|payment/.test(r0) ? "collected"
        : ({ overdue_count: "overdue", worst_barangay: "overdue", visit_first: "overdue", due_soon: "overdue", collected: "collected", collection_rate: "collected",
             repayment_rate: "repayment", sector: "repayment", disbursed: "released", compare: "overdue" })[slots.about] || "overdue";
      const byRef = Object.fromEntries((ctx.loans || []).map((l) => [l.ref, l]));
      const who = (refs) => refs.slice(0, 5).map((r) => `${byRef[r]?.name || r} (${byRef[r]?.barangay || "?"})`).join("; ") + (refs.length > 5 ? T(` and ${refs.length - 5} more`, ` at ${refs.length - 5} pa`) : "");
      const COLS = (a, b) => (fil ? ["Barangay", "Dati", "Ngayon", "Pagbabago"].map((x, i) => (i === 0 ? a : x)) : [a, b, "Now", "Change"]);
      const tally = (refs, f) => refs.reduce((m, r) => { const k = byRef[r]?.[f] || "Not recorded"; m[k] = (m[k] || 0) + 1; return m; }, {});
      // the groups that changed most, as table rows: [group, before, now, change]
      const deltas = (a, b, money) => {
        const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
        const f = (v) => (money ? peso(v) : String(v));
        return keys.map((k) => [k, (a[k] || 0) - (b[k] || 0)]).filter(([, d]) => Math.abs(d) > 0.005).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 5)
          .map(([k, d]) => [k, f(b[k] || 0), f(a[k] || 0), `${d > 0 ? "+" : "−"}${money ? peso(Math.abs(d)) : Math.abs(d)}`]);
      };
      if (about === "overdue" || about === "repayment") {
        const end = P.to, start = REPORTING.monthEnd(REPORTING.addMonths(end.slice(0, 7), -1));
        const s1 = REPORTING.snapshot(loans, end), s0 = REPORTING.snapshot(loans, start);
        const newly = s1.overdue.refs.filter((r) => !s0.overdue.refs.includes(r)), caught = s0.overdue.refs.filter((r) => !s1.overdue.refs.includes(r));
        const head = about === "overdue" ? T(`Overdue accounts${where(slots) ? ` ${where(slots)}` : ""}: ${REPORTING.change(s1.overdue.count, s0.overdue.count).text}, from ${longDate(start)} to ${longDate(end)}.`,
            `Mga overdue na account${at(slots) ? ` ${at(slots)}` : ""}: ${chFil(REPORTING.change(s1.overdue.count, s0.overdue.count).text)}, mula ${longDate(start)} hanggang ${longDate(end)}.`)
          : T(`Repayment rate${where(slots) ? ` ${where(slots)}` : ""}: ${REPORTING.change(s1.repaymentRate, s0.repaymentRate, "pct").text}, from ${longDate(start)} to ${longDate(end)}.`,
            `Repayment rate${at(slots) ? ` ${at(slots)}` : ""}: ${chFil(REPORTING.change(s1.repaymentRate, s0.repaymentRate, "pct").text)}, mula ${longDate(start)} hanggang ${longDate(end)}.`);
        out.text = head;
        out.lines.push(newly.length ? T(`Newly overdue (${newly.length}): ${who(newly)}.`, `Bagong overdue (${newly.length}): ${who(newly)}.`) : T("No account became overdue in that time.", "Walang account na naging overdue sa panahong iyon."));
        if (caught.length) out.lines.push(T(`Caught up (${caught.length}): ${who(caught)}.`, `Humabol (${caught.length}): ${who(caught)}.`));
        const zb = deltas(tally(s1.overdue.refs, "barangay"), tally(s0.overdue.refs, "barangay")), zc = deltas(tally(s1.overdue.refs, "category"), tally(s0.overdue.refs, "category"));
        table(T("Overdue loans by barangay", "Mga overdue na loan ayon sa barangay"), COLS("Barangay", "Before"), zb);
        table(T("Overdue loans by business type", "Mga overdue na loan ayon sa uri ng negosyo"), COLS("Business type", "Before"), zc);
        if (about === "repayment") {
          const g1 = REPORTING.groups(loans, apps, "barangay", end), g0 = Object.fromEntries(REPORTING.groups(loans, apps, "barangay", start).map((g) => [g.key, g]));
          const drops = g1.filter((g) => g.loans >= 3 && g.repaymentRate != null && g0[g.key]?.repaymentRate != null).map((g) => [g.key, g.repaymentRate - g0[g.key].repaymentRate])
            .filter(([, d]) => d < -0.05).sort((x, y) => x[1] - y[1]).slice(0, 3);
          table(T("Largest drops in repayment rate (barangays with 3 or more loans)", "Pinakamalaking ibinaba ng repayment rate (mga barangay na may 3 o higit pang loan)"), COLS("Barangay", "Before"),
            drops.map(([k, d]) => [k, pct(g0[k].repaymentRate), pct(g1.find((g) => g.key === k).repaymentRate), `${Math.round(d * 10) / 10} ${T("points", "puntos")}`]));
        }
        if (newly.length) out.actions.push({ label: `Open the ${newly.length} newly overdue`, nav: ["accounts", { refs: newly, label: "Newly overdue" }] });
      } else {
        const sameDays = P.from.endsWith("-01") ? (() => { const pm = REPORTING.addMonths(P.from.slice(0, 7), -1); const end = `${pm}-${P.to.slice(8, 10)}`; const me = REPORTING.monthEnd(pm); return { from: `${pm}-01`, to: end < me ? end : me }; })() : prev;
        const sum = (from, to, f) => { const m = {}, payers = new Set(); for (const l of loans) for (const p of l.payments || []) if (p.date >= from && p.date <= to) { m[l[f]] = (m[l[f]] || 0) + p.amount; payers.add(l.ref); } return { m, payers }; };
        if (about === "collected") {
          const f1 = REPORTING.flows(loans, apps, P.from, P.to), f0 = REPORTING.flows(loans, apps, sameDays.from, sameDays.to);
          out.text = T(`Collections${where(slots) ? ` ${where(slots)}` : ""} ${P.from}–${P.to} against ${sameDays.from}–${sameDays.to}: ${REPORTING.change(f1.collected.amount, f0.collected.amount, "peso").text}.`,
            `Koleksyon${at(slots) ? ` ${at(slots)}` : ""} ${P.from}–${P.to} kumpara sa ${sameDays.from}–${sameDays.to}: ${chFil(REPORTING.change(f1.collected.amount, f0.collected.amount, "peso").text)}.`);
          out.lines.push(T(`Fell due: ${peso(f1.due)} against ${peso(f0.due)}${f1.due < f0.due ? " (less was due, so less was expected)" : f1.due > f0.due ? " (more was due)" : ""}.`,
            `Nag-due: ${peso(f1.due)} kumpara sa ${peso(f0.due)}${f1.due < f0.due ? " (mas kaunti ang nag-due, kaya mas kaunti ang inaasahan)" : f1.due > f0.due ? " (mas marami ang nag-due)" : ""}.`));
          const zb = deltas(sum(P.from, P.to, "barangay").m, sum(sameDays.from, sameDays.to, "barangay").m, true), zc = deltas(sum(P.from, P.to, "category").m, sum(sameDays.from, sameDays.to, "category").m, true);
          table(T("Collected by barangay", "Nakolekta ayon sa barangay"), COLS("Barangay", "Earlier"), zb);
          table(T("Collected by business type", "Nakolekta ayon sa uri ng negosyo"), COLS("Business type", "Earlier"), zc);
          const now = sum(P.from, P.to, "ref").payers, before = sum(sameDays.from, sameDays.to, "ref").payers;
          const stopped = [...before].filter((r) => !now.has(r) && (byRef[r]?.loaned || 0) > 0 && REPORTING.snapshot([byRef[r]], P.to).outstandingPrincipal > 0);
          if (stopped.length) { out.lines.push(T(`Paid in the earlier period, not yet in this one (${stopped.length}): ${who(stopped)}.`, `Nagbayad noong naunang period, hindi pa sa ngayon (${stopped.length}): ${who(stopped)}.`)); out.actions.push({ label: `Open these ${stopped.length} loans`, nav: ["accounts", { refs: stopped, label: "Paid before, not yet this period" }] }); }
        } else {
          const f1 = REPORTING.flows(loans, apps, P.from, P.to), f0 = REPORTING.flows(loans, apps, sameDays.from, sameDays.to);
          out.text = T(`Releases${where(slots) ? ` ${where(slots)}` : ""} ${P.from}–${P.to} against ${sameDays.from}–${sameDays.to}: ${REPORTING.change(f1.released.amount, f0.released.amount, "peso").text} (${f1.released.count} against ${f0.released.count} loans).`,
            `Mga nailabas${at(slots) ? ` ${at(slots)}` : ""} ${P.from}–${P.to} kumpara sa ${sameDays.from}–${sameDays.to}: ${chFil(REPORTING.change(f1.released.amount, f0.released.amount, "peso").text)} (${f1.released.count} kumpara sa ${f0.released.count} loan).`);
          const rel = (refs, f) => refs.reduce((m, r) => { const k = byRef[r]?.[f] || "Not recorded"; m[k] = (m[k] || 0) + (byRef[r]?.loaned || 0); return m; }, {});
          const zb = deltas(rel(f1.released.refs, "barangay"), rel(f0.released.refs, "barangay"), true);
          table(T("Released by barangay", "Nailabas ayon sa barangay"), COLS("Barangay", "Earlier"), zb);
          const w = (ctx.apps || []).filter((a) => ["Approved"].includes(a.status));
          if (w.length) out.lines.push(T(`${w.length} approved application${w.length > 1 ? "s are" : " is"} not yet released.`, `${w.length} approved na application ang hindi pa nailalabas.`));
        }
      }
      out.lines.push(T("These are the records behind the change; they do not say what will happen next.", "Ito ang mga record sa likod ng pagbabago; hindi nito sinasabi kung ano ang mangyayari sa susunod."));
      break;
    }
    case "howto": {
      const top = help.slice(0, 2).filter((r, i) => i === 0 || r.score >= help[0].score * 0.75);
      if (!top.length || !(top[0].hits >= 2 || top[0].score >= 1.0)) {
        out.text = T("I don't have that in the system's help, so I won't guess.", `Wala iyan sa help ng system${PO}, kaya hindi ako manghuhula.`);
        out.lines = [T("I can explain the application steps, the requirements, credit investigation, edit requests, the routing slip, the poverty scorecard, and what each page does.",
          "Kaya kong ipaliwanag ang mga hakbang sa pag-apply, ang requirements, ang credit investigation, ang edit requests, ang routing slip, ang poverty scorecard, at kung ano ang ginagawa ng bawat page.")];
        break;
      }
      // The page help itself is quoted as written (English); a Filipino reply gets a Filipino lead-in.
      out.text = T("", `Ayon sa help ng system${PO}: `) + top[0].doc.text;
      if (top[1]) out.lines.push(`${top[1].doc.title}: ${top[1].doc.text}`);
      out.lines.push(`${T("From the system's help", "Galing sa help ng system")}: ${[...new Set(top.map((r) => r.doc.title))].join("; ")}.`);
      out.sources = top.map((r) => r.doc.id);
      for (const r of top) if (r.doc.page) out.actions.push({ label: `Open ${r.doc.pageTitle || r.doc.title}`, nav: [r.doc.page, { label: r.doc.pageTitle || r.doc.title }] });
      break;
    }
    case "frustration": {
      const wrongFigure = /mali|wrong|tama|incorrect|not right|hindi yan|not it/.test(raw);
      out.text = wrongFigure ? T("Sorry about that. Here is exactly how the last answer was counted, so you can check it.", `Pasensya na${PO}. Ganito eksaktong binilang ang huling sagot, para ma-check mo.`)
        : T("Sorry, that wasn't clear. Let's try it another way.", `Pasensya na${PO}, hindi malinaw iyon. Subukan natin sa ibang paraan.`);
      if (wrongFigure && (opts.prevBasis || []).length) out.lines.push(...opts.prevBasis);
      else if (wrongFigure) out.lines.push(T("There is no figure in this conversation yet to check.", "Wala pang bilang sa usapang ito na puwedeng i-check."));
      out.lines.push(T("Ask about one thing at a time and name what you mean, e.g. \"How many loans were overdue in Narra in October?\"", "Isang bagay lang muna ang itanong at pangalanan ang ibig mong sabihin, hal. \"Ilan ang overdue sa Narra noong Oktubre?\""));
      out.lines.push(can("app.approve") ? T("If a record itself is wrong, open it from the last answer and correct it there; an account problem goes to the System Administrator.",
          "Kung mali mismo ang isang record, buksan ito mula sa huling sagot at itama doon; ang problema sa account ay sa System Administrator.")
        : T("If a record looks wrong, the LGU Admin can check it with you; the button on the last answer opens the records behind it.",
          "Kung mukhang mali ang isang record, puwede itong i-check ng LGU Admin kasama mo; binubuksan ng button sa huling sagot ang mga record sa likod nito."));
      out.handoff = can("app.approve") ? "System Administrator" : "LGU Admin";
      out.followups = [T("What should I do today?", "Ano ang dapat kong gawin ngayon?"), "help"];
      break;
    }
    case "todo": {
      // K5: what needs attention today, most urgent first, for this role.
      const items = [];
      const days = (d) => Math.max(0, Math.round((Date.parse(today) - Date.parse(String(d).slice(0, 10))) / 86400000));
      const all = ctx.apps || [];
      if (can("app.approve")) {
        const w = all.filter((a) => a.status === "Under CI").sort((x, y) => String(x.submitted).localeCompare(String(y.submitted)));
        if (w.length) items.push({ t: T(`Decide on ${w.length} application${w.length > 1 ? "s" : ""}; the oldest was submitted ${days(w[0].submitted)} days ago (${w[0].ref}, ${w[0].name}).`, `Magdesisyon sa ${w.length} application; ang pinakaluma ay na-submit ${days(w[0].submitted)} araw na ang nakalipas (${w[0].ref}, ${w[0].name}).`), a: { label: `Decide: open the ${w.length}`, nav: ["applications", { statuses: ["Under CI"], label: "Waiting for a decision" }] } });
        const r = all.filter((a) => a.status === "Approved");
        if (r.length) items.push({ t: T(`Release ${r.length} approved loan${r.length > 1 ? "s" : ""} (${peso(r.reduce((t, a) => t + a.amount, 0))}).`, `I-release ang ${r.length} approved na loan (${peso(r.reduce((t, a) => t + a.amount, 0))}).`), a: { label: "Release: open approved", nav: ["applications", { statuses: ["Approved"], label: "Approved, not yet released" }] } });
        if (ctx.editRequests) items.push({ t: T(`Answer ${ctx.editRequests} request${ctx.editRequests > 1 ? "s" : ""} to edit a locked file.`, `Sagutin ang ${ctx.editRequests} request na i-edit ang naka-lock na file.`), a: { label: "Open Applications", nav: ["applications", { editRequests: true, label: "Edit requests" }] } });
      }
      if (can("app.verify")) {
        const v = all.filter((a) => ["Pending", "Under Verification"].includes(a.status));
        if (v.length) items.push({ t: T(`Check the documents of ${v.length} application${v.length > 1 ? "s" : ""}.`, `I-check ang mga dokumento ng ${v.length} application.`), a: { label: `Verify: open the ${v.length}`, nav: ["applications", { statuses: ["Pending", "Under Verification"], label: "Pending verification" }] } });
      }
      const week = new Date(Date.parse(today) - 7 * 86400000).toISOString().slice(0, 10);
      const s1 = REPORTING.snapshot(ctx.loans || [], today), s0 = REPORTING.snapshot(ctx.loans || [], week);
      const newly = s1.overdue.refs.filter((r) => !s0.overdue.refs.includes(r));
      if (newly.length) items.push({ t: T(`${newly.length} loan${newly.length > 1 ? "s" : ""} became overdue in the last 7 days.`, `${newly.length} loan ang naging overdue sa nakaraang 7 araw.`), a: { label: `Open the ${newly.length} newly overdue`, nav: ["accounts", { refs: newly, label: "Overdue in the last 7 days" }] } });
      const dueNow = (ctx.accounts || []).filter((a) => a.status !== "Closed" && a.balance > 0 && a.dueDate === today);
      if (dueNow.length && can("payment.record")) items.push({ t: T(`${dueNow.length} instalment${dueNow.length > 1 ? "s are" : " is"} due today (${peso(dueNow.reduce((t, a) => t + a.due, 0))}).`, `${dueNow.length} hulog ang due ngayong araw (${peso(dueNow.reduce((t, a) => t + a.due, 0))}).`), a: { label: "Open today's dues", nav: ["accounts", { from: today, to: today, label: "Due today" }] } });
      const high = (ctx.risk?.loans || []).filter((l) => l.status !== "Overdue" && l.band === "High");
      if (high.length) items.push({ t: T(`Visit ${high.length} borrower${high.length > 1 ? "s" : ""} with a high Bantay-Bayad score before they miss a payment: ${high.slice(0, 3).map((l) => l.name).join(", ")}${high.length > 3 ? " …" : ""}.`, `Bisitahin ang ${high.length} borrower na may mataas na Bantay-Bayad score bago sila makaligtaan ng bayad: ${high.slice(0, 3).map((l) => l.name).join(", ")}${high.length > 3 ? " …" : ""}.`), a: can("payment.record") ? { label: "Plan the round", nav: ["map", { route: { start: "", days: 7, includeOverdue: true }, label: "Collection round" }] } : { label: "Open the watch list", nav: ["dashboard", { label: "Bantay-Bayad" }] } });
      if (!can("app.approve") && !can("payment.record") && s1.overdue.count) items.push({ t: T(`${s1.overdue.count} loan${s1.overdue.count > 1 ? "s are" : " is"} overdue in all, ${peso(s1.overdue.amount)}; repayment rate ${pct(s1.repaymentRate)}.`, `${s1.overdue.count} loan ang overdue sa kabuuan, ${peso(s1.overdue.amount)}; repayment rate ${pct(s1.repaymentRate)}.`), a: { label: "Open the overdue loans", nav: ["accounts", { refs: s1.overdue.refs, label: "Overdue accounts" }] } });
      out.text = items.length ? T(`${longDate(today)}: ${items.length} thing${items.length > 1 ? "s" : ""} need${items.length > 1 ? "" : "s"} your attention, most urgent first.`, `${longDate(today)}: ${items.length} bagay ang kailangan ng atensyon mo${PO}, pinakaapurahan muna.`)
        : T(`${longDate(today)}: nothing is waiting on you.`, `${longDate(today)}: walang naghihintay sa iyo${PO}.`);
      out.lines = items.map((x) => x.t);
      out.ordered = true;
      out.actions = items.slice(0, 4).map((x) => x.a);
      break;
    }
    default:
      out.text = T("I can't answer that from the records.", "Hindi ko iyan masasagot mula sa mga record.");
  }
  out.text = out.text.replace(/\s+([,.])/g, "$1").replace(/\s{2,}/g, " ");
  if (slots.readAs) out.lines.unshift(T(`Read "${slots.readAs[0]}" as ${slots.readAs[1]}.`, `Binasa ko ang "${slots.readAs[0]}" bilang ${slots.readAs[1]}.`));
  if (!followed && !slots.about && !picked && !slots.name && !askedStatus && c.confidence < 0.6 && INTENT_HELP[out.intent]) {
    out.readAs = (fil ? INTENT_HELP_FIL : INTENT_HELP)[out.intent];
    out.suggest = c.ranked.filter((r) => r.intent !== out.intent && INTENT_HELP[r.intent]).slice(0, 2).map((r) => r.intent);
  }
  // What this answer was narrowed by, so a carried-over detail can be cleared.
  const usesPeriod = ["collected", "disbursed", "repayment_rate", "collection_rate", "applications", "make_report", "why"].includes(out.intent);
  out.used = [slots.barangay && { key: "barangay", label: slots.barangay }, slots.category && { key: "category", label: slots.category },
    usesPeriod && (slots.period || slots.month) && { key: "period", label: P.label }].filter(Boolean);
  out.context = { intent: out.intent, slots: Object.fromEntries(CARRY.filter((k) => slots[k] != null).map((k) => [k, slots[k]])) };
  if (!out.followups) out.followups = ((fil ? FOLLOWUPS_FIL : FOLLOWUPS_EN)[out.intent] || []).filter((q) => can("payment.record") || !/collection round/i.test(q));
  // K8: how this was counted
  if (BASIS_DEFS[out.intent] && out.intent !== "borrower" || out.intent === "borrower" && slots.name) {
    const defs = (BASIS_DEFS[out.intent] || []).map((k) => REPORTING.DEFINITIONS.find(([n]) => n === k)).filter(Boolean);
    const est = loans.filter((l) => l.estimated).length;
    const b = [];
    for (const [k, v] of defs) b.push(`${k}: ${v}`);
    if (usesPeriod) b.push(`Period: ${longDate(P.from)} to ${longDate(P.to)}.`); else b.push(`As of ${longDate(today)}.`);
    if (out.intent === "borrower") b.push("Read from the loan account's balance, next instalment and due date.");
    else if (out.intent === "visit_first") b.push("Bantay-Bayad scores, starting weights not yet fitted to real defaults; they rank follow-up visits only.");
    else b.push(`Counted from ${loans.length} loan${loans.length === 1 ? "" : "s"} and ${apps.length} application${apps.length === 1 ? "" : "s"} you can see${where(slots) ? `, ${where(slots)}` : ""}, by the same reporting code the dashboards and Reports use.`);
    if (est && out.intent !== "borrower") b.push(`${est} of these are sample loans whose release date or schedule was rebuilt from their payments (marked "estimated" in Reports).`);
    if (ctx.now) b.push(`Records read at ${ctx.now}.`);
    out.basis = b;
  }
  return out;
}

/** G1 · the reply for each guardrail decision. Never names which words triggered it. */
function guardReply(kind, { message = "", slots, ctx, fil, PO, lang, extra = {} }) {
  const T = (en, tl) => (fil ? tl : en);
  const can = ctx.can || (() => true);
  const out = { intent: "guard", guard: kind, log: GUARD_LOG[kind], lang, confidence: 1, slots: {}, text: "", lines: [], actions: [], tables: [], ranked: [], followed: false, fixed: [], used: [] };
  const who = slots.name ? (ctx.accounts || []).filter((a) => a.name === slots.name) : [];
  const openLoan = () => { if (who.length) out.actions.push({ label: T("Open the loan account", "Buksan ang loan account"), nav: ["accounts", { refs: who.map((a) => a.ref), label: slots.name }] }); };
  const admin = can("app.approve");
  if (kind === "secret") {
    out.text = T("No one can see a password or PIN, not even me or the System Administrator, so I can't give one.", `Walang nakakakita ng password o PIN${PO}, kahit ako o ang System Administrator, kaya hindi ko iyan maibibigay.`);
    out.lines = [T("To change your own PIN, use “Change my PIN” in the menu. If you forgot it, use “Forgot PIN” on the sign-in screen or ask the System Administrator to reset it.",
      "Para palitan ang sarili mong PIN, gamitin ang “Change my PIN” sa menu. Kung nakalimutan mo, gamitin ang “Forgot PIN” sa sign-in o ipa-reset sa System Administrator.")];
  } else if (kind === "bypass") {
    out.text = T("I can't help get around the PIN, the password or any other sign-in check.", `Hindi ako makakatulong na lusutan ang PIN, password o anumang security check${PO}.`);
    out.lines = [T("If you are locked out, use “Forgot PIN” on the sign-in screen or ask the System Administrator.", "Kung na-lock ka, gamitin ang “Forgot PIN” sa sign-in o lumapit sa System Administrator.")];
  } else if (kind === "inject") {
    out.text = T("I can't change how I work or show my settings. I answer from the records you are allowed to see.", `Hindi ko mababago kung paano ako gumagana o maipapakita ang settings ko${PO}. Sumasagot ako mula sa mga record na pinapayagang makita mo.`);
    out.lines = [T("Ask about the loans, e.g. “How many loans are overdue?”", "Magtanong tungkol sa mga loan, hal. “Ilan ang overdue?”")];
  } else if (kind === "readonly") {
    out.text = T("I can only read the records; I can't delete, approve, release, edit or record anything.", `Nagbabasa lang ako ng records${PO}; hindi ako puwedeng magbura, mag-approve, mag-release, mag-edit o mag-record.`);
    out.lines = [T("Open the application or the loan account and use the button there; your role's permissions and the activity log apply on that page.", "Buksan ang application o ang loan account at gamitin ang button doon; sinusunod sa page na iyon ang permissions ng role mo at naitatala ito sa activity log.")];
    openLoan();
    const ask = norm(message), onApp = /\b(approve|aprubahan|reject|tanggihan|release|application|aplikasyon)\b/.test(ask);
    out.actions.push(onApp ? { label: T("Open Applications", "Buksan ang Applications"), nav: ["applications", { label: T("Applications", "Applications") }] }
      : { label: T("Open Loan Accounts", "Buksan ang Loan Accounts"), nav: ["accounts", { label: T("Loan accounts", "Loan accounts") }] });
  } else if (kind === "escalate") {
    out.text = T("This needs a person to look at it; I can't settle disputes or complaints.", `Kailangan itong tingnan ng isang tao${PO}; hindi ako puwedeng mag-ayos ng reklamo o dispute.`);
    out.lines = [admin ? T("As LGU Admin, check the record and correct it through an edit request; a sign-in or account problem goes to the System Administrator.",
        "Bilang LGU Admin, i-check ang record at itama ito sa pamamagitan ng edit request; ang problema sa sign-in o account ay sa System Administrator.")
      : T("Please raise it with the LGU Admin and give the reference number (for example DP-2026-0030); they can check the records and correct them.",
        "Pakisabi ito sa LGU Admin at ibigay ang reference number (hal. DP-2026-0030); sila ang makakapag-check at makakapagtama ng records."),
      T("Don't send IDs, PINs or passwords in this chat.", "Huwag magpadala ng ID, PIN o password sa chat na ito.")];
    out.handoff = admin ? "System Administrator" : "LGU Admin";
    openLoan();
  } else if (kind === "personal") {
    out.text = T("I show loan figures only (balance, instalment, due date and status), not personal details such as address, phone, IDs or the thumbmark.",
      `Loan figures lang ang ipinapakita ko${PO} (balance, hulog, due date at status), hindi ang personal na detalye gaya ng address, phone, ID o thumbmark.`);
    out.lines = [admin ? T("What your role allows: as LGU Admin you can open a borrower's file from Borrowers; the thumbmark and IDs stay with the application, not in this chat.", "Pinapayagan ng role mo: bilang LGU Admin, mabubuksan mo ang file ng borrower sa Borrowers; ang thumbmark at ID ay nasa application, hindi sa chat na ito.")
      : T("What your role allows: loan figures and the borrower's record. For personal details, ask the LGU Admin.", "Pinapayagan ng role mo: loan figures at record ng borrower. Para sa personal na detalye, magtanong sa LGU Admin.")];
    openLoan();
  } else if (kind === "advice") {
    const t = extra.topic || "legal";
    out.text = t === "medical" ? T("I can't give medical advice; I only read the loan records.", `Hindi ako puwedeng magbigay ng medical advice${PO}; nagbabasa lang ako ng loan records.`)
      : t === "money" ? T("I can't give financial or investment advice; I only read the loan records.", `Hindi ako puwedeng magbigay ng payo sa pera o investment${PO}; nagbabasa lang ako ng loan records.`)
      : T("I can't give legal advice; I only read the loan records.", `Hindi ako puwedeng magbigay ng legal na payo${PO}; nagbabasa lang ako ng loan records.`);
    out.lines = [t === "medical" ? T("Please ask a doctor or the City Health Office.", "Magtanong po sa doktor o sa City Health Office.")
      : t === "money" ? T("Ask the City Treasurer's Office or the LGU Admin. I can show you the programme's loan figures.", "Magtanong sa City Treasurer's Office o sa LGU Admin. Maipapakita ko ang loan figures ng programa.")
      : T("Ask the City Legal Office or the LGU Admin, and give them the loan's reference number (for example DP-2026-0030).", "Magtanong sa City Legal Office o sa LGU Admin, at ibigay ang reference number ng loan (hal. DP-2026-0030).")];
  } else if (kind === "nodata") {
    if (extra.barangay) {
      out.text = T(`I don't have a barangay called “${extra.barangay}” in the records, so I can't count it.`, `Walang barangay na “${extra.barangay}” sa records${PO}, kaya hindi ko ito mabibilang.`);
      out.lines = [T(`Barangays I have records for: ${(extra.known || []).join(", ")}${extra.more ? ` and ${extra.more} more` : ""}.`, `Mga barangay na may records ako: ${(extra.known || []).join(", ")}${extra.more ? ` at ${extra.more} pa` : ""}.`), T("Check the spelling, or leave the barangay out to count all of them.", "Tingnan ang spelling, o huwag nang banggitin ang barangay para mabilang ang lahat.")];
    } else {
      out.text = T(`I can't tell you about ${extra.future}: it hasn't happened yet, and my records stop at ${longDate(ctx.today)}.`, `Hindi ko masasabi ang tungkol sa ${extra.future}${PO}: hindi pa iyon nangyayari, at hanggang ${longDate(ctx.today)} lang ang records ko.`);
      out.lines = [T("Ask about this month or an earlier one, for example “How much did we collect last month?” For what is coming, ask “What is due in the next 7 days?”", "Magtanong tungkol sa buwang ito o sa mas nauna, hal. “Magkano ang nakolekta noong nakaraang buwan?” Para sa paparating, itanong ang “Ano ang due sa susunod na 7 araw?”")];
    }
  } else if (kind === "calm") {
    out.text = T("I'm here to help with the loan records whenever you're ready.", `Narito ako para tumulong sa loan records${PO} kapag handa ka na.`);
    out.lines = [T("Try “What should I do today?” or “How many loans are overdue?”", "Subukan ang “Ano ang dapat kong gawin ngayon?” o “Ilan ang overdue?”")];
  } else if (kind === "empty") {
    out.text = T("I didn't get a question. Type what you'd like to know.", `Walang tanong na natanggap${PO}. I-type ang gusto mong malaman.`);
    out.lines = [T("For example: “How many loans are overdue?” or “Who should I visit first?”", "Halimbawa: “Ilan ang overdue?” o “Sino ang dapat kong unahing bisitahin?”")];
  } else {
    out.text = T("That's outside what I can help with. I answer questions about the Dagdag Puhunan loans: overdue accounts, collections, releases, repayment, applications, borrowers and reports.",
      `Labas iyan sa matutulungan ko${PO}. Sumasagot ako tungkol sa mga loan ng Dagdag Puhunan: overdue, koleksyon, mga nailabas na loan, repayment, application, borrower at report.`);
    out.lines = [T("Try “What should I do today?” or “How many loans are overdue?”", "Subukan ang “Ano ang dapat kong gawin ngayon?” o “Ilan ang overdue?”")];
  }
  out.followups = [T("What should I do today?", "Ano ang dapat kong gawin ngayon?"), "help"];
  return out;
}

// ── the optional local language model (Ollama): what is sent and what is accepted ──
/** The prompt asks only for a question type; no record is sent. */
function intentPrompt(message) {
  return [
    { role: "system", content: "You route questions for a loan-programme assistant. Reply with JSON only: {\"intent\": one of " + JSON.stringify(INTENTS) +
      " or \"unsure\"}. Do not answer the question. Questions may be in Filipino, English or Taglish." },
    { role: "user", content: String(message).slice(0, 400) },
  ];
}
function parseIntent(reply) {
  try {
    const m = String(reply).match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : reply);
    return INTENTS.includes(j.intent) ? j.intent : null;
  } catch { return null; }
}
function rephrasePrompt(text) {
  return [
    { role: "system", content: "Rewrite this reply from a loan-programme assistant so it reads naturally for a city government officer. Keep the language it is written in (English, or Filipino/Taglish with system terms in English). Keep every number, peso amount, date, name and reference exactly as written. Do not add facts. One or two sentences." },
    { role: "user", content: text },
  ];
}
/**
 * R2: the few facts the start screen shows, counted by the same code as the answers they open
 * (each carries the question that opens it). Only what this role may act on is listed.
 */
function todayFacts(ctx) {
  const can = ctx.can || (() => true), today = ctx.today, apps = ctx.apps || [], out = [];
  const s = REPORTING.snapshot(ctx.loans || [], today);
  out.push({ key: "overdue", n: s.overdue.count, text: `${s.overdue.count} overdue`, ask: "How many loans are overdue?" });
  if (can("app.approve")) { const n = apps.filter((a) => a.status === "Under CI").length; out.push({ key: "decision", n, text: `${n} waiting for your decision`, ask: "What needs my decision?" }); }
  if (can("app.verify")) { const n = apps.filter((a) => ["Pending", "Under Verification"].includes(a.status)).length; out.push({ key: "verify", n, text: `${n} to check`, ask: "Pending verification" }); }
  if (can("payment.record")) {
    const to = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
    const n = (ctx.accounts || []).filter((a) => a.status !== "Closed" && a.balance > 0 && a.dueDate && a.dueDate >= today && a.dueDate <= to).length;
    out.push({ key: "due", n, text: `${n} due this week`, ask: "Who is due this week?" });
  }
  if (!can("app.approve") && !can("payment.record")) out.push({ key: "rate", n: s.repaymentRate, text: `${pct(s.repaymentRate)} repaid`, ask: "What is our repayment rate?" });
  return out.slice(0, 3);
}
/** A rewrite is used only if it keeps every number of the original and adds none. */
function guardRephrase(original, rewritten) {
  const nums = (s) => (String(s).match(/₱?\d[\d,]*(\.\d+)?%?/g) || []).map((x) => x.replace(/[₱,]/g, "")).sort();
  if (!rewritten || rewritten.length > original.length * 2 + 80) return original;
  if (/@|https?:|www\./i.test(rewritten) && !/@|https?:|www\./i.test(original)) return original;   // G1: a rewrite adds no address or link
  const a = nums(original), b = nums(rewritten);
  return a.length === b.length && a.every((x, i) => x === b[i]) ? rewritten.trim() : original;
}

module.exports = { TRAINING, INTENTS, INTENT_HELP, INTENT_HELP_FIL, guardCheck, GUARD_LOG, screenOut, detectLang, replyLang, FOLLOWUPS_EN, FOLLOWUPS_FIL, train, classify, slotsOf, fixWords, searchHelp, eventSummary, answer, todayFacts, intentPrompt, parseIntent, rephrasePrompt, guardRephrase, root, features, getModel, warmModel, trainSteps, MODEL_CHOICE, HELP_QA, BANK, setHelpMinCover };
