"use strict";
// R9 · a co-maker or trusted contact: what is recorded, what is checked, and what the effect rating says.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../src/lib/contacts");

const ROOT = path.join(__dirname, "..", "..");
const BLOCK = /\/\/ <application-contacts>[\s\S]*?\/\/ <\/application-contacts>/;
const TODAY = "2026-12-21";
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

const good = (o = {}) => ({ role: "comaker", name: "Ana Lim", relationship: "Aunt", phone: "0917 123 4567", barangay: "Landayan", consent: true, consentHow: "signed_paper", ...o });
const ok = (raw) => { const r = C.checkContact(raw, TODAY); assert.ok(r.ok, r.error); return r.value; };
const bad = (raw, re) => { const r = C.checkContact(raw, TODAY); assert.equal(r.ok, false, JSON.stringify(raw)); if (re) assert.match(r.error, re); };

/** A loan of 3 monthly instalments released on `release`; lateBy[i]: days late (0 on time, null unpaid). */
function loan(ref, release, lateBy, extra = {}) {
  const schedule = lateBy.map((late, i) => { const dueDate = addMonths(release, i + 1);
    return late === null ? { instalment: i + 1, dueDate, amount: 1000, paidAmount: 0, status: "Pending", paidOn: null }
                         : { instalment: i + 1, dueDate, amount: 1000, paidAmount: 1000, status: "Paid", paidOn: addDays(dueDate, late) }; });
  const open = lateBy.some((x) => x === null);
  return { ref, loaned: 1000 * lateBy.length, releasedOn: release, status: open ? "Active" : "Closed", balance: open ? 1000 : 0, schedule, paymentHistory: [], ...extra };
}

test("R9 the front end carries the same contacts code as the API, byte for byte", () => {
  const api = fs.readFileSync(path.join(ROOT, "backend/src/lib/contacts.js"), "utf8").match(BLOCK);
  const ui = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8").match(BLOCK);
  assert.ok(api && ui);
  assert.equal(ui[0], api[0], "edit both copies together");
});

test("R9 naming a person needs their details and their consent", () => {
  const v = ok(good());
  assert.equal(v.phone, "09171234567"); assert.equal(v.consentOn, TODAY); assert.equal(v.monthlyIncome, null);
  assert.equal(ok(good({ phone: "+63 917 123 4567" })).phone, "09171234567");
  assert.equal(ok(good({ monthlyIncome: "12,500.5" })).monthlyIncome, 12500.5);
  bad({ ...good(), consent: false }, /agreed to be named/); bad({ ...good(), consent: undefined }, /agreed to be named/);
  bad(good({ consentHow: "" }), /how the person's consent/); bad(good({ consentHow: "verbal" }), /how the person's consent/);
  bad(good({ role: "guarantor" }), /co-maker or trusted contact/); bad(good({ name: "Al" }), /full name/);
  bad(good({ relationship: "" }), /related/); bad(good({ phone: "12345" }), /mobile number/); bad(good({ barangay: "" }), /barangay/);
  bad(good({ role: "trusted_contact", monthlyIncome: "5000" }), /co-maker only/); bad(good({ monthlyIncome: "abc" }), /number/); bad(good({ monthlyIncome: "-1" }), /number/);
  bad(good({ consentOn: "2026-12-22" }), /future/); bad(good({ consentOn: "tomorrow" }), /date/); ok(good({ consentOn: "2026-12-01" }));
});

test("R9 a person who is not independent of the borrower is flagged", () => {
  const app = { name: "Maria Santos", contact: "0918 000 1111", houseNo: "12", street: "Mabini St", subdivision: "Narra Homes",
    forms: { assessment: { contact: "09180001111", spouse: { firstName: "Jose", lastName: "Santos", contact: "0919 222 3333" }, children: [{ firstName: "Ben", lastName: "Santos" }] } } };
  const keys = (c) => C.contactIndependence({ role: "comaker", name: "Ana Lim", phone: "09171234567", address: "", ...c }, app).map((f) => f.key);
  assert.deepEqual(keys({}), [], "a neighbour with their own phone and address");
  assert.deepEqual(keys({ phone: "0918 000 1111" }), ["same_phone"]);
  assert.deepEqual(keys({ phone: "+63 919 222 3333" }), ["spouse_phone"]);
  assert.ok(keys({ address: "12 Mabini St., Narra Homes" }).includes("same_address"));
  assert.ok(keys({ address: "Mabini St" }).length === 0, "too short to compare");
  assert.deepEqual(keys({ name: "Jose Santos" }), ["spouse"]);
  assert.deepEqual(keys({ name: "Benjamin Santos" }).filter((k) => k === "child"), [], "a different first name is not the child");
  assert.deepEqual(keys({ name: "Ben Santos" }), ["child"]);
  assert.deepEqual(keys({ name: "Maria Santos" }), ["same_person"]);
});

