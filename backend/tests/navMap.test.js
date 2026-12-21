"use strict";
// R3 · the menu and the journey: at most six menu items for staff, every old page id still opens, and the
// "How the program works" page is drawn from the stage table.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..", "..");
const load = (f) => import(pathToFileURL(path.join(ROOT, "src/shell", f)).href);
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");

// The page ids each role could open before R3, taken from the old menu (items and their aliases).
const OLD = {
  lgu_admin: ["dashboard", "applications", "ci_reports", "borrowers", "accounts", "collections", "map", "monitoring", "reports", "logs", "settings"],
  coop_officer: ["dashboard", "applications", "ocr", "verification", "ci", "ci_reports", "borrowers", "accounts", "collections", "map"],
  city_councilor: ["councilor_dashboard", "dashboard", "applications", "ci_reports", "borrowers", "accounts", "map", "monitoring", "reports", "logs", "settings"],
  msme_borrower: ["dashboard", "my_loan", "apply", "my_docs"],
  super_admin: ["settings", "logs"],
};
// Pages built since R3 began: new, not old ones moved (Loans › Overdue cases, R8; Insights › Analytics, which was a tab of Reports). A role gains exactly these and no other.
const NEW = { lgu_admin: ["overdue", "analytics"], coop_officer: ["overdue"], city_councilor: ["analytics"] };
const STAFF = ["lgu_admin", "coop_officer", "city_councilor"];
const items = (nav, role) => nav[role].flatMap((g) => g.items);

// ROLE_CAPABILITIES is plain data in the front end: read it from there, so "who acts" cannot drift.
const capabilities = () => {
  const m = JSX.match(/const ROLE_CAPABILITIES = (\{[\s\S]*?\n\});/);
  assert.ok(m, "ROLE_CAPABILITIES not found");
  return new Function(`return (${m[1]})`)();
};

test("R3-A1 no staff role has more than six menu items, and the other roles are unchanged", async () => {
  const { NAV_ITEMS: nav } = await load("navMap.js");
  const n = (r) => items(nav, r).length;
  assert.deepEqual([n("lgu_admin"), n("coop_officer"), n("city_councilor")], [6, 4, 6]);
  for (const r of STAFF) assert.ok(n(r) <= 6, r);
  assert.equal(n("super_admin"), 2);
  assert.equal(n("msme_borrower"), 4);
  // the names are the same for every staff role
  const names = (r) => items(nav, r).map((i) => i.label);
  assert.deepEqual(names("lgu_admin"), ["Home", "Applications", "Loans", "Borrowers", "Insights", "Admin"]);
  assert.deepEqual(names("coop_officer"), ["Home", "Applications", "Loans", "Borrowers"]);
  assert.deepEqual(names("city_councilor"), names("lgu_admin"));
  for (const r of STAFF) for (const g of nav[r]) assert.equal(g.group, "", "staff menus are one flat list");
});

test("R3-A4 every old page id still opens for the role that had it, and no role gains a page", async () => {
  const { NAV_ITEMS: nav, pagesOfMenu, locate } = await load("navMap.js");
  for (const [role, old] of Object.entries(OLD)) {
    const now = pagesOfMenu(nav[role]);
    for (const id of old) assert.ok(now.has(id), `${role} lost ${id}`);
    assert.deepEqual([...now].sort(), [...old, ...(NEW[role] || [])].sort(), `${role}: a page was added or removed`);
    for (const id of old) assert.ok(locate(role, id, nav), `${role}: ${id} has no home`);
  }
  assert.equal(locate("coop_officer", "councilor_dashboard", nav), null);
  assert.equal(locate("city_councilor", "collections", nav), null, "the councilor has no collections");
  assert.equal(locate("coop_officer", "logs", nav), null, "the Coop Officer has no activity log");
});

