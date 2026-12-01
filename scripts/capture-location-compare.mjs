// Phase 05.1 screenshots, REAL dataset. Usage: next start -p 3200 & node scripts/capture-location-compare.mjs <outDir>
import { chromium, devices } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-05-1";
const BASE = "http://localhost:3200/?w=compare&cm=loc";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = { ...devices["iPhone 13"] }; delete mobile.defaultBrowserType;
const PAIR = "&la=12.82,80.04,2000&na=Potheri&lb=12.84,80.06,2000&nb=Guduvancheri";
async function open(opts, theme, q, { noWebgl = false } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  if (noWebgl) await ctx.addInitScript(() => { const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(String(t)) ? null : o.call(this, t, ...a); }; });
  const page = await ctx.newPage();
  await page.goto(BASE + q);
  if (!noWebgl) await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded() && window.__signal.map.getLayer("loc-line-a"), null, { timeout: 30000 });
  await page.waitForTimeout(500);
  return { ctx, page };
}
const view = async (page, lon, lat, z) => { await page.evaluate(([x, y, zz]) => window.__signal.map.jumpTo({ center: [x, y], zoom: zz }), [lon, lat, z]); await page.evaluate(() => new Promise((r) => window.__signal.map.once("idle", r))); await page.waitForTimeout(250); };
const sheet = async (page, s) => { for (let i = 0; i < 3 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) !== s; i++) { await page.getByTestId("sheet-handle").click(); await page.waitForTimeout(350); } };

for (const t of ["light", "dark"]) {
  const { ctx, page } = await open(desktop, t, PAIR);
  await view(page, 80.05, 12.83, 12.6);
  await page.screenshot({ path: `${OUT}/location-compare-desktop-${t}.png` });
  if (t === "light") {
    await page.evaluate(() => document.querySelector(".context-scroll").scrollTo(0, 620)); await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/location-compare-details-desktop-light.png` });
  }
  await ctx.close();
}
{ // strongly overlapping, unequal radii
  const { ctx, page } = await open(desktop, "dark", "&la=12.82,80.04,2000&na=Potheri&lb=12.825,80.05,1000&nb=Station");
  await view(page, 80.045, 12.822, 13.1);
  await page.screenshot({ path: `${OUT}/overlapping-areas-desktop-dark.png` }); await ctx.close();
}
{ // partial / outside the dataset
  const { ctx, page } = await open(desktop, "light", "&la=12.84,80.07,2000&na=Study%20edge&lb=12.9,80.15,2000&nb=Outside");
  await view(page, 80.11, 12.87, 12.1);
  await page.screenshot({ path: `${OUT}/partial-outside-desktop-light.png` }); await ctx.close();
}
{ // Data Confidence
  const { ctx, page } = await open(desktop, "light", "&la=12.82,80.04,2000&na=Potheri&lb=12.84,80.074,2000&nb=Study%20edge");
  await view(page, 80.055, 12.83, 12.6);
  await page.getByTestId("loc-results").getByTestId("evidence-open").click(); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/data-confidence-desktop-light.png` });
  await page.getByTestId("evidence-pick").getByRole("radio", { name: /^B/ }).click(); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/data-confidence-partial-desktop-light.png` });
  await ctx.close();
}
{ // mobile
  const { ctx, page } = await open(mobile, "light", PAIR);
  await view(page, 80.05, 12.818, 11.9);
  await sheet(page, "half");
  await page.screenshot({ path: `${OUT}/location-compare-mobile.png` });
  await ctx.close();
}
{ // WebGL fallback
  const { ctx, page } = await open(desktop, "light", PAIR, { noWebgl: true });
  await page.getByTestId("map-fallback").getByTestId("loc-summary").waitFor();
  await page.screenshot({ path: `${OUT}/webgl-fallback.png` }); await ctx.close();
}
await b.close();
