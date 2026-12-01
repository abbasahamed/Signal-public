// Phase 04 screenshots. Completed views use GENUINE measurements (real provider, no mock).
// The error view blocks the provider host, exercising the real failure path. Usage:
//   next start -p 3200 & node scripts/capture-diagnose.mjs <outDir> [ready|live|all]
import { chromium, devices } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-04"; const what = process.argv[3] ?? "all";
const BASE = "http://localhost:3200/?w=diagnose";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = { ...devices["iPhone 13"] }; delete mobile.defaultBrowserType;
async function open(opts, theme) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  const page = await ctx.newPage(); await page.goto(BASE); await page.getByTestId("diag-start").waitFor(); await page.waitForTimeout(300);
  return { ctx, page };
}
const run = async (page) => { await page.getByTestId("diag-start").click(); await page.waitForSelector('[data-testid="diag-status"][data-phase="completed"], [data-testid="diag-status"][data-phase="failed"]', { timeout: 90000 }); await page.waitForTimeout(300); };
const log = async (page, name) => console.log(name, JSON.stringify({ down: await page.getByTestId("diag-down").locator(".diag-figure-value").innerText(), up: await page.getByTestId("diag-up").locator(".diag-figure-value").innerText(), metrics: (await page.getByTestId("diag-metrics").innerText()).replace(/\s+/g, " "), status: await page.getByTestId("diag-status").innerText() }));
if (what !== "live") {
  for (const t of ["dark", "light"]) { const d = await open(desktop, t); await d.page.screenshot({ path: `${OUT}/desktop-ready-${t}.png` }); await d.ctx.close(); }
  const m = await open(mobile, "dark"); await m.page.screenshot({ path: `${OUT}/mobile-ready.png` }); await m.ctx.close();
  const e = await open(desktop, "light"); await e.page.route("**/speed.cloudflare.com/**", (r) => r.abort("internetdisconnected")); await run(e.page);
  await e.page.screenshot({ path: `${OUT}/error-state.png` }); await e.ctx.close();
}
if (what === "testdata") {
  // CONTROLLED FIXTURE, clearly labelled: shows how findings render for a degraded connection.
  const ctx = await b.newContext({ ...desktop, colorScheme: "light" });
  await ctx.addInitScript(() => { window.__SIGNAL_TEST_MODE = "bufferbloat"; });
  await ctx.addInitScript({ path: process.env.MOCK_JS }); // compiled from tests/e2e/mock-provider.ts
  const page = await ctx.newPage(); await page.goto(BASE); await run(page);
  await page.evaluate(() => { const d = document.createElement("div"); d.textContent = "TEST DATA — mock provider fixture, not a measurement"; d.style.cssText = "position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:99;background:#B3261E;color:#fff;font:600 14px system-ui;padding:8px 14px;border-radius:6px"; document.body.appendChild(d); });
  await page.getByTestId("doctor").scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/diagnostic-findings-TEST-DATA.png` }); await ctx.close();
}
if (what === "live" || what === "all") {
  for (const t of ["dark", "light"]) {
    const d = await open(desktop, t); await run(d.page); await log(d.page, `desktop-${t}`);
    await d.page.screenshot({ path: `${OUT}/desktop-completed-${t}.png` });
    if (t === "dark") { await d.page.getByTestId("doctor").scrollIntoViewIfNeeded(); await d.page.waitForTimeout(200); await d.page.screenshot({ path: `${OUT}/diagnostic-findings.png` }); }
    await d.ctx.close();
  }
  const m = await open(mobile, "light"); await run(m.page); await log(m.page, "mobile-light");
  await m.page.evaluate(() => { const el = document.querySelector('[data-testid="diag-results"]'); const sc = document.querySelector('[data-testid="diagnose"]'); sc.scrollTo(0, el.offsetTop - 84); }); await m.page.waitForTimeout(200);
  await m.page.screenshot({ path: `${OUT}/mobile-completed.png` }); await m.ctx.close();
}
await b.close();
