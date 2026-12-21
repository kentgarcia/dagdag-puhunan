// The top-bar search: what each role can find, and where each result goes.
//
// Pure functions, no screen code, so the rules can be tested. The screen (GlobalSearch and the
// borrower's finder in dagdagpuhunan-system.jsx) only draws the groups this returns.
//
// What a role may search follows the pages it has in the menu:
//
//   page it has        searches
//   applications       applications (reference, name, business, barangay, status, mobile number)
//   accounts           loans (reference, name, barangay, status, collector)
//   borrowers          borrowers (ID, name, business, barangay, mobile number)
//   settings           user accounts (name, username, email, office, role)
//   logs               the activity log (action, person, record)
//
// So the System Administrator, whose whole surface is accounts and the audit trail, never gets a
// borrower, an application or a loan back. A Coop Officer gets no accounts or log. A borrower
// gets only their own loan: the next payment, the balance, a payment by receipt, date or amount.

const ROLE_NAME = {
  lgu_admin: "LGU Admin", coop_officer: "Coop Officer", city_councilor: "City Councilor",
  super_admin: "System Administrator", msme_borrower: "Borrower",
};

/** Lower case, accents removed, extra spaces collapsed: "Cariño" matches "carino". */
export const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s) => String(s ?? "").replace(/\D/g, "");

/** Every word typed must appear somewhere in the text. */
function matches(words, hay) { return words.every((w) => hay.includes(w)); }

/**
 * How well one record matches, higher is better; 0 means no match.
 * `ids` are the record's own identifiers (reference, borrower ID, username): a hit on those
 * ranks above a hit on a name, and an exact or leading hit above one in the middle.
 */
function score(words, ids, hay) {
  if (!matches(words, hay)) return 0;
  let s = 1;
  const q = words.join(" ");
  for (const id of ids.map(norm).filter(Boolean)) {
    if (id === q) s = Math.max(s, 100);
    else if (id.startsWith(q)) s = Math.max(s, 60);
    else if (id.includes(q)) s = Math.max(s, 40);
  }
  if (hay.startsWith(q)) s = Math.max(s, 20);
  return s;
}

/** The set of page ids a role's menu has, including the aliases (`also`). */
export function pagesOf(navItems) {
  return new Set((navItems || []).flatMap((g) => g.items.flatMap((it) => [it.id, ...(it.also || [])])));
}

const pesos = (n) => `₱${Number(n || 0).toLocaleString("en-PH", { maximumFractionDigits: 0 })}`;

// ── shortcuts: ready-made filters, per role ─────────────────────────────────────────────────────
// Each has words that bring it up. They also show, without typing, when the box is empty.
const isOverdue = (r) => r.status === "Overdue";
const dueSoon = (r, today, days = 7) => {
  if (!r.dueDate || Number(r.balance) <= 0 || r.status === "Closed" || r.status === "Overdue") return false;
  const d = (Date.parse(r.dueDate) - Date.parse(today)) / 86400000;
  return d >= 0 && d <= days;
};

