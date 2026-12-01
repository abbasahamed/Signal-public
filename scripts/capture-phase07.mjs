/** Screenshots from a local production build, using the public geographic snapshot. No measurements run. */
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

const out = process.argv[2] ?? ".ui-check/phase07/screenshots";
const origin = "http://localhost:3207";
const route = "/?w=insights&route=12.795,80.02;12.82,80.04;12.845,80.065";
await mkdir(out, { recursive: true });
const chrome = await chromium.launch({ channel: "chrome" });
console.log(`Chrome ${chrome.version()}`);

async function open(page, path) {
  await page.goto(origin + path);
  await page.waitForFunction(() => window.__signal?.map?.isStyleLoaded() && window.__signal.records().length > 0);
  await page.waitForFunction(() => {
    const map = window.__signal?.map;
    return (map?.getStyle()?.glyphs && map.areTilesLoaded()) || document.querySelector('[data-testid="basemap-error"]');
  }, undefined, { timeout: 15_000 });
}
async function capture(page, name, expectedWidth, expectedHeight) {
  const metrics = await page.evaluate(() => ({
    width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio,
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  assert.equal(metrics.width, expectedWidth);
  assert.equal(metrics.height, expectedHeight);
  assert.ok(metrics.overflow <= 1);
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
  console.log(JSON.stringify({ name, ...metrics }));
}

try {
  for (const [w, h, path, scheme] of [
    [360, 800, "/", "light"],
    [390, 844, "/?w=compare&cm=loc&la=12.82,80.04,2000&lb=12.84,80.06,3000", "dark"],
    [768, 1024, route, "light"],
    [1280, 800, "/?w=insights&im=density", "dark"],
    [1440, 900, "/", "light"],
  ]) {
    const page = await chrome.newPage({ viewport: { width: w, height: h }, colorScheme: scheme, hasTouch: w < 900 });
    try {
      await open(page, path);
      if (w === 390 || w === 768) await page.getByTestId("sheet-handle").click();
      await page.locator(".maplibregl-ctrl-attrib").waitFor();
      await capture(page, `production-${w}x${h}`, w, h);
      if (w === 1440) {
        await open(page, route);
        await page.getByTestId("route-actions-add").click();
        await page.getByTestId("passport-open").click();
        await page.getByTestId("passport-doc").waitFor();
        await page.pdf({ path: join(out, "passport-a4.pdf"), format: "A4", printBackground: true });
        await page.emulateMedia({ media: "print" });
        await page.setViewportSize({ width: 794, height: 1123 });
        await page.screenshot({ path: join(out, "passport-print-preview.png"), fullPage: true, animations: "disabled" });
      }
    } finally { await page.close(); }
  }
} finally { await chrome.close(); }

const zoomed = await chromium.launchPersistentContext("", { channel: "chrome", viewport: { width: 1440, height: 900 } });
try {
  const page = zoomed.pages()[0];
  await page.goto("chrome://settings/appearance");
  await page.getByRole("combobox", { name: /page zoom/i }).selectOption({ label: "200%" });
  await open(page, "/");
  assert.equal(await page.evaluate(() => devicePixelRatio), 2);
  const topbar = await page.locator(".topbar").boundingBox();
  const controls = await page.locator(".map-controls").boundingBox();
  assert.ok(topbar && controls && controls.y >= topbar.y + topbar.height);
  await capture(page, "production-native-zoom-200-percent", 720, 450);
} finally { await zoomed.close(); }
