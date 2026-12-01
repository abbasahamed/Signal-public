// Phase 04.1 screenshots + the single genuine stability smoke run.
// Build with NEXT_PUBLIC_MEASUREMENT_PROVIDER=same-origin, then: next start -p 3200 & node scripts/capture-stability.mjs <outDir>
// - "live" views use a GENUINE 30 s session against Signal's own /api/measure/latency route (no mock, no throughput test).
// - Views marked TEST DATA use the mock provider/probe (MOCK_JS, bundled from tests/e2e/mock-provider.ts) and a fake clock.
import { chromium, devices } from "@playwright/test";
import { writeFileSync } from "node:fs";
const OUT = process.argv[2] ?? "docs/screenshots/phase-04-1";
const BASE = "http://localhost:3200/?w=diagnose";
const b = await chromium.launch({ channel: "chrome" });
const desktop = { viewport: { width: 1440, height: 900 } };
const mobile = { ...devices["iPhone 13"] }; delete mobile.defaultBrowserType;
const label = (page, text = "TEST DATA — mock fixture, not a measurement") => page.evaluate((t) => {
  const d = document.createElement("div"); d.textContent = t;
  d.style.cssText = "position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:99;background:#B3261E;color:#fff;font:600 13px system-ui;padding:7px 12px;border-radius:6px;white-space:nowrap";
  document.body.appendChild(d);
}, text);
async function open(opts, theme, { mock = null } = {}) {
  const ctx = await b.newContext({ ...opts, colorScheme: theme });
  await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
  const page = await ctx.newPage();
  if (mock) {
    await page.clock.install();
    await ctx.addInitScript((f) => { window.__SIGNAL_TEST_STAB = f; }, mock);
    await ctx.addInitScript({ path: process.env.MOCK_JS });
  }
  await page.goto(BASE);
  await page.getByTestId("diag-mode").getByRole("radio", { name: "Stability monitor" }).click();
  await page.getByTestId("stab-start").waitFor(); await page.waitForTimeout(300);
  return { ctx, page };
}
const scrollTo = (page, testId, off = 84) => page.evaluate(([id, o]) => {
  const el = document.querySelector(`[data-testid="${id}"]`); const sc = document.querySelector('[data-testid="diagnose"]');
  const top = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop; sc.scrollTo(0, top - o);
}, [testId, off]);

// 1. Ready states (no requests sent)
for (const t of ["dark", "light"]) { const d = await open(desktop, t); await d.page.screenshot({ path: `${OUT}/stability-ready-desktop-${t}.png` }); await d.ctx.close(); }

// 2. GENUINE smoke run: one 30 s session to the same-origin route (SKIP_LIVE=1 to re-shoot fixtures without re-running it)
if (!process.env.SKIP_LIVE)
{
  const d = await open(desktop, "dark");
  const reqs = []; d.page.on("request", (r) => { if (r.url().includes("/api/measure/")) reqs.push(r.url()); });
  const resp = []; d.page.on("response", async (r) => { if (r.url().includes("/api/measure/")) resp.push({ status: r.status(), size: (await r.body().catch(() => Buffer.alloc(0))).length, cache: r.headers()["cache-control"] }); });
  const t0 = Date.now();
  await d.page.getByTestId("stab-start").click();
  await d.page.waitForSelector('[data-testid="stab-status"]:is([data-phase="completed"],[data-phase="failed"],[data-phase="cancelled"])', { timeout: 60000 });
  await d.page.waitForTimeout(400);
  const ev = {
    wall: { startedAt: new Date(t0).toISOString(), seconds: (Date.now() - t0) / 1000 },
    status: await d.page.getByTestId("stab-status").innerText(),
    median: await d.page.getByTestId("stab-median").innerText(),
    metrics: (await d.page.getByTestId("stab-metrics").innerText()).replace(/\s+/g, " "),
    findings: await d.page.locator('[data-testid^="finding-stability"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid"))),
    requests: reqs.length, sampleUrlsExample: reqs.slice(0, 2).map((u) => u.replace(/^https?:\/\/[^/]+/, "")),
    responses: { statuses: [...new Set(resp.map((r) => r.status))], bodyBytes: resp.reduce((a, r) => a + r.size, 0), cacheControl: resp[0]?.cache },
    otherHosts: [...new Set(reqs.map((u) => new URL(u).host))],
  };
  console.log(JSON.stringify(ev, null, 2)); writeFileSync(`${OUT}/../../reports/phase-04-1-live-stability.json`, JSON.stringify(ev, null, 2));
  await d.page.screenshot({ path: `${OUT}/stability-completed-live-desktop.png` });
  await d.ctx.close();
}

// 3. Spikes and failures (TEST DATA)
{
  const d = await open(desktop, "light", { mock: "spiky" });
  await d.page.getByTestId("stab-start").click(); await d.page.clock.runFor(35000);
  await d.page.waitForSelector('[data-testid="stab-status"][data-phase="completed"]');
  await label(d.page); await scrollTo(d.page, "stab-results", 120); await d.page.waitForTimeout(200);
  await d.page.screenshot({ path: `${OUT}/stability-spikes-failures-TEST-DATA.png` });
  await scrollTo(d.page, "stab-doctor", 120); await d.page.waitForTimeout(200);
  await d.page.screenshot({ path: `${OUT}/stability-findings-TEST-DATA.png` });
  await d.ctx.close();
}

// 4. Activity Readiness with both sessions (TEST DATA)
async function readiness(opts, theme, out, actId) {
  const d = await open(opts, theme, { mock: "steady" });
  await d.page.getByTestId("stab-start").click(); await d.page.clock.runFor(35000);
  await d.page.getByTestId("diag-mode").getByRole("radio", { name: "Connection test" }).click();
  await d.page.evaluate(() => { window.__SIGNAL_TEST_MODE = "bufferbloat"; });
  await d.page.getByTestId("diag-start").click(); await d.page.clock.runFor(3000);
  await d.page.waitForSelector('[data-testid="diag-status"][data-phase="completed"]');
  await d.page.getByTestId(`activity-${actId}`).locator("summary").click();
  await label(d.page); await scrollTo(d.page, "readiness", 100); await d.page.waitForTimeout(200);
  await d.page.screenshot({ path: out }); await d.ctx.close();
}
await readiness(desktop, "dark", `${OUT}/activity-readiness-desktop-TEST-DATA.png`, "video-conferencing");
await readiness(mobile, "light", `${OUT}/activity-readiness-mobile-TEST-DATA.png`, "competitive-gaming");

// 5. Mobile stability (TEST DATA, spiky)
{
  const d = await open(mobile, "dark", { mock: "spiky" });
  await d.page.getByTestId("stab-start").click(); await d.page.clock.runFor(35000);
  await d.page.waitForSelector('[data-testid="stab-status"][data-phase="completed"]');
  await label(d.page, "TEST DATA — mock fixture"); await scrollTo(d.page, "stab-results", 100); await d.page.waitForTimeout(200);
  await d.page.screenshot({ path: `${OUT}/stability-mobile-TEST-DATA.png` }); await d.ctx.close();
}
{ const d = await open(mobile, "light"); await d.page.screenshot({ path: `${OUT}/stability-ready-mobile.png` }); await d.ctx.close(); }
await b.close();
