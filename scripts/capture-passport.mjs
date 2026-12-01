// Phase 06 screenshots. Geography: REAL dataset. Measurements: MOCK provider fixtures, labelled TEST DATA in the report.
// Usage: next start -p 3200 & MOCK_JS=<bundled tests/e2e/mock-provider.ts> node scripts/capture-passport.mjs <outDir>
import { chromium, devices } from "@playwright/test";
const OUT = process.argv[2] ?? "docs/screenshots/phase-06";
const B = "http://localhost:3200";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = { ...devices["iPhone 13"] }; delete mobile.defaultBrowserType;
async function ctxFor(opts, theme) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  await ctx.addInitScript({ path: process.env.MOCK_JS });
  return ctx;
}
const openPanel = async (page) => { const h = page.getByTestId("sheet-handle"); if (!(await h.isVisible())) return; for (let i = 0; i < 3 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) !== "full"; i++) { await h.click(); await page.waitForTimeout(350); } };
/** Builds a draft in one tab: fixture test + readiness, real route, real location comparison, real dossier. Also saves some history. */
async function build(page, { save = false } = {}) {
  await page.goto(`${B}/?w=diagnose`);
  await page.getByTestId("diag-start").click();
  await page.waitForSelector('[data-testid="diag-status"][data-phase="completed"]');
  await page.getByTestId("diag-actions-add").click();
  if (save) await page.getByTestId("diag-actions-save").click();
  await page.getByTestId("readiness-actions-add").click();
  const nav = async (d) => { const top = page.getByTestId(`nav-top-${d}`); await ((await top.isVisible()) ? top : page.getByTestId(`nav-bottom-${d}`)).click(); };
  await nav("insights");
  await page.evaluate(() => history.replaceState(null, "", "/?w=insights"));
  await openPanel(page);
  for (const [la, lo] of [["12.795", "80.02"], ["12.82", "80.04"], ["12.845", "80.065"]]) { await page.getByTestId("wp-lat").fill(la); await page.getByTestId("wp-lon").fill(lo); await page.getByTestId("wp-add").click(); }
  await page.getByTestId("route-finish").click();
  await openPanel(page);
  await page.getByTestId("route-actions-add").click();
  if (save) await page.getByTestId("route-actions-save").click();
  await nav("compare");
  await openPanel(page);
  await page.getByTestId("compare-mode").getByRole("radio", { name: "Locations" }).click();
  for (const [s, la, lo] of [["a", "12.82", "80.04"], ["b", "12.84", "80.06"]]) { await page.getByTestId(`area-lat-${s}`).fill(la); await page.getByTestId(`area-lon-${s}`).fill(lo); await page.getByTestId(`area-apply-${s}`).click(); }
  await page.getByTestId("loc-edit").click(); const l = page.getByTestId("area-label-a"); await l.fill("Potheri"); await l.press("Enter"); await page.getByTestId("loc-done").click();
  await page.getByTestId("loc-actions-add").click();
  if (save) await page.getByTestId("loc-actions-save").click();
  await page.getByTestId("loc-results").getByTestId("evidence-open").click();
  await page.getByTestId("evidence-add").click();
  await page.keyboard.press("Escape");
  await page.getByTestId("passport-open").click();
  await page.getByTestId("pp-title-input").fill("Kattankulathur connectivity review");
  await page.getByTestId("pp-summary-input").fill("Checks a 7.4 km corridor and two places against the open records, alongside a fixture connection test.");
  await page.waitForTimeout(300);
}

for (const t of ["light", "dark"]) {
  const ctx = await ctxFor(desktop, t); const page = await ctx.newPage();
  await build(page, { save: t === "light" });
  await page.screenshot({ path: `${OUT}/passport-desktop-${t}.png` });
  if (t === "light") {
    await page.getByTestId("pp-sections").scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/section-selection.png` });
    await page.getByTestId("pp-privacy").scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/export-privacy-controls.png` });
    await page.getByTestId("pp-save").click(); await page.waitForTimeout(200);
    await page.getByTestId("pp-tab").getByRole("radio", { name: "History" }).click(); await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/history.png` });
    await page.getByTestId("history-analysis").first().getByRole("button", { name: /^Open/ }).click(); await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/saved-geographic-analysis.png` });
    await page.getByTestId("pp-back").click();
    await page.getByTestId("pp-tab").getByRole("radio", { name: /Report/ }).click(); await page.waitForTimeout(200);
    await page.emulateMedia({ media: "print" }); await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/print-layout.png`, fullPage: true });
  }
  await ctx.close();
}
{ const ctx = await ctxFor(mobile, "light"); const page = await ctx.newPage(); await build(page);
  await page.getByTestId("passport-doc").evaluate((el) => el.scrollIntoView({ block: "start" })); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/passport-mobile.png` }); await ctx.close(); }
{ const ctx = await ctxFor(desktop, "light"); const page = await ctx.newPage(); await page.goto(`${B}/`);
  await page.getByTestId("passport-open").click(); await page.getByTestId("pp-tab").getByRole("radio", { name: "History" }).click(); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/history-empty.png` }); await ctx.close(); }
await b.close();