test("R9 the person's own standing: a borrower here, overdue now, or already vouching for too many", () => {
  const apps = [{ ref: "A1", name: "Ana Lim", contact: "09171234567", barangay: "Landayan" }, { ref: "A2", name: "Pedro Cruz", contact: "09990000000", barangay: "Nueva" }, { ref: "A3", name: "Rita Go", contact: "09123456789", barangay: "Nueva" }, { ref: "A4", name: "Sol Dee", contact: "09987654321", barangay: "Nueva" }];
  const me = { role: "comaker", name: "Ana Lim", phone: "09171234567", barangay: "Landayan" };
  const ctx = (o) => ({ ownRef: "NEW", apps, loans: [], contacts: [], today: TODAY, ...o });
  const none = C.contactObligations(me, ctx());
  assert.deepEqual(none.loans, []); assert.equal(none.overdueNow, 0); assert.equal(none.atLimit, false); assert.equal(none.record.label, "none");
  const overdue = C.contactObligations(me, ctx({ loans: [loan("A1", addDays(TODAY, -120), [0, null, null])] }));
  assert.deepEqual(overdue.loans, ["A1"]); assert.equal(overdue.overdueNow, 1); assert.ok(overdue.hasOpen);
  const clean = C.contactObligations(me, ctx({ loans: [loan("A1", addDays(TODAY, -200), [0, 0, 0])] }));
  assert.equal(clean.record.label, "clean"); assert.equal(clean.overdueNow, 0); assert.equal(clean.hasOpen, false);
  // alike name and barangay, nothing else: only a maybe
  const maybe = C.contactObligations({ ...me, phone: "09000000001" }, ctx({ loans: [loan("A1", addDays(TODAY, -100), [0, null, null])] }));
  assert.deepEqual(maybe.loans, []); assert.deepEqual(maybe.maybe, ["A1"]);
  // vouching: this person is the co-maker on two other open loans, not on a closed one, and a trusted contact does not count
  const vouch = (ref, role = "comaker") => ({ applicationRef: ref, role, name: "Ana  Lim", phone: "0917 123 4567" });
  const loans = [loan("A2", addDays(TODAY, -50), [0, null, null]), loan("A3", addDays(TODAY, -50), [0, null, null]), loan("A4", addDays(TODAY, -300), [0, 0, 0])];
  const two = C.contactObligations(me, ctx({ loans, contacts: [vouch("A2"), vouch("A3"), vouch("A4"), vouch("A1", "trusted_contact")] }));
  assert.deepEqual(two.vouchingFor.sort(), ["A2", "A3"]); assert.equal(two.atLimit, true);
  assert.equal(C.contactObligations(me, ctx({ loans, contacts: [vouch("A2")] })).atLimit, false);
  assert.equal(C.contactObligations(me, ctx({ loans, contacts: [vouch("A2"), vouch("A3"), vouch("A4")], limit: 3 })).atLimit, false, "the limit is a setting");
  assert.equal(C.contactObligations(me, ctx({ ownRef: "A2", loans, contacts: [vouch("A2"), vouch("A3")] })).vouchingFor.length, 1, "this application's own row is not counted");
});

const done = (o = {}) => ({ attempts: [{ on: TODAY, how: "call", reached: true, note: "" }], knowsBorrower: true, willing: true, capacitySeen: true, conflict: "none", consentConfirmed: true, ...o });
const person = (o = {}) => ({ role: "comaker", consentHow: "signed_paper", ...o });

