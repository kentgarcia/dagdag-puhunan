"use strict";
/**
 * R10 · the program's loan terms: no interest, no collateral, the late-payment rule.
 *
 * The code between the two markers is copied verbatim into the front end
 * (src/dagdagpuhunan-system.jsx); backend/tests/programTerms.test.js fails if the two differ.
 * Edit both together. The API uses it for the loan-released email and for the tests that pin
 * the penalty rule.
 */
// <program-terms>
// R10 (21 Dec): the program's loan terms, in one place. Every screen, message and calculation that
// says or uses "no interest", "no collateral" or the late-payment rule reads this object. The same
// block sits in backend/src/lib/programTerms.js; tests keep the two copies identical.
//
// Owner decisions (docs/IMPROVEMENT_SPEC.md, section 2):
//  - D-I, the late-payment rule: 2% a week on the unpaid part of each missed instalment, no grace days,
//    no cap yet. graceDays and capPct are honoured by penaltyAmount() below, so the sentence shown
//    to applicants and the amount computed cannot differ. Proposed for the City to confirm: a cap of
//    20% of the instalment, and waivers by the LGU Admin only, with a reason (not applied: see R8).
//  - D-H, the policy basis for zero interest and no collateral: the City has not yet given the
//    ordinance or guideline number and date. basis stays null and the explainer says so. Nothing
//    is cited that is not here, and nothing here is invented.
const PROGRAM_TERMS = Object.freeze({
  interestRatePct: 0,
  collateral: "none",
  serviceFeePesos: 0,
  penalty: Object.freeze({ ratePerWeekPct: 2, graceDays: 0, capPct: null }),
  basis: Object.freeze({ reference: null, effectiveDate: null }),
});

const ptPick = (lang, en, fil) => (lang === "fil" ? fil : en);
const ptRound2 = (n) => Math.round(n * 100) / 100;

/** Weeks of penalty for an instalment `daysLate` days past its due date (a week starts the day after). */
function penaltyWeeks(daysLate, terms = PROGRAM_TERMS) {
  const over = Math.floor(Number(daysLate) || 0) - terms.penalty.graceDays;
  return over > 0 ? Math.ceil(over / 7) : 0;
}
/** The penalty, in pesos, on `unpaid` pesos of one instalment that is `daysLate` days late. */
function penaltyAmount(unpaid, daysLate, terms = PROGRAM_TERMS) {
  const p = terms.penalty, base = Number(unpaid) || 0;
  const raw = ptRound2(base * (p.ratePerWeekPct / 100) * penaltyWeeks(daysLate, terms));
  return p.capPct == null ? raw : Math.min(raw, ptRound2(base * (p.capPct / 100)));
}

/** The late-payment rule in words: what an applicant is shown before agreeing. */
function penaltySentence(lang, terms = PROGRAM_TERMS) {
  const p = terms.penalty, r = p.ratePerWeekPct, g = p.graceDays;
  const days = g > 0
    ? ptPick(lang, ` There is a ${g}-day grace period after the due date. After it, a week is counted from the next day, so one day past the grace period counts as one week.`,
                   ` May ${g} araw na palugit pagkatapos ng takdang petsa. Pagkatapos nito, bibilangin ang linggo mula sa susunod na araw, kaya ang isang araw na lampas sa palugit ay isang linggo.`)
    : ptPick(lang, " A week is counted from the day after the due date, so one day late counts as one week.",
                   " Bibilangin ang linggo mula sa araw pagkatapos ng takdang petsa, kaya ang isang araw na huli ay bibilangin na isang linggo.");
  const cap = p.capPct == null ? "" : ptPick(lang, ` The penalty on one instalment will not go above ${p.capPct}% of its unpaid part.`,
                                                    ` Ang multa sa isang hulog ay hindi lalampas sa ${p.capPct}% ng hindi pa nababayarang bahagi nito.`);
  return ptPick(lang,
    `If an instalment is not paid by its due date, a penalty of ${r}% of the unpaid part of that instalment is added for each week it stays unpaid.${days}${cap} The penalty is never charged on the remaining balance and is not compounded.`,
    `Kapag hindi nabayaran ang isang hulog pagsapit ng takdang petsa, magdaragdag ng multang ${r}% ng hindi pa nababayarang bahagi ng hulog na iyon para sa bawat linggong hindi pa ito bayad.${days}${cap} Hindi ito ipinapataw sa natitirang balanse at hindi ito pinapatungan ng panibagong multa.`);
}
/** One line for a penalty entry: "2% per week on 2 missed instalments (3 weeks overdue in all)". */
const penaltyReasonText = (instalments, weeks, terms = PROGRAM_TERMS) =>
  `${terms.penalty.ratePerWeekPct}% per week on ${instalments} missed instalment${instalments === 1 ? "" : "s"} (${weeks} week${weeks === 1 ? "" : "s"} overdue in all)`;

