// Captures Phase 02 screenshots from a running production server (default http://localhost:3200).
// Usage: npx next start -p 3200 & node scripts/capture-screenshots.mjs [outDir]
import { chromium, devices } from "@playwright/test";
const BASE = process.env.BASE_URL ?? "http://localhost:3200";
const OUT = process.argv[2] ?? "docs/screenshots/phase-02";
const browser = await chromium.launch({ channel: "chrome" });

async function open(ctxOpts, theme, path = "/", init) {
  const ctx = await browser.newContext({ ...ctxOpts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  await page.goto(BASE + path);
  if (path.includes("nowebgl")) { await page.waitForSelector('[data-testid="map-fallback"]'); await page.waitForTimeout(600); return { ctx, page }; }
  await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded() && window.__signal.records().length > 0, undefined, { timeout: 30000 });
  await page.evaluate(() => new Promise((r) => window.__signal.map.once("idle", r)));
  await page.waitForTimeout(400);
  return { ctx, page };
}
const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = { ...devices["iPhone 13"], defaultBrowserType: undefined };
delete mobile.defaultBrowserType;

if (process.env.PHASE === "31") {
  const noGl = () => { const orig = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(String(t)) ? null : orig.call(this, t, ...a); }; };
  for (const theme of ["dark", "light"]) {
    for (const [name, path] of [["explore", "/"], ["compare", "/?w=compare"]]) {
      const d = await open(desktop, theme, path); await d.page.screenshot({ path: `${OUT}/desktop-${name}-${theme}.png` }); await d.ctx.close();
      const m = await open(mobile, theme, path); await m.page.getByTestId("sheet-handle").click(); await m.page.waitForTimeout(450);
      await m.page.screenshot({ path: `${OUT}/mobile-${name}-${theme}.png` }); await m.ctx.close();
    }
  }
  { const { page, ctx } = await open(desktop, "dark", "/?scan=12.8231%2C80.0442%2C2000&at=12.8231%2C80.0442%2C12.6"); await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/area-scan.png` }); await ctx.close(); }
  { const { page, ctx } = await open(desktop, "light", "/?at=12.82%2C80.04%2C13.4");
    await page.getByTestId("search").fill("BSNL"); await page.keyboard.press("Enter"); await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/cell-inspector.png` }); await ctx.close(); }
  { const { page, ctx } = await open(desktop, "dark", "/?nowebgl", noGl); await page.screenshot({ path: `${OUT}/webgl-fallback.png` }); await ctx.close(); }
  await browser.close(); console.log(`screenshots -> ${OUT}`); process.exit(0);
}
if (process.env.PHASE === "3") {
  const cmp = "/?w=compare&at=12.82%2C80.04%2C12.4";
  for (const theme of ["dark", "light"]) {
    const d = await open(desktop, theme, cmp); await d.page.screenshot({ path: `${OUT}/desktop-compare-${theme}.png` }); await d.ctx.close();
    const m = await open(mobile, theme, cmp); await m.page.getByTestId("sheet-handle").click(); await m.page.waitForTimeout(450);
    await m.page.screenshot({ path: `${OUT}/mobile-compare-${theme}.png` }); await m.ctx.close();
  }
  const sc = await open(desktop, "dark", "/?w=compare&in=scan&scan=12.8231%2C80.0442%2C2000&at=12.82%2C80.04%2C12.7");
  await sc.page.screenshot({ path: `${OUT}/desktop-compare-scan.png` }); await sc.ctx.close();
  const noGl = () => { const orig = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(String(t)) ? null : orig.call(this, t, ...a); }; };
  const f = await open(desktop, "light", "/?nowebgl", noGl); await f.page.screenshot({ path: `${OUT}/webgl-fallback.png` }); await f.ctx.close();
  const fm = await open(mobile, "dark", "/?nowebgl", noGl); await fm.page.screenshot({ path: `${OUT}/webgl-fallback-mobile.png` }); await fm.ctx.close();
  await browser.close();
  console.log(`screenshots -> ${OUT}`);
  process.exit(0);
}
for (const theme of ["dark", "light"]) {
  const d = await open(desktop, theme);
  await d.page.screenshot({ path: `${OUT}/desktop-${theme}.png` }); await d.ctx.close();
  const m = await open(mobile, theme);
  await m.page.screenshot({ path: `${OUT}/mobile-${theme}.png` }); await m.ctx.close();
}
// desktop selection: largest reported cell location
{
  const { page, ctx } = await open(desktop, "dark");
  const pt = await page.evaluate(async () => {
    const m = window.__signal.map; m.jumpTo({ center: [80.035, 12.82], zoom: 13.4 });
    await new Promise((r) => m.once("idle", r));
    const f = m.queryRenderedFeatures({ layers: ["cell-groups"] }).sort((a, b) => b.properties.count - a.properties.count)[0];
    const p = m.project(f.geometry.coordinates); const b = m.getCanvas().getBoundingClientRect(); return { x: b.left + p.x, y: b.top + p.y };
  });
  await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/desktop-selection.png` }); await ctx.close();
}
// mobile bottom sheet with an Area Scan result
{
  const { page, ctx } = await open(mobile, "dark");
  await page.evaluate(async () => { const m = window.__signal.map; m.jumpTo({ center: [80.0442, 12.8231], zoom: 12.4 }); await new Promise((r) => m.once("idle", r)); });
  await page.getByTestId("scan-centre-map").click(); await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/mobile-bottom-sheet.png` }); await ctx.close();
}
if (process.env.EXTRA) {
  const tablet = { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  for (const theme of ["dark", "light"]) { const t = await open(tablet, theme); await t.page.screenshot({ path: `${OUT}/tablet-${theme}.png` }); await t.ctx.close(); }
  { // search open
    const { page, ctx } = await open(desktop, "light");
    await page.getByTestId("search").fill("Airtel"); await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/desktop-search-light.png` }); await ctx.close();
  }
  { // Area Scan, light, desktop
    const { page, ctx } = await open(desktop, "light");
    await page.evaluate(async () => { const m = window.__signal.map; m.jumpTo({ center: [80.0442, 12.8231], zoom: 12.6 }); await new Promise((r) => m.once("idle", r)); });
    await page.getByTestId("scan-centre").click(); await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/desktop-scan-light.png` }); await ctx.close();
  }
  { // record detail, mobile light, sheet full
    const { page, ctx } = await open(mobile, "light");
    await page.getByTestId("search").fill("BSNL"); await page.keyboard.press("Enter"); await page.waitForTimeout(500);
    await page.getByTestId("sheet-handle").click(); await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/mobile-record-light.png` }); await ctx.close();
  }
  { // error state
    const ctx = await browser.newContext({ ...desktop, colorScheme: "dark" });
    const page = await ctx.newPage();
    await page.route("**/data/*/manifest.json", (r) => r.fulfill({ status: 503, body: "" }));
    await page.goto(BASE); await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}/desktop-error.png` }); await ctx.close();
  }
}
await browser.close();
console.log(`screenshots -> ${OUT}`);
