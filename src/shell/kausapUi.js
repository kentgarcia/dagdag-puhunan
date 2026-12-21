// Kausap's panel, the parts that are rules rather than drawing: which questions to offer on which page,
// how wide the panel is, where the phone sheet sits above the keyboard, and when a table becomes cards.
// Plain functions so the backend tests can run them (see backend/tests/kausapUi.test.js).

export const MAX_FOLLOWUPS = 3;           // under the latest answer only (R2 4.2.3)
export const TOUCH_MIN = 44;              // px: the smallest control on a touch screen
export const PANEL_WIDTH = { normal: 420, wide: 640, dock: 520 };
export const DOCK_MIN_VIEWPORT = 1100;    // narrower than this there is no room to push the page aside

// Dock pushes the page left, so it is offered only where the page keeps a usable width.
export const canDock = viewportWidth => Number(viewportWidth) >= DOCK_MIN_VIEWPORT;

// The panel's width. `mode` is "normal", "wide" or "dock"; a phone gets the whole width.
export function panelWidth(mode, viewportWidth, isMobile) {
  const vw = Number(viewportWidth) || 0;
  if (isMobile) return vw;
  if (mode === "dock" && canDock(vw)) return PANEL_WIDTH.dock;
  if (mode === "wide") return Math.min(PANEL_WIDTH.wide, Math.max(0, vw - 36));
  return PANEL_WIDTH.normal;
}

// The phone sheet: full visible height, the input above the on-screen keyboard.
// vv is window.visualViewport (height, offsetTop); the keyboard is what is missing below it.
export function sheetBox({ innerHeight, vvHeight, vvOffsetTop = 0, topInset = 0 }) {
  const full = Number(innerHeight) || 0;
  const vis = Number(vvHeight) > 0 ? Number(vvHeight) : full;
  const keyboard = Math.max(0, Math.round(full - vis - (Number(vvOffsetTop) || 0)));
  const height = Math.max(240, Math.round(vis - Math.max(0, Number(topInset) || 0)));
  return { bottom: keyboard, height, keyboard };
}

// A table of three or more columns does not fit a narrow panel: show each row as a card.
export const CARD_BELOW = 560;
export const showAsCards = (cols, panelPx) => (cols || []).length >= 3 && Number(panelPx) < CARD_BELOW;
export const cardOf = (cols, row) => ({ title: String(row[0] ?? ""), pairs: cols.slice(1).map((c, i) => [c, String(row[i + 1] ?? "")]).filter(([, v]) => v !== "") });

export const limitFollowups = list => [...new Set((list || []).filter(Boolean))].slice(0, MAX_FOLLOWUPS);

// Evidence rows: a list of records shows at most five; the rest are one tap away on the page the answer opens (R2 4.2.3).
export const EVIDENCE_MAX = 5;
export const evidenceRows = tb => {
  const keep = tb && tb.opens ? EVIDENCE_MAX : Infinity;
  const rows = (tb && tb.rows) || [];
  return { rows: rows.slice(0, keep), opens: tb && tb.opens ? tb.opens.slice(0, keep) : null, hidden: Math.max(0, rows.length - keep) };
};

// One main button under an answer; any others go under its ⋯ menu, so a text answer keeps two rows of controls (R2-A3).
export const splitActions = actions => ({ primary: (actions || [])[0] || null, more: (actions || []).slice(1) });

