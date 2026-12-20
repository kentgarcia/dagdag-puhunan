"use strict";
/**
 * ISO/IEC 25010 evaluation kit (P6 light).
 *
 * Items are grouped under the 2023 edition's product quality characteristics
 * (the 2011 name in brackets where it changed). They are a ready-to-use draft:
 * if the team's adviser approved a specific questionnaire, replace the wording
 * here and in work.jsx (EVAL_ITEMS) — the codes, statistics and screens stay.
 * Maintainability is left out on purpose: it is rated by IT experts on the
 * source code, not by end users of the screens.
 *
 * The 5-point scale and its verbal interpretation follow the usual
 * equal-interval bands (width 0.80). Change SCALE to match the paper if its
 * bands or labels differ.
 */

const EVAL_ITEMS = [
  { code: "FS1", characteristic: "Functional suitability", text: "The system has the functions I need for my work in the loan programme." },
  { code: "FS2", characteristic: "Functional suitability", text: "Amounts, balances and schedules shown by the system are correct." },
  { code: "FS3", characteristic: "Functional suitability", text: "I can finish my tasks in the system without extra steps outside it." },
  { code: "PE1", characteristic: "Performance efficiency", text: "Pages and records open quickly." },
  { code: "PE2", characteristic: "Performance efficiency", text: "Saving, searching and reports respond in an acceptable time." },
  { code: "PE3", characteristic: "Performance efficiency", text: "The system runs well on the device I normally use." },
  { code: "CO1", characteristic: "Compatibility", text: "The system works with the other tools I use (browser, printer, email, PDF)." },
  { code: "CO2", characteristic: "Compatibility", text: "Files exported from the system open correctly in other programs." },
  { code: "IC1", characteristic: "Interaction capability (usability)", text: "It is easy to learn how to use the system." },
  { code: "IC2", characteristic: "Interaction capability (usability)", text: "Screens, labels and messages are clear, in Filipino or English." },
  { code: "IC3", characteristic: "Interaction capability (usability)", text: "When I make a mistake, the system helps me notice and correct it." },
  { code: "IC4", characteristic: "Interaction capability (usability)", text: "Text is readable and buttons are easy to use, including on a phone." },
  { code: "RE1", characteristic: "Reliability", text: "The system works without errors or crashes." },
  { code: "RE2", characteristic: "Reliability", text: "Records I save are kept and not lost." },
  { code: "RE3", characteristic: "Reliability", text: "When something fails, the system tells me what happened and what to do." },
  { code: "SE1", characteristic: "Security", text: "Only the right people can see and change each record." },
  { code: "SE2", characteristic: "Security", text: "Sign-in and passwords protect my account." },
  { code: "SE3", characteristic: "Security", text: "The system keeps a record of who did what." },
  { code: "FL1", characteristic: "Flexibility (portability)", text: "The system can be used on different devices and browsers." },
  { code: "FL2", characteristic: "Flexibility (portability)", text: "The system can follow changes in the programme's rules and settings." },
  { code: "SA1", characteristic: "Safety", text: "The system prevents actions that could harm a borrower, such as wrong amounts or unauthorized changes." },
  { code: "SA2", characteristic: "Safety", text: "Important actions ask for a confirmation or a reason before they take effect." },
];

const SCALE = [
  { min: 4.21, label: "Strongly Agree", quality: "Excellent" },
  { min: 3.41, label: "Agree", quality: "Very Good" },
  { min: 2.61, label: "Neutral", quality: "Good" },
  { min: 1.81, label: "Disagree", quality: "Fair" },
  { min: 1.0, label: "Strongly Disagree", quality: "Poor" },
];

const round2 = (n) => Math.round(n * 100) / 100;
const interpret = (mean) => {
  if (!(mean >= 1)) return null;
  const s = SCALE.find((b) => round2(mean) >= b.min) || SCALE[SCALE.length - 1];
  return `${s.label} (${s.quality})`;
};

/** Mean, sample standard deviation and interpretation of a list of 1–5 scores. */
function describe(scores) {
  const n = scores.length;
  if (!n) return { n: 0, mean: null, sd: null, interpretation: null };
  const mean = scores.reduce((t, s) => t + s, 0) / n;
  const sd = n > 1 ? Math.sqrt(scores.reduce((t, s) => t + (s - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, mean: round2(mean), sd: round2(sd), interpretation: interpret(mean) };
}

/**
 * rows: [{ user_id, role, item_code, score }]
 * Returns per-characteristic and per-item statistics, by role and overall.
 * Each characteristic's mean pools all its item scores; the overall mean
 * pools every answer (each answer weighs the same).
 */
function summarize(rows) {
  const byCode = Object.fromEntries(EVAL_ITEMS.map((i) => [i.code, i]));
  const valid = (rows || []).filter((r) => byCode[r.item_code] && r.score >= 1 && r.score <= 5);
  const roles = [...new Set(valid.map((r) => r.role))].sort();
  const characteristics = [...new Set(EVAL_ITEMS.map((i) => i.characteristic))];
  const pick = (f) => valid.filter(f).map((r) => Number(r.score));
  return {
    respondents: new Set(valid.map((r) => r.user_id)).size,
    respondentsByRole: Object.fromEntries(roles.map((role) => [role, new Set(valid.filter((r) => r.role === role).map((r) => r.user_id)).size])),
    overall: describe(pick(() => true)),
    characteristics: characteristics.map((c) => ({
      characteristic: c,
      ...describe(pick((r) => byCode[r.item_code].characteristic === c)),
      byRole: Object.fromEntries(roles.map((role) => [role, describe(pick((r) => r.role === role && byCode[r.item_code].characteristic === c))])),
    })),
    items: EVAL_ITEMS.map((i) => ({ code: i.code, characteristic: i.characteristic, text: i.text, ...describe(pick((r) => r.item_code === i.code)) })),
    scale: SCALE,
  };
}

module.exports = { EVAL_ITEMS, SCALE, describe, summarize, interpret };
