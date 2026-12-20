// TOUR1 · every role's "Tour of all my pages" walked in a real browser (demo mode).
const { chromium } = require("/opt/npm-tools/node_modules/playwright");
const OUT = "/home/claude/shots/tour1";
// Passwords come from the environment (DEMO_PW_LGU_ADMIN, DEMO_PW_COOP_OFFICER, ...): they are
// not kept in the repository. Read them from the demo accounts list on the demo sign-in page.
const ROLES = [["lgu_admin","maria.santos.demo@example.com",process.env.DEMO_PW_LGU_ADMIN],["coop_officer","jose.reyes.demo@example.com",process.env.DEMO_PW_COOP_OFFICER],
  ["city_councilor","hon.ligaya.demo@example.com",process.env.DEMO_PW_CITY_COUNCILOR],["super_admin","ramon.castillo.demo@example.com",process.env.DEMO_PW_SUPER_ADMIN],["msme_borrower","imelda.v.demo@example.com",process.env.DEMO_PW_MSME_BORROWER]];
let pass = 0, fail = 0; const ok = (l, c, extra = "") => { c ? pass++ : fail++; console.log(`${c ? "ok  " : "FAIL"}  ${l}${extra ? "  — " + extra : ""}`); };
async function signIn(p, email, pw) {
  await p.locator('input[type="email"]').fill(email); await p.locator('input[type="password"]').fill(pw);
  const t = await p.locator("label", { hasText: "Verify you're human" }).textContent(); const [a, b] = t.match(/(\d+) \+ (\d+)/).slice(1).map(Number);
  await p.getByLabel("Verification answer").fill(String(a + b)); await p.getByRole("button", { name: "Sign In", exact: true }).click();
  await p.waitForTimeout(1500);
  if (await p.locator('input[type="password"]').count() >= 2 && !(await p.locator('nav[aria-label="Main menu"]').count())) {
    const pw2 = p.locator('input[type="password"]'); const n = await pw2.count();
    for (let i = 0; i < n; i++) await pw2.nth(i).fill(i === 0 && n === 3 ? pw : "Brand-New-Pass-2026!");
    await p.locator('button[type="submit"], button:has-text("Save"), button:has-text("Set")').first().click(); await p.waitForTimeout(1200);
  }
  await p.waitForSelector('[data-testid="pin-step"], nav[aria-label="Main menu"]', { timeout: 20000, state: "attached" });
  if (await p.locator('[data-testid="pin-step"]').count()) { await p.locator("#pin-1").fill("482915"); if (await p.locator("#pin-2").count()) await p.locator("#pin-2").fill("482915"); await p.locator('[data-testid="pin-submit"]').click(); }
  await p.waitForTimeout(1500);
  if (await p.locator("#fpc-current").count()) {   // a first sign-in with a temporary password
    await p.locator("#fpc-current").fill(pw); await p.locator("#fpc-new").fill("Brand-New-Pass-2026!"); await p.locator("#fpc-again").fill("Brand-New-Pass-2026!");
    await p.locator("#fpc-again").press("Enter"); await p.waitForTimeout(1800);
  }
}
const counts = p => p.evaluate(() => { try { const s = JSON.parse(localStorage.getItem("dp_app_state_v2") || localStorage.getItem("dp_state") || "null"); return JSON.stringify(Object.keys(localStorage).sort().filter(k => !/tour|rtour|walk|lang|display|theme|pins|session/.test(k)).map(k => [k, (localStorage.getItem(k) || "").length])); } catch { return ""; } });
(async () => {
  const b = await chromium.launch(); const errs = [];
  for (const [role, email, pw] of ROLES) for (const vp of (role === "lgu_admin" ? [[1366, 900], [390, 844]] : [[1366, 900]])) {
    const phone = vp[0] < 500;
    const p = await (await b.newContext({ viewport: { width: vp[0], height: vp[1] } })).newPage();
    p.on("pageerror", e => errs.push(`${role}: ${e.message}`));
    await p.goto("http://127.0.0.1:8777/web/index.html"); await p.waitForTimeout(600);
    await signIn(p, email, pw);
    const tag = `${role}${phone ? " (phone)" : ""}`;
    const offered = await p.locator('[data-testid="rtour-offer"]').count() === 1;
    ok(`${tag}: the tour is offered once, inside the page`, offered);
    if (!offered) { console.log("   screen:", (await p.locator("body").innerText()).slice(0, 300).replace(/\s+/g, " ")); await p.close(); continue; }
    const before = await counts(p);
    await p.locator('[data-testid="rtour-offer-start"]').click(); await p.waitForTimeout(900);
    if (role === "msme_borrower") {
      ok(`${tag}: Start opens the borrower's own tour`, await p.locator('[data-testid="btour"]').count() === 1);
      await p.close(); continue;
    }
    const seen = [], noSpot = []; let guard = 0, autoTried = false;
    while (guard++ < 90) {
      if (!(await p.locator('[data-testid="rtour"]').count())) break;
      await p.waitForTimeout(250);
      await p.waitForFunction(() => !/Looking at this page/.test(document.querySelector('[data-testid="rtour"]')?.textContent || ""), null, { timeout: 4000 }).catch(() => {});
      await p.waitForTimeout(250);
      if (!(await p.locator('[data-testid="rtour"]').count())) break;
      const info = await p.evaluate(() => ({ title: document.getElementById("rtour-title")?.textContent || "", head: document.querySelector('[data-testid="rtour"]')?.textContent.slice(0, 80) || "",
        spot: document.querySelectorAll(".walk-target").length, hint: !!document.querySelector('[data-testid="rtour-hint"]') }));
      seen.push(info.title); if (!info.spot) noSpot.push(info.title);
      if (seen.length === 3 && !phone) await p.locator('[data-testid="rtour"]').screenshot({ path: `${OUT}/${role}-step3.png` }).catch(() => {});
      // once per role: open the glowing menu item by hand; the tour must move on by itself
      if (info.hint && !autoTried && !phone && /^Open /.test(info.title) && seen.length > 2) {
        autoTried = true; const label = info.title.replace(/^Open /, "");
        await p.locator('[data-tour^="nav-"].walk-target').click(); await p.waitForTimeout(1900);
        const t2 = await p.evaluate(() => document.getElementById("rtour-title")?.textContent || "");
        ok(`${tag}: clicking the glowing "${label}" moves the tour on by itself`, t2 && t2 !== info.title, `now "${t2}"`);
        continue;
      }
      const fin = p.locator('[data-testid="rtour-finish"]');
      if (await fin.count()) { await fin.click(); break; }
      await p.locator('[data-testid="rtour-next"]').click(); await p.waitForTimeout(phone ? 900 : 700);
    }
    const pages = seen.filter(t => /^Open /.test(t)).map(t => t.slice(5));
    console.log(`   ${tag}: ${seen.length} steps; pages: ${pages.join(", ")}`);
    console.log(`   steps: ${seen.filter(t => !/^Open /.test(t)).join(" | ")}`);
    ok(`${tag}: the tour finishes (Finish pressed, tour closed)`, !(await p.locator('[data-testid="rtour"]').count()) && guard < 90);
    ok(`${tag}: every step had its part spotlighted`, noSpot.length === 0, noSpot.join("; "));
    ok(`${tag}: the tour changed no records`, (await counts(p)) === before);
    await p.locator('[data-testid="help-open"]').click(); await p.waitForTimeout(200);
    ok(`${tag}: Help shows the tour as done`, /Tour of all my pages\s*✓ done/.test(await p.locator('[data-testid="help-menu"]').textContent()));
    ok(`${tag}: the offer does not come back`, await p.locator('[data-testid="rtour-offer"]').count() === 0);
    await p.close();
  }
  ok("no page errors", errs.length === 0, errs.slice(0, 3).join(" / "));
  console.log(`TOUR1 browser: ${pass} passed, ${fail} failed`); await b.close();
})();