function shortcuts({ role, pages, apps, repayments, users, today }) {
  const out = [];
  const add = (id, title, words, rows, go, icon) => out.push({ id, title: `${title} (${rows.length})`, words, count: rows.length, go, icon, empty: rows.length === 0 });
  const refs = (rows) => rows.map((r) => r.ref);

  if (pages.has("accounts")) {
    const od = repayments.filter(isOverdue);
    add("sc-overdue", "Overdue loans", ["overdue", "late", "delinquent", "huli", "lampas"], od,
      { page: "accounts", filter: { refs: refs(od), label: "Overdue loans" } }, "accounts");
  }
  if (pages.has("accounts") && (role === "coop_officer" || role === "lgu_admin")) {
    const soon = repayments.filter((r) => dueSoon(r, today));
    add("sc-due", "Due in the next 7 days", ["due", "week", "collect", "this week", "ngayong linggo", "singilin"], soon,
      { page: "accounts", filter: { refs: refs(soon), label: "Due in the next 7 days" } }, "clock");
  }
  // R3: the papers check is the Applications list (Verification is an alias of it), so this opens that list on the files waiting for it.
  if (role === "coop_officer" && pages.has("applications")) {
    const v = apps.filter((a) => a.status === "Pending" || a.status === "Under Verification");
    add("sc-verify", "To verify", ["verify", "verification", "pending", "papers", "suriin"], v, { page: "applications", filter: { refs: refs(v), papers: true, label: "To verify" } }, "verification");
  }
  // R3: the credit investigation queue is the same list, on the files Under CI that have no report yet.
  if (role === "coop_officer" && pages.has("applications")) {
    const ci = apps.filter((a) => a.status === "Under CI" && !a.ciDecision);
    add("sc-ci", "Credit investigations to do", ["investigation", "credit", "ci", "visit", "bisita"], ci,
      { page: "applications", filter: { refs: refs(ci), investigation: true, label: "Credit investigations to do" } }, "ci");
  }
  if ((role === "lgu_admin" || role === "city_councilor") && pages.has("applications")) {
    const w = apps.filter((a) => a.status === "Under CI" && a.ciDecision);
    add("sc-decide", role === "lgu_admin" ? "Waiting for your decision" : "Waiting for a decision", ["decision", "decide", "approve", "approval", "reject", "waiting", "desisyon"], w,
      { page: "applications", filter: { refs: refs(w), label: "Waiting for a decision" } }, "applications");
  }
  if (role === "lgu_admin" && pages.has("applications")) {
    const rel = apps.filter((a) => a.status === "Approved");
    add("sc-release", "Approved, waiting to be released", ["release", "disburse", "approved", "ilabas"], rel,
      { page: "applications", filter: { refs: refs(rel), label: "Approved, waiting to be released" } }, "money");
  }
  if (pages.has("settings")) {
    const off = users.filter((u) => u.status === "Inactive");
    add("sc-inactive", "Deactivated accounts", ["inactive", "deactivated", "disabled", "off"], off, { page: "settings", filter: { status: "Inactive", label: "Deactivated accounts" } }, "settings");
    const pend = users.filter((u) => u.status === "Pending");
    if (pend.length) add("sc-pending", "Accounts waiting for approval", ["pending", "approval", "approve", "waiting", "new account"], pend, { page: "settings", filter: { status: "Pending", label: "Accounts waiting for approval" } }, "settings");
  }
  return out;
}

/**
 * Search for one role.
 *
 * @param {object} o
 *   role     the signed-in user's role
 *   query    what was typed
 *   navItems NAV_ITEMS[role]
 *   data     { apps, repayments, borrowers, users, logs }  (what the browser already holds)
 *   today    "YYYY-MM-DD"
 *   limit    results per group (default 5)
 * @returns {{ key, label, items: { id, title, sub, icon, go: { page, filter } }[] }[]}
 */
