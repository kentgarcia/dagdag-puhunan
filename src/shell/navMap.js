// R3 (21 Dec 2026): the menu and the journey, defined once.
//
// Pure data and small functions, no screen code, so tests can read them. The sidebar, the page tabs, the top-bar
// search, Kausap's help, the tour of all my pages, the page router and the "How the program works" page all read
// this file.
//
// The menu. Every staff role has at most six items, named the same for every role (permissions decide what each
// page lets a person do). An item can hold several pages as TABS: the page ids of the old menu stay valid, as
// aliases of the item that now holds them, so saved links, notifications, tours, search and Kausap keep working.
//
//   Home          the dashboard (the Councilor also has the Personal Fund)
//   Applications  the pipeline: applications, then the papers check, credit investigation and its reports
//   Loans         all loans, what is due to collect, the overdue cases, the ledger digitizer
//   Borrowers     the list and the map
//   Insights      the overview (what needs attention, how the programme stands), analytics, and the reports
//   Admin         user management and the activity log
//
// Step 1 of the spec (5.3): the pages themselves are unchanged. They sit behind a tab strip until each family is
// merged into one page.

/** The stages of one loan, in order. */
import { PAPERS_OPEN } from "./papers.js";

export const STAGES = ["Encoding", "Verification", "CI", "Approval", "Release", "Active", "Closed"];

/** The name a stage is shown under where there is room for it ("CI" is the short form used in tight places). */
export const stageLabel = (stage) => ({ CI: "Credit investigation" }[stage] || stage);

/** The stages under their full names, for the staff stage tracker ("Credit investigation", not "CI"). */
export const trackerLabels = () => STAGES.map(stageLabel);

/**
 * The words after "Step n of 7: <stage>" in a stage tracker, or "". A late loan says so; on the staff tracker a Pending file says what it
 * is waiting for (the stage is Encoding, which alone reads as if the form were still being typed).
 */
export function trackerNote(status, { lang = "en", staff = false } = {}) {
  if (status === "Overdue") return lang === "fil" ? " (lampas na sa takdang araw)" : " (overdue)";
  if (staff && status === "Pending") return " (encoded, waiting for the papers check)";
  return "";
}

/** The same stages in a borrower's words ("CI" meant nothing to them). */
export const BORROWER_STAGES = {
  en: ["Received", "Checking papers", "Credit check", "Decision", "Release", "Paying", "Paid in full"],
  fil: ["Natanggap", "Sinusuri ang papeles", "Credit check", "Desisyon", "Paglabas ng pera", "Nagbabayad", "Bayad na"],
};

/** Which stage each status belongs to (index into STAGES); -1 is not a stage (turned down). */
export const STATUS_STAGE = {
  "Pending": 0, "Under Verification": 1, "Under CI": 2, "Approved": 3,
  "Released": 4, "Active": 5, "Closed": 6, "Rejected": -1, "Overdue": 5,
};

// ── the menu ───────────────────────────────────────────────────────────────────────────────────

/** One menu item. tabs: [[pageId, label], ...] with the item's own page first; later ones become aliases (`also`). */
const item = (id, label, icon, tabs = null, extraAlso = []) => {
  const t = tabs ? tabs.map(([tid, tlabel]) => ({ id: tid, label: tlabel })) : null;
  const also = [...new Set([...(t ? t.slice(1).map((x) => x.id) : []), ...extraAlso])];
  return { id, label, icon, ...(also.length ? { also } : {}), ...(t && t.length > 1 ? { tabs: t } : {}) };
};
const menu = (...items) => [{ group: "", items }];

const HOME = item("dashboard", "Home", "dashboard");
// retired: page ids that used to be pages of their own and now open inside this one (see PAGE_ALIASES); they stay in `also`.
const APPS = (tabs, retired = []) => item("applications", "Applications", "applications", [["applications", "Applications"], ...tabs], retired);
const LOANS = (...tabs) => item("accounts", "Loans", "accounts", [["accounts", "All accounts"], ...tabs]);
const PEOPLE = item("borrowers", "Borrowers", "users", [["borrowers", "Borrowers"], ["map", "Borrower Map"]]);
const INSIGHTS = item("monitoring", "Insights", "monitoring", [["monitoring", "Overview"], ["analytics", "Analytics"], ["reports", "Reports"]]);
const ADMIN = item("settings", "Admin", "settings", [["settings", "User Management"], ["logs", "Activity Logs"]]);

