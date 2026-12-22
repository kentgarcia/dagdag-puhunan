"use strict";
/**
 * R9: the co-maker or trusted contact of an application, and what checking them in Credit Investigation says.
 *
 * Nothing here approves, rejects, prices or penalises anyone. The rating is a flag shown beside the score; the weighted
 * score is not changed by it. Wording never suggests that a co-maker must repay the loan: the City has not decided that
 * (D-G), so the screens say "reference only".
 *
 * The same block sits in src/dagdagpuhunan-system.jsx; tests/contacts.test.js fails if the two copies differ.
 * It uses nameScore and LIMITS (verify.js) and, from creditHistory.js, chDigits, chText, chDay, chIdentity, personMatch
 * and creditHistory, which the front end already holds at that point.
 */
const { nameScore, LIMITS } = require("./verify");
const { chDigits, chText, chDay, chIdentity, personMatch, creditHistory } = require("./creditHistory");

// <application-contacts>
// R9 (21 Dec): one co-maker and one trusted contact at most on an application, named with their consent, then
// checked by the Coop Officer in Credit Investigation. The effect rating is a visible flag; it is not folded into the
// weighted score. The limits below (three attempts, two open loans vouched for) are defaults for the City to confirm (D-G).
const CONTACT_MAX_ATTEMPTS = 3;      // tries to reach the person, then they count as unreachable
const CONTACT_VOUCH_LIMIT = 2;       // open loans one person may already vouch for
const CONTACT_ROLES = Object.freeze({
  comaker:         Object.freeze({ en: "Co-maker",        fil: "Kasamang magpapatunay" }),
  trusted_contact: Object.freeze({ en: "Trusted contact", fil: "Taong mapagkakatiwalaan" }),
});
const CONTACT_CONSENT = Object.freeze({
  signed_paper:         Object.freeze({ en: "Signed paper",                                   fil: "Pirmadong papel" }),
  in_person:            Object.freeze({ en: "Agreed in person, officer present",              fil: "Pumayag nang personal, kasama ang officer" }),
  declared_by_borrower: Object.freeze({ en: "Declared by the borrower, not yet confirmed",    fil: "Sinabi ng borrower, hindi pa kumpirmado" }),
});
const CONTACT_NOTE = Object.freeze({
  en: "A reference only. The City has not decided whether a co-maker is responsible for repayment, so nothing here asks this person to pay.",
  fil: "Sanggunian lamang. Hindi pa nagpapasya ang Lungsod kung may pananagutan sa pagbabayad ang co-maker, kaya walang hinihiling na bayad sa taong ito.",
});
const CONTACT_EFFECTS = Object.freeze({
  strengthens: Object.freeze({ tone: "green", rank: 0, en: "Strengthens",           fil: "Nagpapalakas",            means: "Reached, independent, in good standing and willing." }),
  neutral:     Object.freeze({ tone: "grey",  rank: 1, en: "Neutral",               fil: "Walang epekto",           means: "A trusted contact only, or nothing notable." }),
  weakens:     Object.freeze({ tone: "amber", rank: 2, en: "Weakens",               fil: "Nagpapahina",             means: "A concern, for example the person's own loan is overdue." }),
  blocks:      Object.freeze({ tone: "red",   rank: 3, en: "Blocks until resolved", fil: "Hadlang hanggang maayos", means: "Not reached after three attempts, or not independent of the borrower: replace the person." }),
});
const CONTACT_HOW = Object.freeze({ call: "Call", visit: "Visit", message: "Message" });

const ctS = (v) => String(v == null ? "" : v).trim().replace(/\s+/g, " ");
const ctBool = (v) => (v === true || v === false ? v : null);
const ctFail = (error) => ({ ok: false, error });