// ── the questions offered on the start screen ────────────────────────────────────────────────────────
// Each is a question Kausap answers (backend/tests/kausapUi.test.js asks every one and checks the reading).
// The "Today" card already carries the counts (overdue, due this week, waiting), so these ask for the lists behind them.
// A group is a kind of task; the page the person is on decides which group comes first.
const BY_ROLE = {
  lgu_admin: [
    { id: "collections", title: "Collections", items: ["Who should I visit first?", "Which barangay has the most overdue?", "Who is due this week?"] },
    { id: "decisions", title: "Decisions", items: ["What should I do today?", "Pending verification", "What needs my decision?"] },
    { id: "reports", title: "Reports", items: ["What changed compared to last month?", "Make the collection report for last month", "How much did we collect last month?"] },
  ],
  coop_officer: [
    { id: "collections", title: "Collections", items: ["Who should I visit first?", "Plan a collection round", "Who is due this week?"] },
    { id: "decisions", title: "Checking papers", items: ["What should I do today?", "Pending verification"] },
  ],
  city_councilor: [
    { id: "reports", title: "The programme", items: ["What changed compared to last month?", "How much did we release this year?", "What is our repayment rate?"] },
    { id: "where", title: "Where and who", items: ["Which barangay has the most overdue?", "Which business type pays best?"] },
  ],
};

// Which group a page belongs to. Anything not listed (Home, Help) keeps the role's own order.
export const AREA_OF_PAGE = {
  accounts: "collections", collections: "collections", overdue: "collections", map: "collections", borrowers: "collections", ocr: "collections",
  applications: "decisions", verification: "decisions", ci: "decisions", ci_reports: "decisions",
  reports: "reports", monitoring: "reports", analytics: "reports", councilor_dashboard: "reports",
};

// What the page itself offers first (R2 4.2.2): on Loans, who to visit and who pays.
const LEAD = {
  accounts: ["Who should I visit first?", "Who is due this week?"],
  collections: ["Who should I visit first?", "Who is due this week?"],
};

export const kausapRoles = () => Object.keys(BY_ROLE);

// Groups for the start screen: the page's group first (marked `here`, with one more question), two questions in the others.
export function kausapGroups(role, page, { perGroup = 2 } = {}) {
  const groups = (BY_ROLE[role] || []).map(g => ({ ...g, items: [...g.items] }));
  const area = AREA_OF_PAGE[page];
  const lead = LEAD[page] || [];
  const out = groups.map(g => {
    const here = g.id === area;
    const items = here && lead.length ? [...lead.filter(q => g.items.includes(q)), ...g.items.filter(q => !lead.includes(q))] : g.items;
    return { id: g.id, title: g.title, here, items: items.slice(0, here ? perGroup + 1 : perGroup) };
  });
  return out.sort((x, y) => (y.here ? 1 : 0) - (x.here ? 1 : 0));
}

// Every question the start screen can show for a role (for tests).
export const kausapQuestions = role => [...new Set((BY_ROLE[role] || []).flatMap(g => g.items))];

// ── "Ask Kausap about this" (R2 4.2.6) ────────────────────────────────────────────────────────────────
// A loan row or an application file opens the panel with that record in focus: a chip (`DP-2026-0045 · Ana Cruz ✕`) and three questions
// worth asking about it. The engine is told the record (opts.about), so nobody types the name; a question that names something wider
// (a barangay, a period, another borrower) is read as typed.
export const ABOUT_QUESTIONS = {
  en: { late: "Why is this overdue?", owed: "How much is still owed?", status: "What is the status of this application?", history: "Payment history", vouches: "Who vouches for this borrower?" },
  fil: { late: "Bakit overdue ito?", owed: "Magkano pa ang utang?", status: "Ano ang status ng application na ito?", history: "Kasaysayan ng bayad", vouches: "Sino ang nagpapatunay sa borrower na ito?" },
};
export const aboutOfLoan = r => (r && r.ref && r.name ? { kind: "loan", ref: String(r.ref), name: String(r.name), late: String(r.status) === "Overdue" } : null);
export const aboutOfApplication = a => (a && a.ref && a.name ? { kind: "application", ref: String(a.ref), name: String(a.name), late: false } : null);
export const aboutQuestions = (about, lang = "en") => {
  if (!about) return [];
  const q = ABOUT_QUESTIONS[lang === "fil" ? "fil" : "en"];
  return [about.kind === "application" ? q.status : about.late ? q.late : q.owed, q.history, q.vouches];
};
// Only the roles that have the assistant are offered the action.
export const canAskAbout = role => kausapRoles().includes(role);
