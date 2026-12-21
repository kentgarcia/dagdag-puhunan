"use strict";
// R3 5.2: Insights has three tabs, Overview, Analytics and Reports. What the Reports page held as tabs is split between them; links that
// still name the old tabs land in the right place (src/shell/navMap.js), and the pages are drawn as described here.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const JSX = fs.readFileSync(path.join(ROOT, "src/dagdagpuhunan-system.jsx"), "utf8");
const load = (f) => import(pathToFileURL(path.join(ROOT, "src/shell", f)).href);
const fnBody = (name) => {
  const a = JSX.indexOf(`function ${name}(`);
  assert.ok(a > 0, name);
  const rest = JSX.slice(a + 10), next = rest.search(/\n(function |const [A-Za-z_]+ = |class |\/\/ ─── )/);
  return rest.slice(0, next);
};

let N, K;
test.before(async () => { N = await load("navMap.js"); K = await load("kausapUi.js"); });
const insights = (role) => N.NAV_ITEMS[role][0].items.find((i) => i.id === "monitoring");

test("R3 Insights holds Overview, Analytics and Reports for the LGU Admin and the Councilor, and the Coop Officer has none of it", () => {
  for (const role of ["lgu_admin", "city_councilor"]) {
    assert.deepStrictEqual(insights(role).tabs.map((t) => [t.id, t.label]), [["monitoring", "Overview"], ["analytics", "Analytics"], ["reports", "Reports"]], role);
    assert.strictEqual(insights(role).label, "Insights");
  }
  assert.strictEqual(insights("coop_officer"), undefined);
  assert.strictEqual(N.whereIs("lgu_admin", "analytics"), "Insights › Analytics");
  assert.strictEqual(N.whereIs("lgu_admin", "monitoring"), "Insights › Overview");
  assert.strictEqual(N.whereIs("city_councilor", "reports"), "Insights › Reports");
  assert.strictEqual(N.locate("coop_officer", "analytics"), null);
  assert.strictEqual(N.locate("msme_borrower", "analytics"), null);
  assert.strictEqual(N.locate("super_admin", "analytics"), null, "the System Administrator sees no Insights");
  assert.strictEqual(K.AREA_OF_PAGE.analytics, "reports");
});

test("R3 a link that still names a tab of Reports that became a page lands on that page, with its own filter intact", () => {
  assert.deepStrictEqual(N.REPORT_TAB_PAGES, { analytics: "analytics", insights: "monitoring" });
  const f = { tab: "analytics", view: "trend", label: "Monthly trend" };
  assert.deepStrictEqual(N.resolvePage("reports", f), { page: "analytics", filter: f }, "the figures Kausap links to");
  const g = { tab: "insights", label: "Insights" };
  assert.deepStrictEqual(N.resolvePage("reports", g), { page: "monitoring", filter: g }, "the insights are the start of the Overview");
  // the tabs Reports still has stay on it, and other pages are left alone
  for (const tab of ["generate", "records"]) assert.deepStrictEqual(N.resolvePage("reports", { tab, type: "overdue" }), { page: "reports", filter: { tab, type: "overdue" } }, tab);
  assert.deepStrictEqual(N.resolvePage("reports", null), { page: "reports", filter: null });
  assert.deepStrictEqual(N.resolvePage("reports", {}), { page: "reports", filter: {} });
  assert.deepStrictEqual(N.resolvePage("accounts", { tab: "analytics" }), { page: "accounts", filter: { tab: "analytics" } }, "only Reports had those tabs");
  assert.deepStrictEqual(N.resolvePage("analytics", null), { page: "analytics", filter: null });
});

test("R3 the Overview starts with what needs attention, then how the programme stands; Analytics is a page; Reports keeps Generate and Data tables", () => {
  const mon = fnBody("MonitoringPage");
  assert.match(mon, /title="Overview" subtitle="What needs attention, and how the programme stands/);
  assert.ok(mon.indexOf("<ReportsInsightsTab store={store} />") > 0 && mon.indexOf("<ReportsInsightsTab store={store} />") < mon.indexOf('data-testid="monitoring-kpis"'), "the insights come first");
  assert.match(mon, />How the programme stands<\/h2>/);
  const an = fnBody("AnalyticsPage");
  assert.match(an, /title="Analytics"/);
  assert.match(an, /const nf = store\.navFilter\?\.page === "analytics" \? store\.navFilter : null;/);
  assert.match(an, /<ReportsAnalyticsTab store=\{store\} focusIn=\{nf\?\.tab === "analytics" \? nf : null\} \/>/, "a link's focus (the trend) still reaches the tab");
  assert.match(JSX, /case "analytics":\s+return <AnalyticsPage\s+store=\{S\} \/>;/);
  const rep = fnBody("ReportsPage");
  assert.match(JSX, /const REPORT_PAGE_TABS = \["generate", "records"\];/);
  assert.match(rep, /useState\(REPORT_PAGE_TABS\.includes\(nf\?\.tab\) \? nf\.tab : "generate"\)/);
  assert.match(rep, /const tabs = \[\["generate","Generate a report",[^\]]*\],\["records","Data tables",/);
  assert.doesNotMatch(rep, /ReportsAnalyticsTab|ReportsInsightsTab|"insights"|"analytics"/, "Reports no longer draws either");
  assert.doesNotMatch(JSX, /Reports › Insights|Reports › Analytics/, "no text sends anyone to the old place");
});

test("R3 help, tour and Kausap know the new pages", () => {
  assert.match(JSX, /^  monitoring: \{ staff:"The Overview\./m);
  assert.match(JSX, /^  analytics: \{ staff:"The figures for any period you choose/m);
  assert.match(JSX, /^  reports: \{ staff:"The seven formal reports/m);
  assert.match(JSX, /const ANALYTICS_TOUR = \[/);
  assert.match(JSX, /analytics: ANALYTICS_TOUR, logs: LOGS_TOUR/, "the LGU Admin's tour");
  assert.match(JSX, /map: MAP_TOUR, analytics: ANALYTICS_TOUR, logs: LOGS_TOUR/, "the Councilor's tour");
  assert.strictEqual((JSX.match(/\{ css:'\[data-testid="insights-rail"\]' \}/g) || []).length, 2, "both Overview tours point at the insights");
  assert.match(JSX, /const REPORT_TOUR = \[\s*\{ t:\[\{ button:\/\^Generate a report\$\/ \}\]/);
  assert.match(JSX, /button:\/\^Data tables\$\//);
  assert.ok(JSX.includes('data-testid="insights-rail"') && JSX.includes('data-testid="compare-periods"'), "what the tours point at is on the pages");
  const kausap = fs.readFileSync(path.join(ROOT, "backend/src/lib/kausap.js"), "utf8");
  assert.ok(kausap.includes("From the same insight rules as Insights › Overview"));
  assert.ok(JSX.includes("From the same insight rules as Insights › Overview"), "the two copies of Kausap say the same");
});
