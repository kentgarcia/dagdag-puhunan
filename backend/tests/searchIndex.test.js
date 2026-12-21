// The top-bar search: each role finds only what its menu gives it.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "../../src/shell/searchIndex.js")).href);
const nav = (...ids) => [{ group: "x", items: ids.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1), icon: id })) }];
const NAV = {
  lgu_admin: nav("dashboard", "applications", "borrowers", "accounts", "map", "logs", "settings"),
  coop_officer: nav("dashboard", "applications", "verification", "ci", "borrowers", "accounts", "map"),
  city_councilor: nav("dashboard", "applications", "borrowers", "accounts", "logs", "settings"),
  super_admin: nav("settings", "logs"),
};
const data = {
  apps: [
    { id: 1, ref: "DP-2026-0001", name: "Imelda Mendiola", business: "Sari-sari", barangay: "Landayan", status: "Released", contact: "0917 123 4567" },
    { id: 2, ref: "DP-2026-0002", name: "Efren Cariño", business: "Tricycle", barangay: "Nueva", status: "Under CI", ciDecision: { recommendation: "Approve" } },
    { id: 3, ref: "DP-2026-0003", name: "Ana Reyes", business: "Bakery", barangay: "Pacita 1", status: "Under Verification" },
  ],
  repayments: [
    { ref: "DP-2026-0001", name: "Imelda Mendiola", barangay: "Landayan", status: "Overdue", collector: "Jose Reyes", balance: 5000, dueDate: "2026-12-01" },
    { ref: "DP-2026-0009", name: "Pedro Cruz", barangay: "Nueva", status: "Active", collector: "Jose Reyes", balance: 800, dueDate: "2026-12-24" },
  ],
  borrowers: [{ borrowerId: "BRW-2026-0001", name: "Imelda Mendiola", business: "Sari-sari", barangay: "Landayan", contact: "0917 123 4567" }],
  users: [
    { id: 7, name: "Jose Reyes", username: "jose.reyes", email: "jose@x.ph", role: "coop_officer", office: "Coop A", status: "Active" },
    { id: 8, name: "Lito Off", username: "lito", email: "lito@x.ph", role: "coop_officer", status: "Inactive" },
  ],
  logs: [{ id: 1, action: "Released loan", user: "Maria Santos", record: "DP-2026-0001", module: "Applications", time: "2026-12-10 09:00" }],
};
const run = async (role, query) => (await load()).searchStaff({ role, query, navItems: NAV[role], data, today: "2026-12-20" });
const keys = (g) => g.map((x) => x.key);

test("LGU Admin finds applications, loans, borrowers, accounts and logs by one reference", async () => {
  const g = await run("lgu_admin", "DP-2026-0001");
  assert.deepEqual(keys(g).sort(), ["applications", "loans", "logs"]);
  const b = await run("lgu_admin", "imelda");
  assert.ok(keys(b).includes("borrowers") && keys(b).includes("applications") && keys(b).includes("loans"));
});

test("accents and spacing do not matter", async () => {
  const g = await run("lgu_admin", "  carino ");
  assert.equal(g.find((x) => x.key === "applications").items[0].title, "DP-2026-0002 · Efren Cariño");
});

test("a mobile number finds the person", async () => {
  const g = await run("lgu_admin", "09171234567");
  assert.ok(keys(g).includes("borrowers"));
});

test("an application opens its file, a loan opens that loan, a borrower opens the profile", async () => {
  const g = await run("lgu_admin", "imelda");
  const go = (k) => g.find((x) => x.key === k).items[0].go;
  assert.deepEqual([go("applications").page, go("applications").filter.openRef], ["applications", "DP-2026-0001"]);
  assert.deepEqual(go("loans").filter.refs, ["DP-2026-0001"]);
  assert.equal(go("borrowers").filter.openBorrowerId, "BRW-2026-0001");
});

test("Coop Officer gets applications and borrowers but never accounts, users or the log", async () => {
  const g = await run("coop_officer", "imelda");
  assert.ok(keys(g).includes("applications") && keys(g).includes("borrowers"));
  assert.ok(keys(g).includes("loans"));   // coop has Loan Accounts in its menu
  const u = await run("coop_officer", "jose");
  assert.ok(!keys(u).includes("users") && !keys(u).includes("logs"));
});