/** What is typed when a person is named. → { ok, value } or { ok: false, error }. today: "YYYY-MM-DD". */
function checkContact(raw, today) {
  const r = raw || {};
  const role = ctS(r.role);
  if (!CONTACT_ROLES[role]) return ctFail("Choose co-maker or trusted contact.");
  const name = ctS(r.name);
  if (name.length < 3 || name.length > 120) return ctFail("Enter the person's full name.");
  const relationship = ctS(r.relationship);
  if (relationship.length < 2 || relationship.length > 60) return ctFail("Say how the person is related to the borrower, or how they know each other.");
  const digits = chDigits(r.phone);
  if (digits.length !== 10) return ctFail("Enter the person's mobile number, for example 0917 123 4567.");
  const barangay = ctS(r.barangay);
  if (barangay.length < 2 || barangay.length > 80) return ctFail("Enter the person's barangay.");
  const address = ctS(r.address), occupation = ctS(r.occupation);
  if (address.length > 200) return ctFail("Keep the address to 200 characters.");
  if (occupation.length > 80) return ctFail("Keep the occupation to 80 characters.");
  let monthlyIncome = null;
  if (ctS(r.monthlyIncome) !== "") {
    if (role !== "comaker") return ctFail("Income is asked of a co-maker only.");
    const n = Number(String(r.monthlyIncome).replace(/,/g, ""));
    if (!Number.isFinite(n) || n < 0 || n > 1000000) return ctFail("Enter the monthly income as a number, or leave it blank.");
    monthlyIncome = Math.round(n * 100) / 100;
  }
  if (r.consent !== true) return ctFail("Record that the person agreed to be named. A third person's details are kept only with their consent.");
  const consentHow = ctS(r.consentHow);
  if (!CONTACT_CONSENT[consentHow]) return ctFail("Say how the person's consent was given.");
  const consentOn = ctS(r.consentOn) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(consentOn) || Number.isNaN(Date.parse(consentOn))) return ctFail("Enter the date the person agreed.");
  if (consentOn > today) return ctFail("The consent date cannot be in the future.");
  return { ok: true, value: { role, name, relationship, phone: "0" + digits, barangay, address, occupation, monthlyIncome, consentHow, consentOn } };
}

/** Why the person may not be independent of the borrower. app: the application (with forms.assessment when there is one). → [{ key, text }] */
function contactIndependence(contact, app) {
  const flags = [], a = app || {}, f = (a.forms && a.forms.assessment) || {}, sp = f.spouse || {};
  const phone = chDigits(contact.phone);
  const joined = (...p) => p.map(ctS).filter(Boolean).join(" ");
  if (phone && (phone === chDigits(a.contact) || phone === chDigits(f.contact))) flags.push({ key: "same_phone", text: "Has the same mobile number as the applicant." });
  if (phone && phone === chDigits(sp.contact)) flags.push({ key: "spouse_phone", text: "Has the same mobile number as the applicant's spouse." });
  // The same house, not the same street: equal after dropping punctuation, or one contains the other and carries a house number.
  const plain = (v) => chText(v).replace(/[^a-z0-9\u00f1 ]/g, " ").replace(/\s+/g, " ").trim();
  const mine = plain(joined(a.houseNo, a.street, a.subdivision) || a.address || f.address), theirs = plain(contact.address);
  const shorter = mine.length <= theirs.length ? mine : theirs, longer = shorter === mine ? theirs : mine;
  if (shorter.length >= 8 && (shorter === longer || (/\d/.test(shorter) && longer.includes(shorter)))) flags.push({ key: "same_address", text: "Lives at the same address as the applicant." });
  const spouse = joined(sp.firstName, sp.middleName, sp.lastName);
  if (spouse && nameScore(contact.name, spouse) >= LIMITS.nameLike) flags.push({ key: "spouse", text: "Is named as the applicant's spouse on the form." });
  for (const c of Array.isArray(f.children) ? f.children : []) {
    const n = typeof c === "string" ? c : joined(c && c.firstName, c && c.lastName) || ctS(c && c.name);
    if (n && nameScore(contact.name, n) >= LIMITS.nameLike) { flags.push({ key: "child", text: "Is named as the applicant's child on the form." }); break; }
  }
  if (a.name && nameScore(contact.name, a.name) >= LIMITS.nameSame) flags.push({ key: "same_person", text: "Has the same name as the applicant." });
  return flags;
}