test("R9 the effect the system suggests follows the answers and the lookups", () => {
  const S = (c, check, flags = [], ob = null) => C.suggestEffect(c, check, flags, ob);
  assert.equal(S(person(), done()).suggested, "strengthens");
  assert.equal(S(person({ role: "trusted_contact" }), done({ capacitySeen: null })).suggested, "neutral", "a trusted contact alone is a reference, not a strength");
  assert.equal(S(person(), done({ attempts: [1, 2, 3].map(() => ({ on: TODAY, how: "call", reached: false })) })).suggested, "blocks", "three tries, no answer");
  assert.equal(S(person(), done(), [{ key: "same_phone", text: "Has the same mobile number as the applicant." }]).suggested, "blocks", "not independent");
  assert.equal(S(person(), done(), [], { overdueNow: 1, record: { label: "some_late" }, atLimit: false, vouchingFor: [] }).suggested, "weakens");
  assert.equal(S(person(), done(), [], { overdueNow: 0, record: { label: "repeated" }, atLimit: false, vouchingFor: [] }).suggested, "weakens");
  assert.equal(S(person(), done(), [], { overdueNow: 0, record: { label: "clean" }, atLimit: true, vouchingFor: ["X", "Y"], limit: 2 }).suggested, "weakens");
  assert.equal(S(person(), done({ willing: false })).suggested, "weakens"); assert.equal(S(person(), done({ knowsBorrower: false })).suggested, "weakens");
  assert.equal(S(person(), done({ conflict: "Her brother works at the City Treasurer's office" })).suggested, "weakens");
  for (const none of ["none", "None.", "wala", "N/A"]) assert.equal(S(person(), done({ conflict: none })).suggested, "strengthens", none);
  assert.equal(S(person(), done({ capacitySeen: false })).suggested, "neutral", "income proof not seen: nothing to count on");
  assert.equal(S(person({ consentHow: "declared_by_borrower" }), done({ consentConfirmed: false })).suggested, "neutral", "consent not yet confirmed with the person");
  assert.equal(S(person({ consentHow: "declared_by_borrower" }), done()).suggested, "strengthens");
  const worst = S(person(), done({ willing: false }), [{ key: "spouse", text: "Is named as the applicant's spouse on the form." }]);
  assert.equal(worst.suggested, "blocks"); assert.ok(worst.reasons.some((r) => r.effect === "weakens") && worst.reasons.some((r) => r.effect === "blocks"), "every reason is listed");
});

test("R9 the system never suggests 'strengthens' while any concern is listed (300 random answers)", () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const tri = () => { const x = rnd(); return x < 0.2 ? null : x < 0.7; };
  for (let i = 0; i < 300; i++) {
    const check = { attempts: Array.from({ length: Math.floor(rnd() * 4) }, () => ({ on: TODAY, how: "call", reached: rnd() < 0.5 })), knowsBorrower: tri(), willing: tri(), capacitySeen: tri(), conflict: rnd() < 0.5 ? "none" : "a relative on staff", consentConfirmed: tri() };
    const flags = rnd() < 0.2 ? [{ key: "same_phone", text: "x" }] : [];
    const ob = { overdueNow: rnd() < 0.2 ? 1 : 0, record: { label: rnd() < 0.2 ? "repeated" : "clean" }, atLimit: rnd() < 0.2, vouchingFor: [], limit: 2 };
    const r = C.suggestEffect(person({ consentHow: rnd() < 0.5 ? "declared_by_borrower" : "in_person" }), check, flags, ob);
    if (r.suggested === "strengthens") assert.ok(!r.reasons.some((x) => x.effect === "blocks" || x.effect === "weakens"), JSON.stringify([check, flags, ob]));
    assert.ok(["strengthens", "neutral", "weakens", "blocks"].includes(r.suggested));
  }
});