test("System Administrator finds accounts and the log, and no borrower, application or loan", async () => {
  for (const q of ["imelda", "DP-2026-0001", "landayan", "overdue", "sari"]) {
    const g = await run("super_admin", q);
    for (const k of keys(g)) assert.ok(["users", "logs", "pages", "shortcuts"].includes(k), `${q} → ${k}`);
    for (const grp of g) for (const it of grp.items) assert.ok(!["applications", "accounts", "borrowers"].includes(it.go.page), `${q} → ${it.go.page}`);
  }
  const g = await run("super_admin", "jose");
  assert.deepEqual(g.find((x) => x.key === "users").items[0].go.filter.q, "jose.reyes");
  const e = await run("super_admin", "");
  assert.ok(!JSON.stringify(e).includes("DP-2026"));
});

test("City Councilor searches the same records but is offered no release shortcut", async () => {
  const e = await run("city_councilor", "");
  assert.ok(!JSON.stringify(e).includes("released"));
  assert.ok(keys(await run("city_councilor", "pedro")).includes("loans"));
});

test("empty box suggests ready-made filters that are not empty", async () => {
  const g = await run("lgu_admin", "");
  assert.equal(g[0].key, "shortcuts");
  const od = g[0].items.find((i) => i.id === "sc-overdue");
  assert.deepEqual(od.go.filter.refs, ["DP-2026-0001"]);
  assert.ok(g[0].items.find((i) => i.id === "sc-decide"));
});

test("typing a word brings up its quick filter", async () => {
  const g = await run("lgu_admin", "overdue");
  assert.equal(g[0].key, "shortcuts");
  const c = await run("coop_officer", "verif");
  const v = c[0].items.find((i) => i.id === "sc-verify");
  assert.ok(v, "the shortcut is there for the Coop Officer");
  assert.equal(v.go.page, "applications", "Verification is the Applications list now");
  assert.equal(v.go.filter.papers, true, "on the files waiting for their papers");
  assert.deepEqual(v.go.filter.refs, data.apps.filter((a) => a.status === "Pending" || a.status === "Under Verification").map((a) => a.ref));
});

test("a reference hit ranks above a name hit", async () => {
  const d = { ...data, apps: [{ id: 9, ref: "DP-2026-0100", name: "DP-2026-0003 fan", status: "Pending" }, ...data.apps] };
  const g = (await load()).searchStaff({ role: "lgu_admin", query: "DP-2026-0003", navItems: NAV.lgu_admin, data: d, today: "2026-12-20" });
  assert.equal(g.find((x) => x.key === "applications").items[0].title.startsWith("DP-2026-0003"), true);
});

test("log results are capped and offer the full log", async () => {
  const logs = Array.from({ length: 9 }, (_, i) => ({ id: i, action: "Viewed", user: "A", record: "DP-2026-0001", time: `2026-12-1${i} 09:00` }));
  const g = (await load()).searchStaff({ role: "lgu_admin", query: "viewed", navItems: NAV.lgu_admin, data: { ...data, logs }, today: "2026-12-20" });
  const items = g.find((x) => x.key === "logs").items;
  assert.equal(items.length, 4);
  assert.match(items[3].title, /See all 9/);
});

test("a borrower finds their own payments by receipt, date or amount, and gets their documents", async () => {
  const { searchBorrower } = await load();
  const repay = { loaned: 10000, balance: 5050, due: 850, dueDate: "2026-12-30", paymentHistory: [{ date: "2026-11-30", amount: 850, receipt: "OR-1234" }, { date: "2026-10-30", amount: 850 }] };
  const docs = [{ id: 5, docType: "Barangay Clearance", fileName: "clearance.pdf" }];
  assert.ok(searchBorrower({ query: "OR-1234", repay, docs }).some((r) => r.id.startsWith("pay-")));
  assert.ok(searchBorrower({ query: "2026-10", repay, docs }).some((r) => r.id.startsWith("pay-")));
  assert.equal(searchBorrower({ query: "clearance", repay, docs })[0].go.page, "my_docs");
  assert.ok(searchBorrower({ query: "next", repay, docs })[0].title.includes("850"));
  assert.ok(searchBorrower({ query: "susunod", repay, docs, lang: "fil" })[0].title.startsWith("Susunod"));
  assert.deepEqual(searchBorrower({ query: "next", repay: null, docs: [] }), []);
});
