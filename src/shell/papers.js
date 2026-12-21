// R3 5.2: the papers check is part of the application, not a separate queue. These are the rules it follows, kept apart from the
// drawing so the Verification list and the application window count the same thing, and a test can run them.
//
// The ticks are the cooperative's own "New clients" requirements, kept on the routing slip (app.forms.routing.requirements).
// The check is finished when nothing stands between the file and the credit investigation (the stage gate): the four ticks plus
// the steps that are done in the application file itself (the form, the poverty scorecard, the Verified-by signature).

/** The statuses in which the papers are still being checked. After that the ticks are a record, not a task. */
export const PAPERS_OPEN = ["Pending", "Under Verification"];
export const papersOpen = app => PAPERS_OPEN.includes(app?.status);

/** { requirementKey: boolean } from the routing slip. reqs: [[key, label], ...]. */
export const papersTicks = (app, reqs) => Object.fromEntries((reqs || []).map(([k]) => [k, !!app?.forms?.routing?.requirements?.[k]]));

/** The routing-slip requirements after ticking or unticking one. */
export const papersAfterToggle = (ticks, reqs, key) => Object.fromEntries((reqs || []).map(([k]) => [k, k === key ? !ticks[k] : !!ticks[k]]));

/**
 * Where the check stands.
 * reqs: the tick items. ticks: papersTicks(). fileSteps: the steps done in the application file ([{ key, tab, label, action }]).
 * unmet: the stage gate for "Under CI" ([{ key, label }]); a step is done when it is not in that list.
 * Returns { steps (fileSteps with done), fileLeft, otherLeft, ticked, done, total, ready, pct }.
 * pct is 100 only when nothing is unmet; otherwise at most 99, so a file never reads 100% while the button stays locked.
 */
export function papersProgress({ reqs = [], ticks = {}, fileSteps = [], unmet = [] }) {
  const left = new Set(unmet.map(u => u.key));
  const steps = fileSteps.map(st => ({ ...st, done: !left.has(st.key) }));
  const ticked = reqs.filter(([k]) => ticks[k]).length;
  const done = ticked + steps.filter(s => s.done).length, total = reqs.length + steps.length;
  const ready = unmet.length === 0;
  return {
    steps, fileLeft: steps.filter(s => !s.done), otherLeft: unmet.filter(u => !fileSteps.some(st => st.key === u.key)),
    ticked, done, total, ready, pct: ready ? 100 : Math.min(99, Math.round((done / Math.max(1, total)) * 100)),
  };
}

/** The word for a percentage, as the list's progress chips use it. */
export const papersLabel = pct => (pct === 0 ? "Not started" : pct === 100 ? "Ready for credit investigation" : "In progress");

/** The progress chips of the list, in order: "all" first, then each word papersLabel can give. */
export const PAPERS_PROGRESS_OPTS = ["all", "Not started", "In progress", "Ready for credit investigation"];

/** Does a file's progress (papersProgress(), or nothing for a file whose check is closed) belong under this progress chip? */
export const papersInProgress = (p, option) => option === "all" || (!!p && papersLabel(p.pct) === option);

/**
 * What a row of the Applications list says about the papers of a file whose check is open: { text, tone } or null once it is not.
 * p: papersProgress(). tone is "grey" (not started), "amber" (in progress), "green" (ready to start the investigation).
 */
export function papersChip(app, p) {
  if (!papersOpen(app) || !p) return null;
  const word = papersLabel(p.pct);
  return { text: p.ready ? "Papers ready" : `Papers \u00b7 ${p.done} of ${p.total}`, tone: word === "Not started" ? "grey" : word === "In progress" ? "amber" : "green" };
}

/**
 * What this person may do with the check on this application.
 * holds(cap): does the signed-in person hold it. canEditRouting: the page's own rule for changing the routing slip (role, and the file not
 * locked or closed). Ticking needs the check to be open and the slip to be editable; starting the investigation needs the capability to forward.
 */
export const papersRights = (app, { holds = () => false, canEditRouting = false } = {}) => ({
  open: papersOpen(app),
  tick: papersOpen(app) && !!canEditRouting,
  start: papersOpen(app) && !!holds("app.forward"),
});
