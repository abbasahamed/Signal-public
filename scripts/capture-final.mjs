// Phase 06.1 cross-product screenshots (before/after). Geography: REAL dataset. Measurements: MOCK fixtures (TEST DATA).
// Usage: next start -p 3200 & MOCK_JS=<bundled mocks> node scripts/capture-final.mjs <outDir>
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
const OUT = process.argv[2]; mkdirSync(OUT, { recursive: true });
const B = "http://localhost:3200";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = (w, h = 844) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const report = [];
async function open(opts, theme, path, { clock = false, stab = "steady" } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  await ctx.addInitScript((f) => { window.__SIGNAL_TEST_STAB = f; window.__SIGNAL_TEST_MODE = "bufferbloat"; }, stab);
  await ctx.addInitScript({ path: process.env.MOCK_JS });
  const page = await ctx.newPage();
  if (clock) await page.clock.install();
  await page.goto(B + path);
  await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded?.() || document.querySelector('[data-testid="diagnose"]:not([hidden])'), null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(700);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over > 1) report.push(`overflow ${over}px at ${path} ${opts.viewport.width}`);
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });
const sheet = async (page, s) => { const h = page.getByTestId("sheet-handle"); if (!(await h.isVisible())) return; for (let i = 0; i < 3 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) !== s; i++) { await h.click(); await page.waitForTimeout(350); } };
const view = (page, lon, lat, z) => page.evaluate(([x, y, zz]) => window.__signal?.map.jumpTo({ center: [x, y], zoom: zz }), [lon, lat, z]).then(() => page.waitForTimeout(900));

for (const t of ["light", "dark"]) { const { ctx, page } = await open(desktop, t, "/"); await shot(page, `explore-desktop-${t}`); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/?w=compare"); await shot(page, "compare-networks"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "dark", "/?w=compare&cm=loc&la=12.82,80.04,2000&na=Potheri&lb=12.84,80.06,2000&nb=Guduvancheri"); await view(page, 80.05, 12.83, 12.6); await shot(page, "compare-locations"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/?w=diagnose"); await shot(page, "diagnose-ready"); 
  await page.getByTestId("diag-start").click(); await page.waitForSelector('[data-testid="diag-status"][data-phase="completed"]'); await page.waitForTimeout(300);
  await shot(page, "diagnose-completed-TEST-DATA");
  await page.getByTestId("readiness").scrollIntoViewIfNeeded(); await page.getByTestId("activity-video-conferencing").locator("summary").click(); await page.waitForTimeout(300);
  await shot(page, "activity-readiness-TEST-DATA"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "dark", "/?w=diagnose", { clock: true, stab: "spiky" });
  await page.getByTestId("diag-mode").getByRole("radio", { name: "Stability monitor" }).click();
  await page.getByTestId("stab-start").click(); await page.clock.runFor(35000); await page.waitForTimeout(300);
  await shot(page, "stability-TEST-DATA"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/?w=insights&route=12.795,80.02;12.82,80.04;12.845,80.065"); await view(page, 80.0425, 12.82, 12.75); await shot(page, "route"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "dark", "/?w=insights&im=density"); await view(page, 80.04, 12.82, 12.6); await shot(page, "density"); await ctx.close(); }
{ const { ctx, page } = await open(desktop, "light", "/?w=insights&route=12.795,80.02;12.82,80.04;12.845,80.065");
  await page.getByTestId("route-actions-add").click(); await page.getByTestId("route-actions-save").click();
  await page.goto(`${B}/?w=compare&cm=loc&la=12.82,80.04,2000&na=Potheri&lb=12.84,80.06,2000`); await page.waitForTimeout(800);
  await page.getByTestId("passport-open").click(); await page.waitForTimeout(400);
  await shot(page, "passport");
  await page.getByTestId("pp-tab").getByRole("radio", { name: "History" }).click(); await page.waitForTimeout(300); await shot(page, "history");
  await page.getByTestId("history-analysis").first().getByRole("button", { name: /^Open/ }).click(); await page.waitForTimeout(300);
  await page.pdf({ path: `${OUT}/print-a4.pdf`, format: "A4", printBackground: true });
  await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: "print" }); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/print-a4-preview.png`, fullPage: true });
  await ctx.close(); }
for (const w of [390]) {
  { const { ctx, page } = await open(phone(w), "light", "/"); await shot(page, `mobile-${w}-explore`); await ctx.close(); }
  { const { ctx, page } = await open(phone(w), "light", "/?w=compare&cm=loc&la=12.82,80.04,2000&na=Potheri&lb=12.84,80.06,2000"); await view(page, 80.05, 12.818, 11.9); await sheet(page, "half"); await shot(page, `mobile-${w}-compare`); await ctx.close(); }
  { const { ctx, page } = await open(phone(w), "dark", "/?w=diagnose"); await page.getByTestId("diag-start").click(); await page.waitForSelector('[data-testid="diag-status"][data-phase="completed"]'); await shot(page, `mobile-${w}-diagnose-TEST-DATA`); await ctx.close(); }
  { const { ctx, page } = await open(phone(w), "light", "/?w=insights&route=12.795,80.02;12.82,80.04;12.845,80.065"); await view(page, 80.0425, 12.807, 12.3); await sheet(page, "half"); await shot(page, `mobile-${w}-insights`); await ctx.close(); }
}
for (const w of [360, 430]) for (const p of ["/", "/?w=compare&cm=loc&la=12.82,80.04,2000&lb=12.84,80.06,2000", "/?w=diagnose", "/?w=insights&im=density"]) { const { ctx } = await open(phone(w), "light", p); await ctx.close(); }
console.log(report.length ? report.join("\n") : "no horizontal overflow at 360/390/430/1440");
await b.close();
