// NOTIF1 · one click on a loan or application notice lands on that record, for the LGU Admin,
// Coop Officer and City Councilor (demo mode, real browser).
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const OUT = "/home/claude/shots/notif1";
// Passwords come from the environment (DEMO_PW_LGU_ADMIN, DEMO_PW_COOP_OFFICER, ...): they are
// not kept in the repository. Read them from the demo accounts list on the demo sign-in page.
const ROLES = [["lgu_admin","maria.santos.demo@example.com",process.env.DEMO_PW_LGU_ADMIN],["coop_officer","jose.reyes.demo@example.com",process.env.DEMO_PW_COOP_OFFICER],
  ["city_councilor","hon.ligaya.demo@example.com",process.env.DEMO_PW_CITY_COUNCILOR]];
let pass = 0, fail = 0; const ok = (l, c, extra = "") => { c ? pass++ : fail++; console.log(`${c ? "ok  " : "FAIL"}  ${l}${extra ? "  — " + extra : ""}`); };
const NOW = new Date().toISOString();
const SEED = [
  { id: 99001, type:"disbursement", title:"Loan Released", message:"DP-2026-0008 — ₱25,000 released to Evangeline S. Dela Cruz.", module:"collections", page:"collections", recordLabel:"DP-2026-0008", createdAt: NOW, read:false },
  { id: 99002, type:"approval", title:"Application Approved", message:"DP-2026-0042 (Norma L. Malabanan) is now Approved.", module:"applications", page:"applications", recordLabel:"DP-2026-0042", createdAt: NOW, read:false },
];
async function signIn(p, email, pw) {
  await p.locator('input[type="email"]').fill(email); await p.locator('input[type="password"]').fill(pw);
  const t = await p.locator("label", { hasText: "Verify you're human" }).textContent(); const [a, b] = t.match(/(\d+) \+ (\d+)/).slice(1).map(Number);
  await p.getByLabel("Verification answer").fill(String(a + b)); await p.getByRole("button", { name: "Sign In", exact: true }).click();
  await p.waitForSelector('[data-testid="pin-step"], nav[aria-label="Main menu"]', { timeout: 20000, state: "attached" });
  if (await p.locator('[data-testid="pin-step"]').count()) { await p.locator("#pin-1").fill("482915"); if (await p.locator("#pin-2").count()) await p.locator("#pin-2").fill("482915"); await p.locator('[data-testid="pin-submit"]').click(); }
  await p.waitForSelector('nav[aria-label="Main menu"]', { timeout: 20000, state: "attached" }); await p.waitForTimeout(1200);
  const skip = p.locator('[data-testid="rtour-offer"] button', { hasText: /not now|later|no thanks|skip/i });
  if (await skip.count()) await skip.first().click().catch(() => {});
}
async function openBell(p) { await p.getByRole("button", { name: /^Notifications/ }).click(); await p.waitForTimeout(400); }
(async () => {
  const b = await chromium.launch(); const errs = [];
  for (const [role, email, pw] of ROLES) {
    const p = await (await b.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
    p.on("pageerror", e => errs.push(`${role}: ${e.message}`));
    await p.goto("http://127.0.0.1:8777/web/index.html"); await p.waitForTimeout(800);
    await p.evaluate(s => { const cur = JSON.parse(localStorage.getItem("dp_notifications") || "[]"); localStorage.setItem("dp_notifications", JSON.stringify([...s, ...cur.filter(n => !s.some(x => x.id === n.id))])); }, SEED);
    await p.reload(); await p.waitForTimeout(800);
    await signIn(p, email, pw);
    // 1 · Loan Released → the loan account, filtered to that loan
    await openBell(p);
    const item = p.locator('[data-testid="notif-item"]', { hasText: "Loan Released" }).first();
    const link = (await item.locator('[data-testid="notif-link"]').textContent().catch(() => "")) || "";
    ok(`${role}: the Loan Released notice says where it goes`, /Open loan DP-2026-0008/.test(link), link.trim());
    await item.click(); await p.waitForTimeout(1200);
    const chip = (await p.locator('[data-testid="nav-filter"]').textContent().catch(() => "")) || "";
    const body = await p.locator("body").innerText().catch(() => "");
    ok(`${role}: one click opens Loans & Collections showing only DP-2026-0008`, /Loan Released · DP-2026-0008/.test(chip) && /: 1 record(?!s)/.test(chip) && /Showing 1.1 of 1 accounts/.test(body) && body.includes("DP-2026-0008"), chip.replace(/\s+/g, " ").trim());
    await p.screenshot({ path: `${OUT}/${role}-loan.png` });
    // 2 · Application Approved → the application file opened
    await openBell(p);
    const app = p.locator('[data-testid="notif-item"]', { hasText: "DP-2026-0042" }).first();
    ok(`${role}: the approval notice says "Open application DP-2026-0042"`, /Open application DP-2026-0042/.test(await app.locator('[data-testid="notif-link"]').textContent().catch(() => "")));
    await app.press("Enter"); await p.waitForTimeout(1200);   // keyboard works too
    const dlg = await p.locator('[role="dialog"]').filter({ hasText: "DP-2026-0042" }).count();
    const chip2 = (await p.locator('[data-testid="nav-filter"]').textContent().catch(() => "")) || "";
    ok(`${role}: Enter on it opens the Applications page at DP-2026-0042`, dlg > 0 || /DP-2026-0042/.test(chip2), `dialog ${dlg}, chip "${chip2.replace(/\s+/g, " ").trim()}"`);
    await p.screenshot({ path: `${OUT}/${role}-application.png` });
    await p.close();
  }
  ok("no page errors", errs.length === 0, errs.slice(0, 3).join(" | "));
  console.log(`NOTIF1 browser: ${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0);
})();
