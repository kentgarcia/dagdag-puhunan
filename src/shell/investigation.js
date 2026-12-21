// R3 5.2: the credit investigation is part of the application, not a separate queue. These are the rules it follows, kept apart from
// the drawing so the application window and the Credit Investigation page treat one file the same way, and a test can run them.
//
// An application is in one of three states as far as its investigation goes:
//   "open"      the file is Under CI and no report has been submitted: the Coop Officer is working on it.
//   "submitted" the report is in (the recommendation is on the application); the LGU Admin decides, the file stays Under CI.
//   "record"    the file moved on (approved, released, repaid, or turned down after the investigation): the investigation is history.
// A file that never reached the investigation (still being checked, or turned down at verification) has none: the state is null.

/** The steps before the investigation: nothing to show yet, even if a stray record exists. */
const BEFORE_CI = ["Pending", "Under Verification"];

/**
 * Where the investigation of this application stands. inv: its investigation record, if there is one.
 * A report counts as submitted when the application carries the recommendation or the record is completed.
 */
export function investigationState(app, inv) {
  if (!app || BEFORE_CI.includes(app.status)) return null;
  if (app.status === "Under CI") return app.ciDecision || inv?.completedAt ? "submitted" : "open";
  return inv || app.ciDecision ? "record" : null;
}

/**
 * What this person may do with the investigation of this application.
 * holds(cap): does the signed-in person hold the capability.
 * read: the Coop Officer, who does it, and the roles that read the reports (LGU Admin, City Councilor). edit: only while it is open, only
 * for the one who holds app.ci. The report recommends; it does not decide, so there is nothing to edit once it is in.
 */
export function investigationRights(app, inv, { holds = () => false } = {}) {
  const state = investigationState(app, inv);
  return {
    state,
    read: state !== null && (!!holds("app.ci") || !!holds("ci.report.view")),
    edit: state === "open" && !!holds("app.ci"),
  };
}

/**
 * Whether the report may be submitted: an application is chosen, an override has its written reason, and nothing in the stage gate
 * stands against the recommendation. gate: the unmet requirements for "Approved" (only when the recommendation would approve).
 */
export const reportReady = ({ hasApp = false, override = "", reason = "", gate = [] } = {}) =>
  !!hasApp && (!override || String(reason || "").trim().length > 0) && gate.length === 0;

/**
 * Whether there is a score to show someone who only reads. A new record starts every criterion at 5, which is no assessment: the
 * scores count once the officer reaches the assessment stage, or the report is in.
 */
export const investigationScored = (app, inv) => !!app?.ciDecision || !!inv?.completedAt || ["scoring", "completed"].includes(inv?.stage);

/**
 * The tab of the application window: null when there is nothing to show (or the person may not read it).
 * stages: the investigation stages in order ([{ key, label }]); the open tab names the stage the officer is at.
 * tone is "amber" while the investigation is being done, "green" once the report is in, none after.
 */
export function investigationTab(app, inv, { holds = () => false, stages = [] } = {}) {
  const r = investigationRights(app, inv, { holds });
  if (!r.read) return null;
  if (r.state === "open") return { sub: stages.find(s => s.key === inv?.stage)?.label || null, tone: "amber" };
  if (r.state === "submitted") return { sub: "Report in", tone: "green" };
  return { sub: null, tone: null };
}

/** The sentence above the investigation when the person is not working on it; null when they are. */
export function investigationNote(state, edit) {
  if (state === "open" && !edit) return "You can read this investigation. The Coop Officer carries it out.";
  if (state === "submitted") return "CI report submitted. The LGU Admin now decides this application; it stays Under CI until then.";
  if (state === "record") return "The investigation was done before this file moved on. This is the record.";
  return null;
}
