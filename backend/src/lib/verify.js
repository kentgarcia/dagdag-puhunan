"use strict";
/**
 * N2 · Katuwang — the case verifier (offline, rule-based).
 *
 * Reads what the system already holds about one application (the intake record,
 * the Pagtatasa assessment form, the credit investigation, the name read from a
 * scanned form, the borrower's account, the map pin and every other
 * application) and lists where two sources disagree, with both values shown.
 *
 * It advises; it never approves, rejects or blocks. Each finding is something a
 * person checks and marks with a note. No external AI service: nothing leaves
 * the server, so no new consent is needed under RA 10173, and it works offline.
 *
 * The same function runs in the browser (demo mode); tests keep them equal.
 */

const LIMITS = {
  nameSame: 0.97,        // Jaro–Winkler at or above: the same name, spelled the same
  nameLike: 0.90,        // at or above: probably the same person, spelled differently
  incomeGap: 0.30,       // declared vs observed income may differ by up to 30%
  instalmentShare: 0.30, // instalment above 30% of net business income: check
  pinKm: 1.2,            // pin further than this from its barangay's centre, nearest another
};
const OPEN = ["Pending", "Under Verification", "Under CI", "Approved", "Released", "Active", "Overdue"];
const PER_MONTH = { Daily: 26, Weekly: 52 / 12, "Twice monthly": 2, Monthly: 1 };

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
  .replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
const num = (v) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) && n > 0 ? n : 0; };
const sum = (o) => Object.values(o || {}).reduce((t, v) => t + num(v), 0);
const digits = (s) => String(s || "").replace(/\D/g, "").slice(-10);
const peso = (n) => "₱" + Math.round(n).toLocaleString("en-US");