test("R3 a menu item's tabs are its aliases, with its own page first and no page in two places", async () => {
  const { NAV_ITEMS: nav, whereIs, locate, pagesOfRole, PAGE_ALIASES } = await load("navMap.js");
  for (const role of Object.keys(nav)) {
    const seen = new Set();
    for (const it of items(nav, role)) {
      assert.ok(it.id && it.label && it.icon, `${role}: ${JSON.stringify(it)}`);
      if (it.tabs) {
        assert.ok(it.tabs.length >= 2, `${role}/${it.id}: one tab is not a tab strip`);
        const own = it.tabs.find((t) => t.id === it.id);
        if (role !== "city_councilor" || it.id !== "dashboard") assert.equal(it.tabs[0].id, it.id, `${role}/${it.id}: its own page comes first`);
        // the tabs, then the page ids that used to be pages of their own and now open here (PAGE_ALIASES)
        const retired = (it.also || []).filter((id) => PAGE_ALIASES[id]);
        for (const id of retired) assert.equal(PAGE_ALIASES[id].to, it.id, `${role}: ${id} opens ${PAGE_ALIASES[id].to}, not ${it.id}`);
        assert.deepEqual((it.also || []).filter((id) => !PAGE_ALIASES[id]), it.tabs.filter((t) => t.id !== it.id).map((t) => t.id), `${role}/${it.id}`);
        assert.ok(own, `${role}/${it.id}: the item's own page is one of its tabs`);
      } else assert.ok(!it.also, `${role}/${it.id}: aliases without tabs`);
      for (const id of [it.id, ...(it.also || [])]) { assert.ok(!seen.has(id), `${role}: ${id} appears twice`); seen.add(id); }
    }
  }
  assert.equal(whereIs("coop_officer", "verification", nav), "Applications", "a retired page is named by the page that holds it now");
  assert.equal(whereIs("coop_officer", "ci", nav), "Applications", "the Credit Investigation tab is gone too: it is named by the page that holds it now");
  assert.equal(whereIs("lgu_admin", "collections", nav), "Loans › To collect");
  assert.equal(whereIs("lgu_admin", "accounts", nav), "Loans › All accounts");
  assert.equal(whereIs("lgu_admin", "dashboard", nav), "Home");
  assert.equal(whereIs("city_councilor", "councilor_dashboard", nav), "Home › Personal Fund");
  assert.equal(whereIs("city_councilor", "accounts", nav), "Loans", "no tabs: just the item");
  assert.equal(whereIs("super_admin", "settings", nav), "User Management");
  assert.equal(whereIs("coop_officer", "logs", nav), null);
  assert.deepEqual(pagesOfRole("coop_officer", nav).map(([id]) => id), ["dashboard", "applications", "ci_reports", "accounts", "collections", "overdue", "ocr", "borrowers", "map"], "Verification and Credit Investigation are no longer tabs");
});

test("R3-A6 the journey page has a row for every stage, in order, drawn from the role table and the menu", async () => {
  const { STAGES, BORROWER_STAGES, STATUS_STAGE, STAGE_GUIDE, statusesAt, NAV_ITEMS: nav, pagesOfMenu } = await load("navMap.js");
  assert.deepEqual(Object.keys(STAGE_GUIDE), STAGES, "a stage is missing, extra or out of order");
  assert.equal(BORROWER_STAGES.en.length, STAGES.length);
  assert.equal(BORROWER_STAGES.fil.length, STAGES.length);
  const caps = capabilities();
  const allCaps = new Set(Object.values(caps).flat());
  const staffPages = new Set(STAFF.flatMap((r) => [...pagesOfMenu(nav[r])]));
  for (const st of STAGES) {
    const g = STAGE_GUIDE[st];
    assert.ok(g.does.length > 40 && g.checks.length > 20, st);
    assert.ok(g.borrower.en.length > 20 && g.borrower.fil.length > 20, `${st}: the borrower's words`);
    assert.notEqual(g.borrower.en, g.borrower.fil);
    if (g.cap) {
      assert.ok(allCaps.has(g.cap), `${st}: ${g.cap} is not a capability`);
      assert.ok(STAFF.some((r) => caps[r].includes(g.cap)), `${st}: nobody holds ${g.cap}`);
    } else assert.ok(g.automatic, `${st}: no one acts and nothing says why`);
    assert.ok(staffPages.has(g.page), `${st}: page ${g.page} is in no staff menu`);
    assert.ok(statusesAt(st).length >= 1, `${st}: no status`);
  }
  // each status of a loan belongs to exactly one stage (a rejected application to none)
  const covered = STAGES.flatMap(statusesAt);
  assert.deepEqual(covered.sort(), Object.keys(STATUS_STAGE).filter((s) => STATUS_STAGE[s] >= 0).sort());
  assert.deepEqual(statusesAt("Active"), ["Active", "Overdue"]);
  assert.equal(STATUS_STAGE.Rejected, -1);
  // who acts, as the role table says it
  assert.ok(caps.coop_officer.includes(STAGE_GUIDE.Verification.cap) && !caps.lgu_admin.includes(STAGE_GUIDE.Verification.cap));
  assert.ok(caps.lgu_admin.includes(STAGE_GUIDE.Approval.cap) && !caps.coop_officer.includes(STAGE_GUIDE.Approval.cap));
});

