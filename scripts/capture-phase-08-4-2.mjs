// Phase 08.4.2 screenshots. Geolocation: SYNTHETIC fixture (12.8234, 80.0456, ±900 m, desktop-like). Operators: REAL dataset.
// Usage: next start -p 3200 & node scripts/capture-phase-08-4-2.mjs <outDir>
import { chromium } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-08-4-2/after";
const B = process.env.BASE ?? "http://localhost:3200";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const FIX = { latitude: 12.8234, longitude: 80.0456, accuracy: 900 };
async function open(opts, theme, path, { deny = false } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme, permissions: deny ? [] : ["geolocation"], geolocation: deny ? undefined : FIX });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  if (deny) await ctx.addInitScript(() => { navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: 1, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), 30); });
  const page = await ctx.newPage();
  await page.goto(B + path);
  await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded() && window.__signal.records().length, null, { timeout: 30000 });
  await page.waitForTimeout(900);
  return { ctx, page };
}
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const settle = (p) => p.evaluate(() => new Promise((r) => { const m = window.__signal.map; if (!m.isMoving()) setTimeout(r, 500); else m.once("idle", () => setTimeout(r, 300)); }));
const sheet = async (p, s) => { const h = p.getByTestId("sheet-handle"); if (!(await h.isVisible())) return; for (let i = 0; i < 3 && (await p.getByTestId("context-panel").getAttribute("data-sheet")) !== s; i++) { await h.click(); await p.waitForTimeout(350); } };

{ const { ctx, page } = await open(desktop, "light", "/"); await shot(page, "desktop-no-location-operator-labels");
  await page.getByTestId("scan-centre").click(); await settle(page); await shot(page, "desktop-manual-scan-no-location");
  await page.getByTestId("scan-locate").click(); await page.getByTestId("me-marker").waitFor(); await settle(page); await shot(page, "desktop-manual-scan-located");
  await ctx.close(); }
{ const { ctx, page } = await open(desktop, "dark", "/"); await page.getByTestId("locate-me").click(); await page.getByTestId("loc-inside").waitFor(); await settle(page);
  await page.getByTestId("loc-scan").click(); await settle(page); await shot(page, "desktop-scan-around-me-dark"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/"); await page.evaluate(() => window.__signal.map.jumpTo({ center: [80.04, 12.82], zoom: 13.6 })); await settle(page); await shot(page, "desktop-operator-labels-zoomed"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/?mo=jio"); await page.evaluate(() => window.__signal.map.jumpTo({ center: [80.05, 12.835], zoom: 13.3 })); await settle(page); await shot(page, "desktop-jio-filter"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/?scan=12.82%2C80.04%2C2000"); await page.getByTestId("scan-major").scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot(page, "desktop-scan-major-operators"); await ctx.close(); }
{ const { ctx, page } = await open(phone, "light", "/"); await shot(page, "mobile-no-location");
  await page.getByTestId("locate-me").click(); await page.getByTestId("loc-inside").waitFor(); await sheet(page, "peek"); await settle(page); await shot(page, "mobile-located");
  await sheet(page, "half"); await page.getByTestId("loc-scan").click(); await sheet(page, "half"); await settle(page); await shot(page, "mobile-scan-around-me"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/", { deny: true }); await page.getByTestId("locate-me").click(); await page.getByTestId("loc-denied").waitFor(); await page.waitForTimeout(300); await shot(page, "desktop-location-denied"); await ctx.close(); }
await b.close();
