// R3 5.2: Applications is where work starts. For one application this says which step it is waiting for, who takes that step and,
// when the signed-in person can take it, how to get there. It is read from the stage table (navMap.js), the same one "How the
// program works" and the Home strip use, so the three cannot disagree about what comes next.
import { STAGE_GUIDE, stageLabel } from "./navMap.js";

/**
 * The step an application waits for, from its status alone. `here` means the step is taken in the application window itself
 * (the Approve, Reject and Release buttons); otherwise `page` is the page that holds the tool. Returns null for a status the
 * stage table does not know. `tab` names the tab of the application window where the step is taken, when it has one.
 */
export function stepOf(app) {
  const st = app?.status;
  if (st === "Pending" || st === "Under Verification")
    return { stage: "Verification", cap: STAGE_GUIDE.Verification.cap, page: STAGE_GUIDE.Verification.page, tab: "papers", headline: "Waiting for the papers check", take: "Check the papers" };
  if (st === "Under CI" && !app.ciDecision)
    return { stage: "CI", cap: STAGE_GUIDE.CI.cap, page: STAGE_GUIDE.CI.page, tab: "investigation", headline: "Waiting for the credit investigation", take: "Open the investigation" };
  if (st === "Under CI")
    return { stage: "Approval", cap: STAGE_GUIDE.Approval.cap, page: STAGE_GUIDE.Approval.page, here: true, headline: "Waiting for a decision", take: "Approve or reject, below" };
  if (st === "Approved")
    return { stage: "Release", cap: STAGE_GUIDE.Release.cap, page: STAGE_GUIDE.Release.page, here: true, headline: "Approved, waiting for release", take: "Release the loan, below" };
  if (st === "Released")
    return { stage: "Active", cap: STAGE_GUIDE.Active.cap, page: "accounts", headline: "Released, waiting for the first payment", take: "Open the loan" };
  if (st === "Active")
    return { stage: "Active", cap: STAGE_GUIDE.Active.cap, page: "accounts", headline: "Being repaid", take: "Open the loan" };
  if (st === "Overdue")
    return { stage: "Active", cap: STAGE_GUIDE.Active.cap, page: "accounts", headline: "A payment is late", take: "Open the loan" };
  if (st === "Closed") return { stage: "Closed", end: true, headline: "Paid in full" };
  if (st === "Rejected") return { stage: null, end: true, headline: "Turned down" };
  return null;
}

/**
 * What to show for one application.
 * `holds(cap)`: does the signed-in person hold the capability. `holders(cap)`: the names of the roles that hold it.
 * `inMenu(page)`: is the page in the signed-in person's menu. `tabs`: the tabs the application window itself has; a step that is
 * taken in one of them (the papers check) is a switch to that tab, not a trip to another page. Returns null when there is nothing to say.
 * { stage, label, headline, does, who, mine, here, end, action: null | { tab, text } | { page, args, text } }
 */
export function nextStep(app, { holds = () => false, holders = () => [], inMenu = () => false, tabs = [] } = {}) {
  const s = stepOf(app);
  if (!s) return null;
  if (s.end) return { stage: s.stage, label: s.stage ? stageLabel(s.stage) : null, headline: s.headline, does: null, who: [], mine: false, here: false, end: true, action: null };
  const mine = !!s.cap && holds(s.cap);
  const who = s.cap ? holders(s.cap) : [];
  let action = null;
  if (mine && s.tab && tabs.includes(s.tab)) action = { tab: s.tab, text: s.take };
  else if (mine && !s.here && inMenu(s.page)) {
    const ref = app.ref;
    const args = s.page === "accounts"
      ? { refs: [ref], label: `Loan account ${ref}` }
      : { refs: [ref], openRef: ref, label: `${s.take}: ${ref}` };
    action = { page: s.page, args, text: s.take };
  }
  return { stage: s.stage, label: stageLabel(s.stage), headline: s.headline, does: STAGE_GUIDE[s.stage]?.does || null, who, mine, here: !!s.here, end: false, action };
}