const termsText = {
  /** "0%" */
  interestPct: (terms = PROGRAM_TERMS) => `${terms.interestRatePct}%`,
  /** Under the figure on a tile: "Zero interest" */
  interestSub: (lang) => ptPick(lang, "Zero interest", "Walang interes"),
  /** A table value: "0% · walang interes (zero interest)" */
  interestRow: () => `${PROGRAM_TERMS.interestRatePct}% · walang interes (zero interest)`,
  collateralRow: () => "Walang kolateral (no collateral required)",
  /** "no interest" inside a label. */
  noInterest: (lang) => ptPick(lang, "no interest", "walang interes"),
  /** For planning: "Zero interest." */
  zeroInterestDot: (lang) => ptPick(lang, "Zero interest.", "Walang interes."),
  /** Notices about a re-planned schedule: "Same total, still zero interest." */
  stillZero: (lang) => ptPick(lang, "Same total, still zero interest.", "Pareho ang kabuuan, walang interes pa rin."),
  /** Under a schedule or on a receipt. */
  chargesLine: (lang) => ptPick(lang,
    `Interest ₱${PROGRAM_TERMS.interestRatePct.toFixed(2)} (${PROGRAM_TERMS.interestRatePct}%, program policy) · Collateral: none required`,
    `Interes ₱${PROGRAM_TERMS.interestRatePct.toFixed(2)} (${PROGRAM_TERMS.interestRatePct}%, patakaran ng programa) · Kolateral: wala`),
  /** The "Why zero?" explainer, as data. pending: the policy reference is not yet given. */
  whyZero(lang, { loanMin, loanMax } = {}, terms = PROGRAM_TERMS) {
    const peso = (n) => `₱${Number(n).toLocaleString("en-PH")}`;
    const ref = terms.basis.reference;
    return {
      title: ptPick(lang, "Why is there no interest and no collateral?", "Bakit walang interes at walang kolateral?"),
      headline: { value: termsText.interestPct(terms), label: ptPick(lang, "interest, and no collateral", "interes, at walang kolateral") },
      pending: ref ? null : ptPick(lang,
        "The City has not yet given the official policy reference for this, so the wording below is the program's own explanation. The City will confirm it.",
        "Hindi pa naibibigay ng Lungsod ang opisyal na batayan ng patakarang ito, kaya ang pananalita sa ibaba ay paliwanag ng programa mismo. Kukumpirmahin ito ng Lungsod."),
      reference: ref ? `${ref}${terms.basis.effectiveDate ? ` (${terms.basis.effectiveDate})` : ""}` : null,
      blocks: [
        { id: "pay", heading: ptPick(lang, "What you pay", "Ano ang babayaran mo"), body: [
          ptPick(lang, "You pay back the amount you borrowed, in monthly instalments, and nothing more. There is no interest and no service fee. The only extra charge is a penalty when an instalment is paid late.",
                       "Babayaran mo ang halagang inutang mo, sa buwanang hulog, at wala nang iba. Walang interes at walang service fee. Ang tanging dagdag na singil ay ang multa kapag nahuli ang isang hulog."),
          penaltySentence(lang, terms)] },
        { id: "interest", heading: ptPick(lang, "Why there is no interest", "Bakit walang interes"), body: [
          ptPick(lang, "Dagdag Puhunan is a program of the City Government of San Pedro. It lends public funds to qualified San Pedro micro and small businesses so they can add to their capital and grow. The City is not a bank, and the program does not earn from the loan.",
                       "Ang Dagdag Puhunan ay programa ng Pamahalaang Lungsod ng San Pedro. Nagpapautang ito ng pondo ng publiko sa mga kwalipikadong maliliit na negosyo sa San Pedro upang madagdagan ang kanilang puhunan at makapagpalago. Hindi bangko ang Lungsod, at hindi kumikita ang programa sa utang.")] },
        { id: "collateral", heading: ptPick(lang, "Why there is no collateral, and what protects the loan instead", "Bakit walang kolateral, at ano ang nagpoprotekta sa pautang"), body: [
          ptPick(lang, "You do not have to pledge property, land or equipment. Instead the program relies on three things:",
                       "Hindi mo kailangang isangla ang ari-arian, lupa o kagamitan. Sa halip, umaasa ang programa sa tatlong bagay:"),
          ptPick(lang, "• Checking who qualifies. Your papers are verified, and your business is visited and assessed (credit investigation) before anyone decides.",
                       "• Pagsusuri kung sino ang kwalipikado. Sinusuri ang iyong mga papeles, at binibisita at tinataya ang negosyo mo (credit investigation) bago magdesisyon."),
          ptPick(lang, `• Small loans. ${peso(loanMin ?? 2000)} to ${peso(loanMax ?? 50000)}, so repayments stay small and manageable.`,
                       `• Maliliit na pautang. ${peso(loanMin ?? 2000)} hanggang ${peso(loanMax ?? 50000)}, para manatiling maliit at kayang bayaran ang mga hulog.`),
          ptPick(lang, "• Follow-up after release. Monthly sales are recorded in the notebook (Kuwaderno), the repayment watch (Bantay-Bayad) flags accounts at risk, and the cooperative officer follows up any late payment.",
                       "• Pagsubaybay pagkatapos ilabas ang pera. Itinatala ang buwanang benta sa kuwaderno (Kuwaderno), ang Bantay-Bayad ang nagbabala sa mga account na nanganganib, at ang opisyal ng kooperatiba ang tumututok sa anumang huling bayad.")] },
        { id: "late", heading: ptPick(lang, "If you cannot pay on time", "Kung hindi ka makakabayad sa oras"), body: [
          ptPick(lang, "Tell your Coop Officer as early as you can, ideally before the due date, so the office can follow up with you. A late instalment carries the penalty described above.",
                       "Sabihin sa iyong Coop Officer sa lalong madaling panahon, mas mabuti bago ang takdang petsa, para makausap ka ng opisina. Ang hulog na nahuli ay may multang inilarawan sa itaas.")] },
      ],
    };
  },
  /** Credit Investigation: how a loan with no collateral is secured, and why the score has no collateral criterion. */
  noCollateralPanel({ loanMin, loanMax } = {}) {
    const peso = (n) => `₱${Number(n).toLocaleString("en-PH")}`;
    return {
      title: "No collateral: how this loan is secured instead",
      items: [
        "The application is verified (documents and eligibility) before a credit investigation is opened.",
        "This investigation visits the business and the home and rates Financial Capacity, Character and Business Viability.",
        `Loan size is limited to ${peso(loanMin ?? 2000)} to ${peso(loanMax ?? 50000)}.`,
        "After release, monthly sales are recorded (Kuwaderno), Bantay-Bayad flags accounts at risk, and the officer follows up late payments.",
      ],
      scoreNote: "The score has no collateral criterion because the program takes none. Business Viability (25%) takes its place: it measures the repayment evidence a lender would otherwise seek collateral to secure.",
    };
  },
};
// </program-terms>

module.exports = { PROGRAM_TERMS, termsText, penaltyAmount, penaltyWeeks, penaltySentence, penaltyReasonText };