export const NAV_ITEMS = {
  lgu_admin: menu(HOME, APPS([["ci_reports", "CI Reports"]]), LOANS(["collections", "To collect"], ["overdue", "Overdue cases"]), PEOPLE, INSIGHTS, ADMIN),
  coop_officer: menu(
    HOME,
    APPS([["ci_reports", "CI Reports"]], ["verification", "ci"]),
    LOANS(["collections", "To collect"], ["overdue", "Overdue cases"], ["ocr", "Ledger Digitizer"]),
    PEOPLE,
  ),
  // Oversight, not operations: the councilor sees every record the program produces and can act on none of them.
  city_councilor: menu(
    item("dashboard", "Home", "dashboard", [["dashboard", "Program dashboard"], ["councilor_dashboard", "Personal Fund"]]),
    APPS([["ci_reports", "CI Reports"]]),
    LOANS(),
    PEOPLE, INSIGHTS, ADMIN,
  ),
  // The borrower's own pages (redesigned in the borrower pass): unchanged.
  msme_borrower: [
    { group: "My Loan", items: [
      { id: "dashboard", label: "My Dashboard", icon: "dashboard" },
      { id: "my_loan", label: "My Loan Status", icon: "myLoan" },
      { id: "apply", label: "My Application", icon: "apply" },
      { id: "my_docs", label: "My Documents", icon: "upload" },
    ] },
  ],
  // The System Administrator's whole surface is accounts and the audit trail: no program pages.
  super_admin: [
    { group: "Administration", items: [
      { id: "settings", label: "User Management", icon: "settings" },
      { id: "logs", label: "Activity Logs", icon: "logs" },
    ] },
  ],
};

/** The page ids a role's menu gives it, aliases included. */
export const pagesOfMenu = (navItems) => new Set((navItems || []).flatMap((g) => g.items.flatMap((it) => [it.id, ...(it.also || [])])));

// ── pages that moved inside another page ───────────────────────────────────────────────────────

/**
 * A page id that used to be a page of its own and now opens inside another. `to` is the page it opens; `filter` is what that page
 * starts with. Saved links, tours, search results and Kausap's "Open" buttons that still say "verification" keep working.
 * The Verification queue is the Applications list filtered to files whose papers are being checked.
 */
export const PAGE_ALIASES = {
  verification: { to: "applications", filter: { statuses: PAPERS_OPEN, papers: true, label: "Waiting for the papers check" } },
  // The Credit Investigation queue is the same list, on the files Under CI; opening one lands on its Investigation tab.
  ci: { to: "applications", filter: { statuses: ["Under CI"], investigation: true, label: "Waiting for the credit investigation" } },
};

/**
 * The tabs the Reports page used to hold that are pages of their own now (Insights › Analytics, and the Insights tab that became the start of
 * the Overview). A link that still says "reports" with one of these tabs lands there, so Kausap's buttons, the dashboard's links and saved
 * links keep working without being rewritten.
 */
export const REPORT_TAB_PAGES = { analytics: "analytics", insights: "monitoring" };

/** Where a navigation request really goes: { page, filter }. A filter the link carries wins over the alias's own. */
export function resolvePage(page, filter = null) {
  const a = PAGE_ALIASES[page];
  if (a) return { page: a.to, filter: { ...a.filter, ...(filter || {}) } };
  const moved = page === "reports" && filter ? REPORT_TAB_PAGES[filter.tab] : null;
  if (moved) return { page: moved, filter };
  return { page, filter };
}

/** The item that holds a page for a role, and the tab that is the page: { item, tab } or null. */
export function locate(role, pageId, nav = NAV_ITEMS) {
  pageId = PAGE_ALIASES[pageId]?.to || pageId;
  for (const g of nav[role] || []) for (const it of g.items) {
    if (it.id === pageId || (it.also || []).includes(pageId))
      return { item: it, tab: (it.tabs || []).find((t) => t.id === pageId) || { id: it.id, label: it.label } };
  }
  return null;
}

/** "Applications › Verification", or just "Applications" when the page is the item's own. */
export function whereIs(role, pageId, nav = NAV_ITEMS) {
  const at = locate(role, pageId, nav);
  if (!at) return null;
  return at.tab.label === at.item.label ? at.item.label : `${at.item.label} › ${at.tab.label}`;
}

