import { expect, test } from "@playwright/test";
import { idle, openPanel, setTheme, waitForMap } from "./helpers";

// Regression (Phase 03 review): the device position must never reach the address bar, not even transiently.
test("location never appears in any URL write, including while returning to the study area", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 13.0827, longitude: 80.2757 });
  await page.addInitScript(() => {
    const w = window as unknown as { __urls: string[] };
    w.__urls = [];
    const orig = history.replaceState.bind(history);
    history.replaceState = (d, u, url) => { w.__urls.push(String(url)); return orig(d, u, url); };
  });
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-outside")).toBeVisible();
  await idle(page);
  await page.waitForTimeout(300);
  await page.getByTestId("loc-study-area").click();
  await idle(page);
  await page.getByTestId("loc-clear").click();
  await idle(page);
  await page.waitForTimeout(300);
  const urls = await page.evaluate(() => (window as unknown as { __urls: string[] }).__urls);
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.filter((u) => /13\.08|80\.27/.test(decodeURIComponent(u)))).toEqual([]);
});

test("device-centred scans stay out of URLs, saved comparisons and external basemap requests", async ({ page, context, isMobile }) => {
  const position = { latitude: 12.82317, longitude: 80.04423 };
  const external: string[] = [];
  await page.route("https://tiles.openfreemap.org/**", async (route) => {
    const url = route.request().url();
    external.push(url);
    if (url.includes("/styles/")) {
      return route.fulfill({ json: {
        version: 8,
        sources: { audit: { type: "raster", tiles: ["https://tiles.openfreemap.org/audit/{z}/{x}/{y}.png"], tileSize: 256 } },
        layers: [{ id: "audit", type: "raster", source: "audit" }],
      } });
    }
    return route.fulfill({ status: 404 });
  });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(position);
  await page.goto("/regional");
  await waitForMap(page);
  await expect.poll(() => external.some((url) => url.includes("/audit/"))).toBe(true);
  await idle(page);

  const requestsBeforeLocate = external.length;
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await page.waitForFunction(({ latitude, longitude }) => {
    const map = window.__signal?.map;
    const c = map?.getCenter();
    return c && !map?.isMoving() && Math.abs(c.lat - latitude) < 0.00001 && Math.abs(c.lng - longitude) < 0.00001;
  }, position);

  if (isMobile) {
    await openPanel(page);
    await page.getByTestId("sheet-handle").click();
    await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "peek");
  }
  await page.getByTestId("scan-centre-map").click();
  await openPanel(page);
  await page.getByTestId("scan-actions-save").click();
  const nav = isMobile ? "nav-bottom" : "nav-top";
  await page.getByTestId(`${nav}-compare`).click();
  await openPanel(page);
  await page.getByTestId("compare-scope").getByRole("radio", { name: "Area Scan" }).click();
  await page.getByTestId("cmp-actions-save").click();
  await setTheme(page, "Dark");
  await page.getByTestId(`${nav}-diagnose`).click();
  await expect(page.getByTestId("diag-start")).toBeDisabled();
  await page.getByTestId(`${nav}-explore`).click();
  await waitForMap(page);

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("signal.history") ?? "{}"));
  expect(stored.entries).toHaveLength(2);
  expect(stored.entries.find((entry: { payload: { kind: string } }) => entry.payload.kind === "scan").payload.centre).toBeNull();
  expect(stored.entries.find((entry: { payload: { kind: string } }) => entry.payload.kind === "network-compare").payload.scope.centre).toBeNull();
  expect(decodeURIComponent(page.url())).not.toMatch(/12\.82317|80\.04423|[?&](?:at|scan)=/);
  expect(external).toHaveLength(requestsBeforeLocate);

  await openPanel(page);
  await page.getByTestId("loc-study-area").click();
  await expect.poll(() => external.filter((url) => url.includes("/styles/")).length).toBe(2);
  await page.getByTestId("loc-scan").click();
  await expect.poll(() => page.evaluate(() => window.__signal?.map.getStyle()?.sources?.audit ?? null)).toBeNull();
  expect(decodeURIComponent(page.url())).not.toMatch(/12\.82317|80\.04423|[?&](?:at|scan)=/);
});