test("R9 what must be done before a rating, and the rule for choosing a different one", () => {
  const p = person();
  assert.equal(C.contactMissing(p, null).length, 5, "co-maker: reach, knows, willing, income proof, staff relation");
  assert.equal(C.contactMissing(person({ role: "trusted_contact" }), null).length, 4);
  assert.equal(C.contactMissing(person({ consentHow: "declared_by_borrower" }), done({ consentConfirmed: null })).length, 1);
  assert.deepEqual(C.contactMissing(p, done()), []);
  assert.deepEqual(C.contactMissing(p, done({ attempts: [1, 2, 3].map(() => ({ on: TODAY, how: "call", reached: false })) })), [], "three tries with no answer is a finished step");
  assert.equal(C.contactMissing(p, done({ attempts: [{ on: TODAY, how: "call", reached: false }] })).length, 1, "one try, no answer: keep trying");
  const save = (raw) => C.checkContactCheck({ ...raw }, p, TODAY);
  assert.ok(save({ attempts: [] }).ok, "a draft can be saved with nothing decided");
  assert.equal(save({ attempts: [1, 2, 3, 4].map(() => ({ on: TODAY, how: "call", reached: false })) }).ok, false);
  assert.match(save({ attempts: [{ on: "2026-12-22", how: "call", reached: true }] }).error, /future/);
  assert.match(save({ attempts: [{ on: TODAY, how: "telepathy", reached: true }] }).error, /call, visit or message/);
  assert.match(save({ ...done(), attempts: [], effect: "strengthens" }).error, /Finish the checks/, "no rating before the checks are done");
  assert.match(save({ ...done(), effect: "great" }).error, /four effects/);
  assert.match(save({ ...done(), effect: "weakens", suggested: "strengthens" }).error, /different effect/, "a different rating needs a reason");
  assert.ok(save({ ...done(), effect: "weakens", suggested: "strengthens", effectNote: "Her shop closed last month" }).ok);
  const r = save({ ...done(), effect: "strengthens", suggested: "strengthens" });
  assert.ok(r.ok); assert.equal(r.value.effect, "strengthens"); assert.equal(r.value.capacitySeen, true);
  assert.equal(C.checkContactCheck({ ...done(), capacitySeen: true }, person({ role: "trusted_contact" }), TODAY).value.capacitySeen, null, "income proof is a co-maker question only");
});

test("R9 'References checked: 1 of 2' and the one flag for the report and the decision screen", () => {
  assert.equal(C.referencesProgress([]).en, "References checked: 0 of 0");
  const a = { role: "comaker", check: { effect: "strengthens" } }, b = { role: "trusted_contact", check: null };
  assert.equal(C.referencesProgress([a, b]).en, "References checked: 1 of 2"); assert.match(C.referencesProgress([a, b]).fil, /1 sa 2/);
  assert.equal(C.contactFlag([]), null); assert.equal(C.contactFlag(null), null);
  const none = C.contactFlag([b]); assert.equal(none.effect, null); assert.equal(none.label, "Not yet checked"); assert.match(none.text, /Trusted contact named, not yet checked/);
  const one = C.contactFlag([a, b]); assert.equal(one.effect, "strengthens"); assert.match(one.text, /Co-maker: Strengthens; 1 not yet checked/);
  const mixed = C.contactFlag([a, { role: "trusted_contact", check: { effect: "weakens" } }]); assert.equal(mixed.effect, "weakens"); assert.equal(mixed.tone, "amber"); assert.equal(mixed.done, 2);
  assert.equal(C.contactFlag([{ role: "comaker", check: { effect: "blocks" } }, a]).effect, "blocks", "the worst one shows");
  const trusted = { role: "trusted_contact", check: { effect: "neutral" } };
  assert.equal(C.contactFlag([a, trusted]).effect, "strengthens", "a trusted contact's neutral does not pull a strengthening co-maker down");
  assert.equal(C.contactFlag([a, trusted]).tone, "green");
  assert.equal(C.contactFlag([trusted]).effect, "neutral", "neutral alone stays neutral");
  assert.equal(C.contactFlag([{ role: "comaker", check: { effect: "neutral" } }, trusted]).effect, "neutral");
  assert.equal(C.contactFlag([trusted, { role: "comaker", check: { effect: "weakens" } }]).effect, "weakens");
});

test("R9 no wording suggests the co-maker must repay (D-G is the City's to decide)", () => {
  const src = fs.readFileSync(path.join(ROOT, "backend/src/lib/contacts.js"), "utf8").match(BLOCK)[0];
  assert.ok(!/guarantor|guarantee\b|co-?signer|collect from|liable\b|liability/i.test(src.replace(/\/\/[^\n]*/g, "")), "no liability words in the strings");
  assert.match(C.CONTACT_NOTE.en, /reference only/i); assert.match(C.CONTACT_NOTE.en, /nothing here asks this person to pay/);
  for (const k of Object.keys(C.CONTACT_EFFECTS)) { assert.ok(C.CONTACT_EFFECTS[k].fil && C.CONTACT_EFFECTS[k].en); }
  for (const k of Object.keys(C.CONTACT_ROLES)) { assert.ok(C.CONTACT_ROLES[k].fil && C.CONTACT_ROLES[k].en); }
});