/** Every page a role can reach, as [pageId, label] in menu order: used by search and the tour. */
export function pagesOfRole(role, nav = NAV_ITEMS) {
  return (nav[role] || []).flatMap((g) => g.items.flatMap((it) => (it.tabs ? it.tabs.map((t) => [t.id, t.label, it]) : [[it.id, it.label, it]])));
}

// ── the journey, as a table ────────────────────────────────────────────────────────────────────

/**
 * What happens at each stage. The page "How the program works" is drawn from this, one row per stage in STAGES
 * order (a test fails if a stage is missing or out of order). `cap` is the capability that lets a person take the
 * step: who holds it is read from the role table at display time, so it cannot drift. `page` is where the step is
 * taken. The statuses a loan has at the stage are read from STATUS_STAGE.
 */
export const STAGE_GUIDE = {
  Encoding: {
    cap: "app.encode", page: "applications",
    does: "The application is filled in: the form, the household questions and the papers. A borrower can do this alone, or a staff member does it for a borrower who cannot read or write.",
    checks: "The required parts of the form must be complete before it is submitted. Nothing is decided yet.",
    borrower: { en: "Your application is in. A staff member can fill it in for you if you cannot read or write.", fil: "Natanggap na ang iyong aplikasyon. Maaaring punan ito ng staff para sa iyo kung hindi ka nakakabasa o nakakasulat." },
  },
  Verification: {
    cap: "app.verify", page: "applications",
    does: "The Coop Officer checks the papers against the requirements checklist, then forwards the application to credit investigation or rejects it.",
    checks: "Every requirement on the checklist, one by one.",
    borrower: { en: "A Coop Officer checks your papers against the list of requirements.", fil: "Sinusuri ng Coop Officer ang iyong mga papeles ayon sa listahan ng mga kailangan." },
  },
  CI: {
    cap: "app.ci", page: "applications",
    does: "The Coop Officer visits the home and the business, talks to the character references and scores the application. The report recommends; it does not decide.",
    checks: "A weighted score and a recommendation. If the officer chooses a different recommendation from the system's, a written reason is required and is logged.",
    borrower: { en: "A Coop Officer visits your home and business and talks to your references. The result is a recommendation, not a decision.", fil: "Bumibisita ang Coop Officer sa iyong bahay at negosyo at kinakausap ang iyong mga reference. Rekomendasyon lamang ang resulta, hindi desisyon." },
  },
  Approval: {
    cap: "app.approve", page: "applications",
    does: "After reading the credit investigation report, the LGU Admin approves or rejects the application.",
    checks: "The decision is the LGU Admin's alone. Once approved, the application's forms and papers are locked; changes need an edit request.",
    borrower: { en: "The LGU Admin approves or turns down the application after reading the report.", fil: "Ang LGU Admin ang nag-aapruba o tumatanggi sa aplikasyon matapos basahin ang ulat." },
  },
  Release: {
    cap: "app.release", page: "applications",
    does: "An approved loan is released. The loan account is created with its repayment schedule.",
    checks: "The loan has the programme's terms: zero interest and no collateral.",
    borrower: { en: "An approved loan is released and your repayment schedule is made. The loan has zero interest and no collateral.", fil: "Inilalabas ang aprubadong loan at ginagawa ang iyong iskedyul ng bayad. Zero interest ang loan at walang collateral." },
  },
  Active: {
    cap: "payment.record", page: "collections",
    does: "Payments are recorded at the counter or on a field collection round. Overdue accounts are listed first.",
    checks: "A loan turns Overdue when an instalment is unpaid after its due date, and returns to Active when it is paid up.",
    borrower: { en: "You pay each instalment by its due date. My Loan Status shows what is next.", fil: "Binabayaran mo ang bawat hulog sa petsa ng due. Ipinapakita ng My Loan Status ang susunod." },
  },
  Closed: {
    cap: null, page: "accounts", automatic: "Automatic: the loan closes when a payment brings the balance to zero.",
    does: "The loan is paid in full and its account is closed. It stays on record in All accounts.",
    checks: "The balance is zero. Closed is the end: a closed loan cannot be reopened.",
    borrower: { en: "Your loan is closed once the balance reaches zero.", fil: "Sarado ang iyong loan kapag zero na ang balanse." },
  },
};

/** The statuses a loan has at a stage, in a fixed order (Rejected belongs to no stage). */
export const statusesAt = (stage) => {
  const i = STAGES.indexOf(stage);
  return Object.keys(STATUS_STAGE).filter((s) => STATUS_STAGE[s] === i);
};