export function searchStaff({ role, query, navItems, data = {}, today, limit = 5 }) {
  const pages = pagesOf(navItems);
  const apps = data.apps || [], repayments = data.repayments || [], borrowers = data.borrowers || [];
  const users = data.users || [], logs = data.logs || [];
  const words = norm(query).split(" ").filter(Boolean);
  const groups = [];
  const sc = shortcuts({ role, pages, apps, repayments, users, today });

  if (!words.length) {
    // Nothing typed: the role's ready-made filters, the ones with something in them first.
    const items = sc.filter((s) => !s.empty).map(({ id, title, go, icon }) => ({ id, title, sub: "Open the list", icon, go }));
    return items.length ? [{ key: "shortcuts", label: "Suggested", items: items.slice(0, 5) }] : [];
  }

  const take = (rows) => rows.sort((a, b) => b.s - a.s).slice(0, limit);

  // shortcuts whose words start with what was typed
  const scHits = sc.filter((s) => !s.empty && s.words.some((w) => w.startsWith(words.join(" ")) || words.join(" ").startsWith(w)));
  if (scHits.length) groups.push({ key: "shortcuts", label: "Quick filters", items: scHits.slice(0, 3).map(({ id, title, go, icon }) => ({ id, title, sub: "Open the list", icon, go })) });

  if (pages.has("applications")) {
    const rows = [];
    for (const a of apps) {
      const hay = norm(`${a.ref} ${a.name} ${a.business} ${a.barangay} ${a.status}`) + " " + digits(a.contact);
      const s = score(words, [a.ref, a.name], hay);
      if (s) rows.push({ s, a });
    }
    const items = take(rows).map(({ a }) => ({
      id: `app-${a.id ?? a.ref}`, icon: "applications", title: `${a.ref} · ${a.name}`,
      sub: `${a.status}${a.business ? ` · ${a.business}` : ""}${a.barangay ? ` · ${a.barangay}` : ""}`,
      go: { page: "applications", filter: { refs: [a.ref], openRef: a.ref, label: `Search: ${a.ref}` } },
    }));
    if (items.length) groups.push({ key: "applications", label: "Applications", items });
  }

  if (pages.has("accounts")) {
    const rows = [];
    for (const r of repayments) {
      const hay = norm(`${r.ref} ${r.name} ${r.barangay} ${r.status} ${r.collector || ""}`);
      const s = score(words, [r.ref, r.name], hay);
      if (s) rows.push({ s: s + (isOverdue(r) ? 1 : 0), r });
    }
    const items = take(rows).map(({ r }) => ({
      id: `loan-${r.ref}`, icon: "accounts", title: `${r.ref} · ${r.name}`,
      sub: `${r.status} · balance ${pesos(r.balance)}${r.dueDate ? ` · next due ${r.dueDate}` : ""}`,
      go: { page: "accounts", filter: { refs: [r.ref], label: `Loan ${r.ref}` } },
    }));
    if (items.length) groups.push({ key: "loans", label: "Loans", items });
  }

  if (pages.has("borrowers")) {
    const rows = [];
    for (const b of borrowers) {
      const hay = norm(`${b.borrowerId} ${b.name} ${b.business} ${b.barangay} ${b.status}`) + " " + digits(b.contact);
      const s = score(words, [b.borrowerId, b.name], hay);
      if (s) rows.push({ s, b });
    }
    const items = take(rows).map(({ b }) => ({
      id: `bor-${b.borrowerId}`, icon: "users", title: `${b.name}`,
      sub: `${b.borrowerId}${b.business ? ` · ${b.business}` : ""}${b.barangay ? ` · ${b.barangay}` : ""}`,
      go: { page: "borrowers", filter: { openBorrowerId: b.borrowerId, label: `Search: ${b.name}` } },
    }));
    if (items.length) groups.push({ key: "borrowers", label: "Borrowers", items });
  }

  if (pages.has("settings")) {
    const rows = [];
    for (const u of users) {
      const hay = norm(`${u.name} ${u.username} ${u.email} ${u.office || ""} ${ROLE_NAME[u.role] || u.role} ${u.status}`);
      const s = score(words, [u.username, u.email, u.name], hay);
      if (s) rows.push({ s, u });
    }
    const items = take(rows).map(({ u }) => ({
      id: `user-${u.id}`, icon: "settings", title: u.name,
      sub: `${ROLE_NAME[u.role] || u.role}${u.office ? ` · ${u.office}` : ""}${u.status && u.status !== "Active" ? ` · ${u.status}` : ""}`,
      go: { page: "settings", filter: { q: u.username || u.name, label: `Account: ${u.name}` } },
    }));
    if (items.length) groups.push({ key: "users", label: "User accounts", items });
  }

  if (pages.has("logs")) {
    const rows = [];
    for (const l of logs) {
      const hay = norm(`${l.action} ${l.user} ${l.username || ""} ${l.record || ""} ${l.module || ""}`);
      const s = score(words, [l.record], hay);
      if (s) rows.push({ s: s * 1000 + (Date.parse(String(l.time || "").replace(" ", "T")) || 0) / 1e9, l });
    }
    // The newest few; one more row opens the whole log filtered by the same words.
    const hits = rows.sort((a, b) => b.s - a.s);
    const items = hits.slice(0, 3).map(({ l }) => ({
      id: `log-${l.id ?? `${l.time}-${l.action}`}`, icon: "logs", title: `${l.action}`,
      sub: `${l.user || "System"}${l.record ? ` · ${l.record}` : ""} · ${String(l.time || "").slice(0, 16)}`,
      go: { page: "logs", filter: { q: query.trim(), label: `Log: ${query.trim()}` } },
    }));
    if (hits.length > 3) items.push({ id: "log-all", icon: "logs", title: `See all ${hits.length} matching log entries`, sub: "Open the Activity Logs", go: { page: "logs", filter: { q: query.trim(), label: `Log: ${query.trim()}` } } });
    if (items.length) groups.push({ key: "logs", label: "Activity log", items });
  }

  // pages, last: "reports", "map", "monitoring"
  // A menu item that holds several pages as tabs is found by its own name and by each tab's name
  // ("credit investigation" opens Applications › Credit Investigation).
  const pageRows = [];
  for (const g of navItems || []) for (const it of g.items) {
    const head = (it.tabs || []).find((t) => t.id === it.id);   // the item's own page, named as a tab ("All accounts")
    const own = score(words, [it.label], norm(`${it.label} ${g.group} ${head ? head.label : ""}`));
    if (own) pageRows.push({ s: own, it, page: it.id, title: it.label, sub: "Page" });
    for (const t of it.tabs || []) {
      if (t.id === it.id) continue;
      const ts = score(words, [t.label], norm(t.label));   // a tab matches its own name, not its parent's
      if (ts) pageRows.push({ s: ts, it, page: t.id, title: `${it.label} › ${t.label}`, sub: "Page" });
    }
  }
  const pageItems = take(pageRows).map(({ it, page, title, sub }) => ({ id: `page-${page}`, icon: it.icon, title, sub, go: { page, filter: null } }));
  if (pageItems.length) groups.push({ key: "pages", label: "Pages", items: pageItems });

  return groups;
}