/**
 * The person's own standing in the program. ctx: { ownRef, apps, loans (each with its schedule), contacts (every contact row:
 * { applicationRef, role, name, phone }), today, limit }. → { loans: [ref], maybe: [ref], record, overdueNow, hasOpen, vouchingFor: [ref], atLimit }.
 */
function contactObligations(contact, ctx) {
  const me = { name: contact.name, contact: contact.phone, barangay: contact.barangay, email: "", birthDate: "", borrowerId: null, borrowerUserId: null };
  const apps = ctx.apps || [], own = [], maybe = [];
  for (const loan of ctx.loans || []) {
    if (!loan || loan.ref === ctx.ownRef) continue;
    const a = apps.find((x) => x.ref === loan.ref);
    if (!a) continue;
    const m = personMatch(me, chIdentity(a));
    if (m) (m.level === "possible" ? maybe : own).push(loan);
  }
  const record = creditHistory(own, ctx.today);
  const open = (l) => l.status !== "Closed" && Number(l.balance) > 0;
  const phone = chDigits(contact.phone), vouching = [];
  for (const c of ctx.contacts || []) {
    if (!c || c.applicationRef === ctx.ownRef || c.role !== "comaker" || !phone || chDigits(c.phone) !== phone || nameScore(c.name, contact.name) < LIMITS.nameLike) continue;
    const loan = (ctx.loans || []).find((l) => l.ref === c.applicationRef);
    if (loan && open(loan) && !vouching.includes(c.applicationRef)) vouching.push(c.applicationRef);
  }
  const limit = ctx.limit || CONTACT_VOUCH_LIMIT;
  return { loans: own.map((l) => l.ref), maybe: maybe.map((l) => l.ref), record, overdueNow: record.overdueNow || 0, hasOpen: own.some(open), vouchingFor: vouching, atLimit: vouching.length >= limit, limit };
}

const ctAttempts = (check) => (check && Array.isArray(check.attempts) ? check.attempts : []);
const ctReached = (check) => ctAttempts(check).some((x) => x && x.reached === true);

/** What still has to be done before a rating can be chosen. → [text] */
function contactMissing(contact, check) {
  const c = check || {}, left = [];
  if (!ctReached(c) && ctAttempts(c).length < CONTACT_MAX_ATTEMPTS) left.push("Reach the person (up to three tries, each logged)");
  if (c.knowsBorrower == null) left.push("Does the person know the borrower and the loan?");
  if (c.willing == null) left.push("Is the person willing to vouch?");
  if (contact.role === "comaker" && c.capacitySeen == null) left.push("Was proof of the co-maker's income seen?");
  if (c.conflict == null || ctS(c.conflict) === "") left.push("Any relation to program staff declared? (write \"none\" if not)");
  if (contact.consentHow === "declared_by_borrower" && c.consentConfirmed !== true) left.push("Confirm with the person that they agreed to be named");
  return left;
}

