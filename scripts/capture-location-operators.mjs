// Phase 08.4.1 screenshots. Geolocation: SYNTHETIC fixture (12.8234, 80.0456, ±120 m). Operators: REAL dataset.
// While the map follows the device the online basemap is paused (Phase 07 privacy), so located views show the local canvas.
// Usage: next start -p 3200 & node scripts/capture-location-operators.mjs <outDir>
import { chromium } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-08-4-1";
const B = "http://localhost:3200";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const FIX = { latitude: 12.8234, longitude: 80.0456, accuracy: 120 };
async function open(opts, theme, path, { geo = true, deny = false } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme, permissions: geo && !deny ? ["geolocation"] : [], geolocation: geo && !deny ? FIX : undefined });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  if (deny) await ctx.addInitScript(() => { navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: 1, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), 30); });
  const page = await ctx.newPage();
  await page.goto(B + path);
  await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded(), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  return { ctx, page };
}
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const settle = (p) => p.evaluate(() => new Promise((r) => { const m = window.__signal.map; if (!m.isMoving()) setTimeout(r, 400); else m.once("idle", () => setTimeout(r, 200)); }));
const sheet = async (p, s) => { const h = p.getByTestId("sheet-handle"); if (!(await h.isVisible())) return; for (let i = 0; i < 3 && (await p.getByTestId("context-panel").getAttribute("data-sheet")) !== s; i++) { await h.click(); await p.waitForTimeout(350); } };

for (const t of ["light", "dark"]) {
  const { ctx, page } = await open(desktop, t, "/");
  await page.getByTestId("locate").click(); await page.getByTestId("loc-inside").waitFor(); await settle(page);
  await page.evaluate(() => window.__signal.map.jumpTo({ zoom: 14.2 })); await settle(page);
  await shot(page, `explore-location-${t}`);
  if (t === "light") {
    await page.getByTestId("loc-scan").click(); await page.getByTestId("scan-result").waitFor(); await settle(page);
    await shot(page, "scan-around-me");
    await page.getByTestId("scan-nearest-note").scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
    await shot(page, "scan-around-me-nearest");
  }
  await ctx.close();
}
{ const { ctx, page } = await open(desktop, "light", "/?scan=12.82%2C80.04%2C2000", { geo: false }); await page.getByTestId("scan-operators").scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot(page, "operator-distribution"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/", { geo: false });
  await page.getByTestId("search").fill("Aircell"); await page.getByRole("option").first().click(); await page.waitForTimeout(500); await shot(page, "cell-detail-operator"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "dark", "/?w=compare&a=Airtel&b=Hutch%2FVodafone+%28legacy%29", { geo: false }); await page.waitForTimeout(400); await shot(page, "network-compare-brands"); await ctx.close(); }
{ const { ctx, page } = await open(phone, "light", "/");
  await page.getByTestId("locate").click(); await page.getByTestId("loc-inside").waitFor(); await sheet(page, "peek"); await settle(page); await shot(page, "mobile-explore-location");
  await sheet(page, "half"); await page.getByTestId("loc-scan").click(); await page.getByTestId("scan-result").waitFor(); await settle(page); await shot(page, "mobile-scan-around-me"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/", { deny: true }); await page.getByTestId("locate").click(); await page.getByTestId("loc-denied").waitFor(); await page.waitForTimeout(300); await shot(page, "location-denied"); await ctx.close(); }
await b.close();
