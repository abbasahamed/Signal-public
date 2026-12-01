// GENUINE live smoke test (not mocked): one bounded measurement against the configured provider.
// Usage: next start -p 3200 & node scripts/live-smoke-diagnose.mjs [outPng] [theme]
import { chromium } from "@playwright/test";
const out = process.argv[2], theme = process.argv[3] ?? "dark";
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
await ctx.addInitScript((t) => { try { localStorage.setItem("signal-theme", t); } catch {} }, theme);
const page = await ctx.newPage();
const reqs = []; let bytesDown = 0;
page.on("request", (r) => { const u = new URL(r.url()); if (!/localhost|openfreemap|tiles/.test(u.host)) reqs.push({ host: u.host, path: u.pathname, query: u.search, method: r.method(), bodyBytes: r.postDataBuffer()?.length ?? 0 }); });
page.on("response", async (r) => { if (/speed\.cloudflare\.com\/__down/.test(r.url())) { const l = Number(r.headers()["content-length"] ?? 0); bytesDown += l; } });
await page.goto("http://localhost:3200/?w=diagnose");
await page.getByTestId("diag-start").waitFor();
const before = reqs.filter((r) => /speed\.cloudflare/.test(r.host)).length;
const t0 = Date.now();
await page.getByTestId("diag-start").click();
await page.waitForSelector('[data-testid="diag-status"][data-phase="completed"], [data-testid="diag-status"][data-phase="failed"]', { timeout: 90_000 });
const secs = (Date.now() - t0) / 1000;
const phase = await page.getByTestId("diag-status").getAttribute("data-phase");
const text = async (id) => (await page.getByTestId(id).innerText()).replace(/\s+/g, " ").trim();
const res = { phase, wallSeconds: secs, download: await text("diag-down"), upload: await text("diag-up"), metrics: await text("diag-metrics"), status: await text("diag-status"),
  findings: await page.locator('[data-testid^="finding-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid"))) };
const speed = reqs.filter((r) => /cloudflare/.test(r.host));
const hosts = [...new Set(reqs.map((r) => r.host))];
const queryKeys = [...new Set(speed.flatMap((r) => [...new URLSearchParams(r.query).keys()]))];
console.log(JSON.stringify({ ...res, requestsBeforeStart: before, measurementRequests: speed.length, hosts, paths: [...new Set(speed.map((r) => r.path))], queryKeys,
  resultsSubmitted: speed.some((r) => r.path.includes("__results")), uploadBodyBytes: speed.reduce((s, r) => s + r.bodyBytes, 0), downloadContentLength: bytesDown }, null, 1));
if (out) { await page.getByTestId("doctor").scrollIntoViewIfNeeded().catch(() => {}); await page.evaluate(() => document.querySelector('[data-testid="diagnose"]').scrollTo(0, 0)); await page.screenshot({ path: out }); }
await b.close();