/** The effect the system would suggest, and the reasons, from the officer's answers and the automatic lookups. → { suggested, reasons: [{ effect, text }] } */
function suggestEffect(contact, check, flags, ob) {
  const c = check || {}, reasons = [], push = (effect, text) => reasons.push({ effect, text });
  const att = ctAttempts(c);
  if (att.length >= CONTACT_MAX_ATTEMPTS && !ctReached(c)) push("blocks", `Not reached after ${CONTACT_MAX_ATTEMPTS} tries.`);
  for (const f of flags || []) push("blocks", `${f.text} Not independent of the borrower.`);
  if (ob && ob.overdueNow > 0) push("weakens", "The person's own loan is overdue now.");
  if (ob && ob.record && ob.record.label === "repeated") push("weakens", "The person's own repayment record shows repeated lateness.");
  if (ob && ob.atLimit) push("weakens", `Already vouching for ${ob.vouchingFor.length} open loans (limit ${ob.limit}).`);
  if (c.willing === false) push("weakens", "Not willing to vouch.");
  if (c.knowsBorrower === false) push("weakens", "Does not know the borrower.");
  if (c.conflict != null && !/^(none|wala|n\/a|no)\.?$/i.test(ctS(c.conflict)) && ctS(c.conflict) !== "") push("weakens", "Declared a relation to program staff.");
  const bad = reasons.length > 0;
  const good = ctReached(c) && !bad && c.knowsBorrower === true && c.willing === true && (contact.role !== "comaker" || c.capacitySeen === true)
    && (contact.consentHow !== "declared_by_borrower" || c.consentConfirmed === true);
  let suggested = "neutral";
  if (reasons.some((x) => x.effect === "blocks")) suggested = "blocks";
  else if (bad) suggested = "weakens";
  else if (good && contact.role === "comaker") suggested = "strengthens";
  if (good) push(contact.role === "comaker" ? "strengthens" : "neutral", contact.role === "comaker" ? "Reached, independent, willing, and income proof seen." : "A trusted contact only: reached and willing, which is a reference.");
  return { suggested, reasons };
}

/** What the officer saves for one person. contact: the saved person. → { ok, value } or { ok: false, error } */
function checkContactCheck(raw, contact, today) {
  const r = raw || {};
  const att = Array.isArray(r.attempts) ? r.attempts : null;
  if (!att) return ctFail("Log the tries to reach the person as a list.");
  if (att.length > CONTACT_MAX_ATTEMPTS) return ctFail(`Log at most ${CONTACT_MAX_ATTEMPTS} tries to reach the person.`);
  const attempts = [];
  for (const x of att) {
    const on = ctS(x && x.on) || today, how = ctS(x && x.how), note = ctS(x && x.note);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on))) return ctFail("Enter the date of each try.");
    if (on > today) return ctFail("A try cannot be dated in the future.");
    if (!CONTACT_HOW[how]) return ctFail("Say how each try was made: call, visit or message.");
    if (note.length > 200) return ctFail("Keep each note to 200 characters.");
    attempts.push({ on, how, reached: x.reached === true, note });
  }
  const conflict = r.conflict == null ? null : ctS(r.conflict), standing = ctS(r.standing), effectNote = ctS(r.effectNote);
  if ((conflict || "").length > 200 || standing.length > 200) return ctFail("Keep each answer to 200 characters.");
  if (effectNote.length > 300) return ctFail("Keep the reason to 300 characters.");
  const effect = r.effect == null || r.effect === "" ? null : ctS(r.effect);
  const suggested = r.suggested == null || r.suggested === "" ? null : ctS(r.suggested);
  if (effect != null && !CONTACT_EFFECTS[effect]) return ctFail("Choose one of the four effects.");
  if (suggested != null && !CONTACT_EFFECTS[suggested]) return ctFail("The suggested effect is not one of the four.");
  const value = { attempts, knowsBorrower: ctBool(r.knowsBorrower), willing: ctBool(r.willing), capacitySeen: contact.role === "comaker" ? ctBool(r.capacitySeen) : null,
                  conflict: conflict === "" ? null : conflict, standing, consentConfirmed: ctBool(r.consentConfirmed), effect, effectNote, suggested };
  if (effect != null) {
    const left = contactMissing(contact, value);
    if (left.length) return ctFail(`Finish the checks before choosing an effect: ${left[0]}.`);
    if (suggested != null && effect !== suggested && effectNote.length < 5) return ctFail("Say why you chose a different effect from the one the system suggests (at least 5 characters).");
  }
  return { ok: true, value };
}

