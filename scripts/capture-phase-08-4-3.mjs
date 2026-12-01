// Phase 08.4.3 screenshots. Geolocation: SYNTHETIC fixtures. Operators and records: REAL dataset.
// Usage: next start -p 3200 & node scripts/capture-phase-08-4-3.mjs [outDir]
import { chromium } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-08-4-3";
const B = process.env.BASE ?? "http://localhost:3200";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const INSIDE = { latitude: 12.8234, longitude: 80.0456, accuracy: 120 };
const DESKTOP_WIFI = { latitude: 12.8234, longitude: 80.0456, accuracy: 900 };
const DELHI = { latitude: 28.6139, longitude: 77.209, accuracy: 900 };
async function open(opts, { theme = "light", path = "/", geo = INSIDE, deny = false } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme, permissions: deny ? [] : ["geolocation"], geolocation: deny ? undefined : geo });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  if (deny) await ctx.addInitScript(() => { navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: 1, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), 30); });
  const page = await ctx.newPage();
  await page.goto(B + path);
  await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded() && window.__signal.records().length, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  return { ctx, page };
}
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
const settle = (p) => p.evaluate(() => new Promise((r) => { const m = window.__signal.map; const done = () => setTimeout(r, 700); if (!m.isMoving() && m.loaded()) done(); else m.once("idle", done); }));
const sheet = async (p, s) => { const h = p.getByTestId("sheet-handle"); if (!(await h.isVisible())) return; for (let i = 0; i < 3 && (await p.getByTestId("context-panel").getAttribute("data-sheet")) !== s; i++) { await h.click(); await p.waitForTimeout(350); } };
const locate = async (p, id = "loc-inside") => {
  await p.getByTestId("locate-me").click(); await p.getByTestId(id).waitFor();
  await p.waitForFunction(() => (window.__signal.map.getStyle().sources.openmaptiles?.tiles?.[0] ?? "").startsWith("signal-local://"));
  await settle(p);
};

{ const { ctx, page } = await open(desktop); await shot(page, "desktop-fresh-before-permission");
  await locate(page); await shot(page, "desktop-located-offline-map");
  await page.getByTestId("scan-centre").click(); await settle(page); await shot(page, "desktop-manual-scan-located");
  await ctx.close(); }
{ const { ctx, page } = await open(desktop, { geo: DESKTOP_WIFI }); await locate(page);
  await page.getByTestId("loc-scan").click(); await settle(page); await shot(page, "desktop-scan-around-me"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, { theme: "dark" }); await locate(page); await shot(page, "desktop-located-offline-map-dark"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, { geo: DELHI }); await locate(page, "loc-outside"); await shot(page, "desktop-outside-dataset-offline");
  await page.getByTestId("loc-map-mode").getByRole("radio", { name: "Online map" }).click(); await page.waitForTimeout(2500); await settle(page);
  await shot(page, "desktop-outside-dataset-online-consented"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, { deny: true }); await page.getByTestId("locate-me").click(); await page.getByTestId("loc-denied").waitFor(); await page.waitForTimeout(400); await shot(page, "desktop-permission-denied"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, { path: "/?at=12.8301,80.0512,14&scan=12.8301,80.0512,1000" }); await settle(page); await shot(page, "desktop-shared-link-view"); await ctx.close(); }
{ const { ctx, page } = await open(phone); await shot(page, "mobile-fresh-before-permission");
  await locate(page); await sheet(page, "peek"); await settle(page); await shot(page, "mobile-located-offline-map");
  await sheet(page, "half"); await page.getByTestId("loc-scan").click(); await sheet(page, "half"); await settle(page); await shot(page, "mobile-scan-around-me"); await ctx.close(); }
await b.close();
