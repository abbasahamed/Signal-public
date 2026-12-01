import { expect, test } from "@playwright/test";
import { setTheme, waitForMap } from "./helpers";

test("production assets, security headers and empty latency responses", async ({ request }) => {
  const root = await request.get("/");
  expect(root.ok()).toBe(true);
  expect(root.headers()["referrer-policy"]).toBe("no-referrer");
  expect(root.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(root.headers()["permissions-policy"]).toContain("geolocation=(self)");
  expect(root.headers()["x-powered-by"]).toBeUndefined();

  const path = "/data/chennai-chengalpattu";
  const manifest = await request.get(path + "/manifest.json");
  expect(manifest.ok()).toBe(true);
  expect(manifest.headers()["cache-control"]).toContain("max-age=3600");
  for (const layer of (await manifest.json()).layers) {
    const response = await request.get(path + "/" + layer.file);
    expect(response.ok()).toBe(true);
    expect((await response.body()).length).toBe(layer.bytes);
  }

  const worker = await request.get("/vendor/maplibre-gl-worker.mjs");
  expect(worker.ok()).toBe(true);
  expect(worker.headers()["content-type"]).toContain("javascript");
  const base = "/api/measure/latency";
  for (const method of ["GET", "HEAD"] as const) {
    for (const [query, status] of [["?bytes=0&during=stability&r=1-1", 200], ["?bytes=10", 400]] as const) {
      const result = await request.fetch(base + query, { method });
      expect(result.status()).toBe(status);
      expect(await result.body()).toHaveLength(0);
      expect(result.headers()["cache-control"]).toContain("no-store");
    }
  }
  expect((await request.post(base)).status()).toBe(405);
});

test("repeated workspace and theme switching retains one map and usable controls", async ({ page, isMobile }) => {
  test.setTimeout(90_000);
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await page.goto("/regional");
  await waitForMap(page);
  const originalMap = await page.evaluateHandle(() => window.__signal!.map);
  const nav = isMobile ? "nav-bottom" : "nav-top";
  for (let cycle = 0; cycle < 6; cycle++) {
    for (const destination of ["compare", "insights", "diagnose", "explore"]) {
      const button = page.getByTestId(`${nav}-${destination}`);
      await button.click();
      await expect(button).toHaveAttribute("aria-current", "page");
    }
    const theme = cycle % 2 ? "Light" : "Dark";
    await setTheme(page, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
    await waitForMap(page);
    await expect(page.locator("canvas.maplibregl-canvas")).toHaveCount(1);
    expect(await originalMap.evaluate((map) => map === window.__signal?.map)).toBe(true);
  }
  expect(failures).toEqual([]);
  await originalMap.dispose();
});