/** "References checked: 1 of 2": how far the checks have got on one application. contacts: the application's rows, each with .check. */
function referencesProgress(contacts) {
  const list = (contacts || []).filter(Boolean), done = list.filter((c) => c.check && c.check.effect).length;
  return { total: list.length, done, en: `References checked: ${done} of ${list.length}`, fil: `Nasuri na ang mga sanggunian: ${done} sa ${list.length}` };
}

/** One flag for the CI report and the decision screen: the worst effect among the people named. null when no one is named. */
function contactFlag(contacts) {
  const list = (contacts || []).filter(Boolean);
  if (!list.length) return null;
  const rated = list.filter((c) => c.check && c.check.effect);
  // A concern anywhere decides the flag. Without one, a co-maker who strengthens is not pulled down to "neutral" by a trusted contact, who can be no more than neutral.
  const rank = (e) => CONTACT_EFFECTS[e].rank, concerns = rated.filter((c) => rank(c.check.effect) >= rank("weakens"));
  const worst = concerns.length ? concerns.reduce((w, c) => (rank(c.check.effect) > rank(w) ? c.check.effect : w), concerns[0].check.effect)
    : rated.some((c) => c.check.effect === "strengthens") ? "strengthens" : rated.length ? "neutral" : null;
  const names = rated.map((c) => `${CONTACT_ROLES[c.role].en}: ${CONTACT_EFFECTS[c.check.effect].en}`).join("; ");
  if (!rated.length) return { effect: null, tone: "grey", total: list.length, done: 0, label: "Not yet checked", text: `${list.map((c) => CONTACT_ROLES[c.role].en).join(" and ")} named, not yet checked` };
  return { effect: worst, tone: CONTACT_EFFECTS[worst].tone, total: list.length, done: rated.length, label: CONTACT_EFFECTS[worst].en, text: rated.length < list.length ? `${names}; ${list.length - rated.length} not yet checked` : names };
}
/**
 * R9 11.2.7: after release, a released loan whose co-maker has a loan of their own that is late today carries an advisory flag, and the
 * officer is told. It changes no status and asks nothing of the co-maker (D-G). Worked out from the records whenever it is read (there is
 * no scheduler), so it shows on the day the other loan turns late. ctx: { contacts, loans, apps, today }.
 * → [{ ref, name, theirRefs: [ref], daysLate }], one per released loan and co-maker, the longest wait first.
 */
function comakerStanding(ctx) {
  const c = ctx || {}, out = [];
  const open = (l) => l && l.status !== "Closed" && Number(l.balance) > 0;
  for (const contact of c.contacts || []) {
    if (!contact || contact.role !== "comaker") continue;
    const loan = (c.loans || []).find((l) => l && l.ref === contact.applicationRef);
    if (!open(loan)) continue;
    const ob = contactObligations(contact, { ownRef: contact.applicationRef, apps: c.apps, loans: c.loans, contacts: c.contacts, today: c.today });
    const late = ob.record && Array.isArray(ob.record.loans) ? ob.record.loans.filter((l) => l.outcome === "overdue") : [];
    if (late.length) out.push({ ref: contact.applicationRef, name: contact.name, theirRefs: late.map((l) => l.ref), daysLate: late.reduce((m, l) => Math.max(m, l.maxDaysLate || 0), 0) });
  }
  return out.sort((a, b) => b.daysLate - a.daysLate || (a.ref < b.ref ? -1 : 1));
}
// </application-contacts>

module.exports = { CONTACT_MAX_ATTEMPTS, CONTACT_VOUCH_LIMIT, CONTACT_ROLES, CONTACT_CONSENT, CONTACT_NOTE, CONTACT_EFFECTS, CONTACT_HOW,
  checkContact, contactIndependence, contactObligations, contactMissing, suggestEffect, checkContactCheck, referencesProgress, contactFlag, comakerStanding };