test("R3 the front end reads the menu and the stages from one place", () => {
  assert.match(JSX, /from "\.\/shell\/navMap\.js"/);
  for (const name of ["NAV_ITEMS", "STAGES", "BORROWER_STAGES", "STATUS_STAGE"]) {
    assert.doesNotMatch(JSX, new RegExp(`^const ${name} = `, "m"), `${name} is defined in the front end as well as in navMap.js`);
  }
  // the page and its Help entry exist, and it is open to every role
  assert.match(JSX, /case "how_it_works":\s+return <HowItWorksPage/);
  assert.match(JSX, /\.concat\(\["how_it_works"\]\)/);
  assert.match(JSX, /onHow: \(\) => handleNav\("how_it_works"\)/);
});

test("R3-A3 the 'Pending Renewals' tile is gone", () => {
  assert.doesNotMatch(JSX, /["'`]Pending Renewals["'`]/);
});

test("R3 the top-bar search finds a tab by its name and opens that tab's page", async () => {
  const { NAV_ITEMS: nav } = await load("navMap.js");
  const { searchStaff } = await load("searchIndex.js");
  const find = (role, q) => searchStaff({ role, query: q, navItems: nav[role], data: {}, today: "2026-12-21" }).flatMap((g) => g.key === "pages" ? g.items : []);
  assert.deepEqual(find("coop_officer", "verification"), [], "no tab of that name any more: the quick filter 'To verify' finds the papers queue instead");
  assert.deepEqual(find("coop_officer", "credit investigation"), [], "no tab of that name any more: the quick filter 'Credit investigations to do' finds the queue instead");
  assert.deepEqual(find("lgu_admin", "to collect").map((i) => i.go.page), ["collections"]);
  assert.ok(find("lgu_admin", "all accounts").some((i) => i.go.page === "accounts"), "the item's own tab name finds the item");
  assert.deepEqual(find("lgu_admin", "loans").map((i) => i.go.page), ["accounts"], "no duplicate row for the item and its first tab");
  assert.deepEqual(find("coop_officer", "activity logs"), [], "a page the role does not have is not offered");
  assert.deepEqual(find("city_councilor", "personal fund").map((i) => i.go.page), ["councilor_dashboard"]);
  assert.deepEqual(find("super_admin", "user management").map((i) => i.go.page), ["settings"]);
});

test("R3 the tour offer is a first-run prompt on Home, not a banner on every page", () => {
  // shown only on a Home page, and leaving Home counts as "Later" for the session
  assert.match(JSX, /\(page === "dashboard" \|\| page === "councilor_dashboard"\) &&\s+<RoleTourOffer/);
  assert.match(JSX, /sessionStorage\.setItem\("dp_rtour_later", "1"\)[\s\S]{0,40}\} \}, \[page, user\]\)/);
});

test("R3 the staff stage tracker names the stages in full and says what a Pending file is waiting for", async () => {
  const { STAGES, trackerLabels, trackerNote } = await load("navMap.js");
  assert.deepEqual(trackerLabels(), ["Encoding", "Verification", "Credit investigation", "Approval", "Release", "Active", "Closed"], "'CI' is spelled out");
  assert.equal(trackerLabels().length, STAGES.length);
  assert.equal(trackerNote("Overdue", { staff: true }), " (overdue)");
  assert.equal(trackerNote("Overdue", { lang: "fil" }), " (lampas na sa takdang araw)");
  assert.equal(trackerNote("Pending", { staff: true }), " (encoded, waiting for the papers check)");
  assert.equal(trackerNote("Pending", { staff: false }), "", "a borrower's tracker says 'Received', which needs no note");
  for (const st of ["Under Verification", "Under CI", "Approved", "Released", "Active", "Closed", "Rejected"]) assert.equal(trackerNote(st, { staff: true }), "", st);
  const body = JSX.slice(JSX.indexOf("function StageTracker("), JSX.indexOf("function StageTracker(") + 1600);
  assert.match(body, /labels = TRACKER_LABELS/);
  assert.match(body, /\{labels\[prog\.step - 1\]\}\{trackerNote\(status, \{ lang, staff \}\)\}/);
  assert.match(body, /const staff = labels === TRACKER_LABELS;/);
});
