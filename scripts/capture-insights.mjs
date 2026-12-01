// Phase 05 screenshots. All views use the REAL dataset (no fixtures). Usage: next start -p 3200 & node scripts/capture-insights.mjs <outDir>
import { chromium, devices } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-05";
const BASE = "http://localhost:3200/";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = { ...devices["iPhone 13"] }; delete mobile.defaultBrowserType;
const ROUTE = "12.795,80.02;12.82,80.04;12.845,80.065";
async function open(opts, theme, query, { noWebgl = false } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  if (noWebgl) await ctx.addInitScript(() => { const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(String(t)) ? null : o.call(this, t, ...a); }; });
  const page = await ctx.newPage();
  await page.goto(BASE + query);
  if (!noWebgl) await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded() && window.__signal.map.getLayer("corridor-fill"), null, { timeout: 30000 });
  await page.waitForTimeout(600);
  return { ctx, page };
}
const view = async (page, lon, lat, zoom) => { await page.evaluate(([x, y, z]) => window.__signal.map.jumpTo({ center: [x, y], zoom: z }), [lon, lat, zoom]); await page.evaluate(() => new Promise((r) => window.__signal.map.once("idle", r))); await page.waitForTimeout(300); };
const tap = async (page, lat, lon) => { const p = await page.evaluate(([la, lo]) => { const m = window.__signal.map; const q = m.project([lo, la]); const r = m.getCanvas().getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; }, [lat, lon]); await page.mouse.click(p.x, p.y); await page.waitForTimeout(120); };
const sheet = async (page, state) => { for (let i = 0; i < 3 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) !== state; i++) { await page.getByTestId("sheet-handle").click(); await page.waitForTimeout(350); } };

// Route editor (drawing in progress)
for (const t of ["dark", "light"]) {
  const { ctx, page } = await open(desktop, t, "?w=insights");
  await view(page, 80.042, 12.82, 12.9);
  for (const [la, lo] of [[12.795, 80.02], [12.82, 80.04], [12.833, 80.05]]) await tap(page, la, lo);
  await page.mouse.move(700, 300); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/route-editor-desktop-${t}.png` }); await ctx.close();
}
// Completed analysis with a selected segment
{
  const { ctx, page } = await open(desktop, "light", `?w=insights&route=${ROUTE}`);
  await view(page, 80.0425, 12.82, 13.15);
  await page.getByTestId("seg-3").locator("button").click(); await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/route-analysis-desktop-light.png` });
  await page.getByTestId("seg-3").locator("button").click();
  await page.evaluate(() => document.querySelector(".context-scroll").scrollTo(0, 0)); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/route-analysis-summary-desktop-light.png` });
  await ctx.close();
}
// Partial / outside the dataset
{
  const { ctx, page } = await open(desktop, "dark", "?w=insights&route=12.83,80.03;12.83,80.07;12.80,80.12");
  await view(page, 80.075, 12.817, 12.55);
  await page.screenshot({ path: `${OUT}/route-partial-outside-desktop-dark.png` }); await ctx.close();
}
// Density
for (const t of ["dark", "light"]) {
  const { ctx, page } = await open(desktop, t, "?w=insights&im=density");
  await view(page, 80.04, 12.82, 12.75);
  await page.getByTestId("density-all").locator("summary").click();
  await page.getByTestId("density-table").locator("tbody tr").first().getByRole("button").click(); await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector(".context-scroll").scrollTo(0, 0)); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/density-desktop-${t}.png` }); await ctx.close();
}
// Mobile
{
  const { ctx, page } = await open(mobile, "light", `?w=insights&route=${ROUTE}`);
  await view(page, 80.0425, 12.807, 12.35);
  await sheet(page, "half"); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/route-analysis-mobile.png` });
  await ctx.close();
}
{
  const { ctx, page } = await open(mobile, "dark", "?w=insights");
  await view(page, 80.042, 12.82, 12.4);
  for (const [la, lo] of [[12.8, 80.025], [12.82, 80.04]]) await tap(page, la, lo);
  await page.screenshot({ path: `${OUT}/route-editor-mobile.png` }); await ctx.close();
}
{
  const { ctx, page } = await open(mobile, "dark", "?w=insights&im=density");
  await view(page, 80.04, 12.805, 12.1);
  await page.screenshot({ path: `${OUT}/density-mobile.png` }); await ctx.close();
}
// WebGL fallback
{
  const { ctx, page } = await open(desktop, "light", `?w=insights&route=${ROUTE}`, { noWebgl: true });
  await page.getByTestId("fallback-segments").waitFor(); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/webgl-fallback-route.png` }); await ctx.close();
}
await b.close();