/**
 * The borrower's own loan, as answers. Only their own loan is passed in (the server and the
 * browser both hold nothing else for a borrower), and nothing here reaches another person's record.
 *
 *   repay  the borrower's loan record (loaned, paid, balance, due, dueDate, paymentHistory) or null
 *   docs   the files on the borrower's own application: [{ id, docType, fileName }]
 *   lang   "en" | "fil"
 */
export function searchBorrower({ query, repay, docs = [], lang = "en" }) {
  const T = (en, fil) => (lang === "fil" ? fil : en);
  const words = norm(query).split(" ").filter(Boolean);
  const out = [];
  const go = { page: "my_loan", filter: null };
  const facts = !repay ? [] : [
    { id: "f-next", kw: "next payment due hulog susunod bayad kailan when magkano", show: Number(repay.balance) > 0 && repay.dueDate,
      title: T(`Next payment: ${pesos(repay.due)} due ${repay.dueDate}`, `Susunod na hulog: ${pesos(repay.due)} sa ${repay.dueDate}`) },
    { id: "f-balance", kw: "balance remaining left owe utang natitira balanse magkano", show: true,
      title: T(`Balance: ${pesos(repay.balance)} of ${pesos(repay.loaned)}`, `Balanse: ${pesos(repay.balance)} mula sa ${pesos(repay.loaned)}`) },
  ];
  const last = ((repay && repay.paymentHistory) || []).slice(-1)[0];
  if (last) facts.push({ id: "f-last", kw: "last latest recent payment paid huling bayad nabayaran", show: true,
    title: T(`Last payment: ${pesos(last.amount)} on ${last.date}`, `Huling bayad: ${pesos(last.amount)} noong ${last.date}`) });
  for (const f of facts) {
    if (!f.show) continue;
    if (!words.length || words.some((w) => w.length > 1 && norm(f.kw).split(" ").some((k) => k.startsWith(w)))) out.push({ id: f.id, icon: "myLoan", title: f.title, sub: T("Open My Loan Status", "Buksan ang Katayuan ng Utang"), go });
  }
  if (words.length && repay) {
    const rows = [];
    (repay.paymentHistory || []).forEach((p, i) => {
      const hay = norm(`${p.receipt || p.or || ""} ${p.date} ${p.amount} ${Number(p.amount) || ""}`);
      const s = score(words, [p.receipt || p.or], hay);
      if (s) rows.push({ s, p, i });
    });
    for (const { p, i } of rows.sort((a, b) => b.s - a.s).slice(0, 3)) {
      out.push({ id: `pay-${i}`, icon: "money", title: T(`Payment of ${pesos(p.amount)} on ${p.date}`, `Bayad na ${pesos(p.amount)} noong ${p.date}`),
        sub: `${p.receipt || p.or ? `${T("Receipt", "Resibo")} ${p.receipt || p.or} · ` : ""}${T("Open My Loan Status", "Buksan ang Katayuan ng Utang")}`, go });
    }
  }
  if (words.length) {
    const rows = [];
    for (const d of docs) {
      const s = score(words, [d.docType, d.fileName], norm(`${d.docType} ${d.fileName}`));
      if (s) rows.push({ s, d });
    }
    for (const { d } of rows.sort((a, b) => b.s - a.s).slice(0, 3)) {
      out.push({ id: `doc-${d.id}`, icon: "file", title: `${d.docType}`, sub: `${d.fileName} · ${T("Open My Documents", "Buksan ang Aking mga Dokumento")}`, go: { page: "my_docs", filter: null } });
    }
  }
  return out;
}