function jaroWinkler(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const win = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false), bm = new Array(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - win); j < Math.min(b.length, i + win + 1); j++) {
      if (bm[j] || a[i] !== b[j]) continue;
      am[i] = bm[j] = true; m++; break;
    }
  }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let p = 0;
  while (p < 4 && a[p] === b[p]) p++;
  return +(jaro + p * 0.1 * (1 - jaro)).toFixed(4);
}
// Word order, middle initials and spacing vary between forms ("Santos, Maria L." /
// "Maria Santos", "Dela Cruz" / "Delacruz"). Each word of the shorter name is
// matched to its closest word in the other and the WEAKEST match counts, so a
// typo in one word is tolerated but "Mario Santiago" does not pass for "Maria
// Santos" the way a whole-string score would.
const nameScore = (x, y) => {
  const words = (s) => norm(s).split(" ").filter((w) => w.length > 1);
  const a = words(x), b = words(y);
  if (!a.length || !b.length) return 0;
  if (a.join("") === b.join("") || [...a].sort().join("") === [...b].sort().join("")) return 1;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return Math.min(...short.map((w) => Math.max(...long.map((v) => jaroWinkler(w, v)))));
};
// Two forms about the same person should spell the name the same way: any
// letter that differs is worth a look (word order, initials and spaces aside).
const sameWords = (x, y) => {
  const w = (s) => norm(s).split(" ").filter((v) => v.length > 1);
  const a = w(x), b = w(y);
  return a.join("") === b.join("") || [...a].sort().join(" ") === [...b].sort().join(" ");
};
const km = ([la1, lo1], [la2, lo2]) => {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
const fingerprint = (code, evidence) => {
  const s = code + "|" + evidence.map((e) => `${e.source}=${e.value}`).join("|");
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

/**
 * @param {object} c
 *   app        intake record: name, lastName, firstName, barangay, contact, amount, term, latitude, longitude, id, ref
 *   assessment Pagtatasa form data (lastName, firstName, barangay, homeBarangay, contact, birthDate, incomeRows, bizExpenses, registered, regNo)
 *   ci         investigation: monthlyIncome, incomeFrequency
 *   readName   applicant name read from a scanned application form, if any
 *   account    the borrower's online account { name }, if linked
 *   others     every other application [{ id, ref, name, contact, barangay, status, birthDate }]
 *   coords     { barangay: [lat, lng] }
 */
function verifyCase(c) {
  const { app = {}, assessment = {}, ci = {}, readName = "", account = null, others = [], coords = {} } = c;
  const findings = [], checked = [], skipped = [];
  const add = (code, group, level, title, detail, evidence) =>
    findings.push({ code, group, level, title, detail, evidence, fingerprint: fingerprint(code, evidence) });
  const appName = app.name || [app.firstName, app.lastName].filter(Boolean).join(" ");

  // ── Identity ──
  const formName = [assessment.firstName, assessment.lastName].filter(Boolean).join(" ");
  if (formName.trim() && appName) {
    const s = nameScore(formName, appName);
    if (!sameWords(formName, appName)) add("ID1", "Identity", "check", "Name differs between the application and the assessment form",
      `The spellings are ${Math.round(s * 100)}% alike but not the same. Check the ID and correct one of them.`,
      [{ source: "Application", value: appName }, { source: "Assessment form", value: formName }]);
    else checked.push({ code: "ID1", title: "Name matches the assessment form" });
  } else skipped.push({ code: "ID1", title: "Name on the assessment form", why: "the form has no name yet" });

  if (String(readName).trim() && appName) {
    const s = nameScore(readName, appName);
    if (s < LIMITS.nameLike) add("ID2", "Identity", "check", "Name read from the scanned form differs from the application",
      `${Math.round(s * 100)}% alike. Compare with the paper form; the reading may also be wrong.`,
      [{ source: "Application", value: appName }, { source: "Scanned form (read)", value: readName }]);
    else checked.push({ code: "ID2", title: "Name matches the scanned form" });
  } else skipped.push({ code: "ID2", title: "Name on the scanned form", why: "no scan has been read for this application" });

  if (account?.name && appName) {
    const s = nameScore(account.name, appName);
    if (s < LIMITS.nameLike) add("ID3", "Identity", "check", "The linked online account is under a different name",
      `${Math.round(s * 100)}% alike. Make sure the account belongs to this applicant.`,
      [{ source: "Application", value: appName }, { source: "Online account", value: account.name }]);
    else checked.push({ code: "ID3", title: "Online account name matches" });
  } else skipped.push({ code: "ID3", title: "Online account name", why: "no online account is linked" });

  // ── Address and location ──
  const formBrgy = assessment.homeBarangay || assessment.barangay || "";
  if (formBrgy && app.barangay) {
    if (norm(formBrgy) !== norm(app.barangay)) add("AD1", "Address", "check", "Barangay differs between the application and the assessment form",
      "Confirm where the applicant lives; the barangay decides the map pin and the collection route.",
      [{ source: "Application", value: app.barangay }, { source: "Assessment form", value: formBrgy }]);
    else checked.push({ code: "AD1", title: "Barangay matches the assessment form" });
  } else skipped.push({ code: "AD1", title: "Barangay on the assessment form", why: "the form has no barangay yet" });

  const pin = app.latitude != null && app.longitude != null ? [Number(app.latitude), Number(app.longitude)] : null;
  if (pin && coords[app.barangay]) {
    const d = km(pin, coords[app.barangay]);
    let near = app.barangay, best = d;
    for (const [b, xy] of Object.entries(coords)) { const k = km(pin, xy); if (k < best) { best = k; near = b; } }
    if (near !== app.barangay && d > LIMITS.pinKm) add("AD2", "Address", "check", "The map pin is outside the declared barangay",
      `The pin is ${d.toFixed(1)} km from the centre of ${app.barangay} and nearest to ${near}. Move the pin or correct the barangay.`,
      [{ source: "Declared barangay", value: app.barangay }, { source: "Map pin (nearest barangay)", value: `${near}, ${d.toFixed(1)} km away` }]);
    else checked.push({ code: "AD2", title: "Map pin is inside the declared barangay" });
  } else skipped.push({ code: "AD2", title: "Map pin", why: "the application has no pin yet" });

  // ── Duplicates ──
  if (appName) {
    const mine = digits(app.contact || assessment.contact);
    const birth = assessment.birthDate || app.birthDate || "";
    const alike = [];
    for (const o of others) {
      if (o.id === app.id || o.ref === app.ref) continue;
      const s = nameScore(o.name, appName);
      const sameContact = mine.length === 10 && digits(o.contact) === mine;
      const sameBirth = birth && o.birthDate && o.birthDate === birth;
      const sameBrgy = o.barangay && norm(o.barangay) === norm(app.barangay);
      if (s >= LIMITS.nameLike && (s >= LIMITS.nameSame || sameContact || sameBirth || sameBrgy)) alike.push({ o, s, sameContact, sameBirth });
      else if (sameContact && s < LIMITS.nameLike) add("DU2", "Duplicates", "check", "Another applicant gave the same contact number",
        "Two different names share one number. It may be a relative's phone, or a second application under another name.",
        [{ source: `${app.ref || "This application"}`, value: `${appName} · ${app.contact || assessment.contact}` },
         { source: o.ref, value: `${o.name} · ${o.contact} · ${o.status}` }]);
    }
    alike.sort((x, y) => y.s - x.s);
    for (const { o, s, sameContact, sameBirth } of alike.slice(0, 3)) {
      const why = [`${Math.round(s * 100)}% alike`, sameContact && "same contact number", sameBirth && "same birth date"].filter(Boolean).join(", ");
      if (OPEN.includes(o.status)) add("DU1", "Duplicates", "check", "Possibly the same person has another open application or loan",
        `${why}. One loan at a time: confirm with the ID whether this is the same person.`,
        [{ source: app.ref || "This application", value: appName }, { source: o.ref, value: `${o.name} · ${o.status}` }]);
      else add("DU3", "Duplicates", "note", "Possibly a repeat borrower",
        `${why}. The earlier application is ${o.status}; its record may help the investigation.`,
        [{ source: app.ref || "This application", value: appName }, { source: o.ref, value: `${o.name} · ${o.status}` }]);
    }
    if (!alike.length && !findings.some((f) => f.code === "DU2")) checked.push({ code: "DU1", title: `No similar applicant among ${others.length} other applications` });
  }

  // ── Capacity ──
  const declared = (assessment.incomeRows || []).reduce((t, r) => t + num(r?.income), 0);
  const costs = sum(assessment.bizExpenses);
  const perMonth = PER_MONTH[ci.incomeFrequency];
  const observed = num(ci.monthlyIncome) * (perMonth || 0);
  if (declared && observed) {
    const gap = Math.abs(declared - observed) / Math.max(declared, observed);
    if (gap > LIMITS.incomeGap) add("CA1", "Capacity", "check", "Declared income and the investigator's figure are far apart",
      `They differ by ${Math.round(gap * 100)}%. Ask for sales records or the kuwaderno.`,
      [{ source: "Assessment form (monthly business income)", value: peso(declared) },
       { source: "Credit investigation", value: `${peso(num(ci.monthlyIncome))} ${String(ci.incomeFrequency).toLowerCase()}${perMonth !== 1 ? ` ≈ ${peso(observed)} a month` : ""}` }]);
    else checked.push({ code: "CA1", title: "Declared income agrees with the investigation" });
  } else skipped.push({ code: "CA1", title: "Declared vs observed income",
    why: !declared ? "the assessment form has no business income yet" : ci.incomeFrequency === "Irregular" ? "the investigator marked income as irregular" : "the investigation has no income figure yet" });

  if (declared && costs > declared) add("CA2", "Capacity", "check", "Business expenses are higher than business income",
    "Either a figure is wrong or the business runs at a loss. Check both with the applicant.",
    [{ source: "Monthly business income", value: peso(declared) }, { source: "Monthly business expenses", value: peso(costs) }]);
  const net = declared - costs;
  const instalment = num(app.amount) / (num(app.term) || 1);
  if (declared && net > 0 && instalment) {
    if (instalment > LIMITS.instalmentShare * net) add("CA3", "Capacity", "check", "The instalment is a large share of what the business earns",
      `${peso(instalment)} a month is ${Math.round(instalment / net * 100)}% of the net business income. A smaller amount or a longer term may fit better.`,
      [{ source: "Instalment (amount ÷ term)", value: peso(instalment) }, { source: "Net monthly business income", value: peso(net) }]);
    else checked.push({ code: "CA3", title: `Instalment is ${Math.round(instalment / net * 100)}% of net business income` });
  }

  // ── Registration ──
  if (assessment.registered === "yes" && !String(assessment.regNo || "").trim()) add("BR1", "Registration", "note",
    "Business marked as registered, but no permit number is written",
    "Ask for the permit or BMBE certificate and copy its number.",
    [{ source: "Assessment form", value: "Registered: yes · Permit number: (blank)" }]);

  const order = { check: 0, note: 1 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { findings, checked, skipped,
           counts: { check: findings.filter((f) => f.level === "check").length, note: findings.filter((f) => f.level === "note").length, ok: checked.length } };
}

module.exports = { verifyCase, jaroWinkler, nameScore, LIMITS };
