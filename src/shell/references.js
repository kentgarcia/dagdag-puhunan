// R9 (spec 11.2.6): where the references stand, said in two places. Staff see it under the stage tracker as a sub-step ("References checked:
// 1 of 2"). The borrower sees that someone is waiting to be contacted, with the person's name and no more: what the officer found is
// the officer's (the database lets an applicant read the people they named and never the check). Nothing here implies that a co-maker
// must pay (D-G); it names a step.

/** Statuses at which the references are still to be checked: before the investigation they are named, during it they are checked. */
const BEFORE_CI = ["Pending", "Under Verification"];
const DURING_CI = ["Under CI"];

/** The people named on an application, as words: "co-maker, Ana Cruz and your trusted contact, Ben Lim". word(role, lang) names a role. */
function named(contacts, lang, word) {
  const parts = contacts.map((c) => `${word(c.role, lang)}, ${c.name}`);
  const and = lang === "fil" ? " at ang iyong " : " and your ";
  return parts.join(and);
}

/**
 * The line to show, or null. audience "staff": the progress under the tracker. audience "borrower": the wait, in the borrower's language.
 * progress: referencesProgress(contacts). word: (role, lang) => "co-maker" (lower case, for use inside a sentence).
 * → { text, tone: "green" | "amber" | "grey" } | null
 */
export function referencesLine({ status, contacts, progress, audience = "staff", lang = "en", word = (r) => r }) {
  const list = (contacts || []).filter(Boolean);
  if (!list.length || status === "Rejected") return null;
  if (audience === "staff") {
    const p = progress || { done: 0, total: list.length, en: `References checked: 0 of ${list.length}` };
    const complete = p.done >= p.total;
    if (BEFORE_CI.includes(status)) return { text: `${p.en} (done in the credit investigation)`, tone: "grey" };
    if (DURING_CI.includes(status)) return { text: p.en, tone: complete ? "green" : "amber" };
    return { text: p.en, tone: complete ? "green" : "grey" };
  }
  if (BEFORE_CI.includes(status)) {
    return { tone: "grey", text: lang === "fil" ? `Makokontak ang iyong ${named(list, lang, word)}, sa credit investigation.` : `Your ${named(list, lang, word)}, will be contacted during the credit investigation.` };
  }
  if (DURING_CI.includes(status)) {
    return { tone: "amber", text: lang === "fil" ? `Hinihintay na makontak ang iyong ${named(list, lang, word)}.` : `Waiting for your ${named(list, lang, word)}, to be contacted.` };
  }
  return null;
}
