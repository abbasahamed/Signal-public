import { expect, test } from "@playwright/test";
import { haversineCount, idle, openPanel, waitForMap } from "./helpers";

const cities = [
  { name: "Mumbai", lat: 19.076, lon: 72.8777, count: 47 },
  { name: "Delhi", lat: 28.6139, lon: 77.209, count: 104 },
  { name: "Chennai", lat: 13.0827, lon: 80.2707, count: 44 },
];

test("India default and every city render genuine OSM while regional cellular records stay separate", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await page.addInitScript(() => {
    Reflect.set(window, "__geoRequests", 0);
    for (const method of ["getCurrentPosition", "watchPosition"] as const) {
      const fail = () => { Reflect.set(window, "__geoRequests", Number(Reflect.get(window, "__geoRequests")) + 1); };
      Object.defineProperty(navigator.geolocation, method, { value: fail });
    }
  });
  const artifacts: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/data/india/")) artifacts.push(path);
  });
  await page.goto("/");
  await waitForMap(page);
  await expect(page.getByTestId("overview").getByRole("heading", { name: "India", exact: true })).toHaveText("India");
  await expect(page.getByTestId("national-cell-unavailable")).toContainText("Nationwide cellular data unavailable");
  await expect(page.getByTestId("me-marker")).toHaveCount(0);
  const camera = await page.evaluate(() => ({ centre: window.__signal!.map.getCenter(), zoom: window.__signal!.map.getZoom() }));
  expect(camera.centre.lng).toBeGreaterThan(78);
  expect(camera.centre.lng).toBeLessThan(88);
  expect(camera.zoom).toBeLessThan(5);
  const data = await page.evaluate(() => window.__signal!.allRecords());
  const structures = data.filter((record) => record.recordType === "mapped_infrastructure");
  expect(structures).toHaveLength(3659);
  expect(data.filter((record) => record.recordType === "estimated_cell")).toHaveLength(1021);
  expect(new Set(structures.map((record) => record.id)).size).toBe(3659);
  for (const { name, lat, lon, count } of cities) {
    expect(haversineCount(structures, { lat, lon }, 15000), name).toBe(count);
    await page.evaluate(({ lat, lon }) => window.__signal!.map.jumpTo({ center: [lon, lat], zoom: 11 }), { lat, lon });
    await idle(page);
    await expect.poll(() => page.evaluate(() => window.__signal!.map.queryRenderedFeatures({ layers: ["structures"] }).length), { message: name }).toBeGreaterThan(0);
  }
  expect(await page.evaluate(() => Reflect.get(window, "__geoRequests"))).toBe(0);
  expect(artifacts).toEqual(["/data/india/manifest.json", expect.stringMatching(/\/india-osm-all\.json\.gz$/)]);
});

test("national Locate Me uses the cached bundle and OSM scans disclose missing cellular evidence", async ({ page, context }) => {
  const fix = { latitude: 19.074331, longitude: 72.875117, accuracy: 20 };
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(fix);
  const external: string[] = [];
  const india: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname === "tiles.openfreemap.org") external.push(url.href);
    if (url.pathname.startsWith("/data/india/")) india.push(url.href);
  });
  await page.goto("/");
  await waitForMap(page);
  await idle(page);
  const before = external.length;
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("me-marker")).toBeVisible();
  await page.waitForFunction(({ latitude, longitude }) => {
    const map = window.__signal!.map, c = map.getCenter();
    return !map.isMoving() && Math.abs(c.lat - latitude) < 0.00002 && Math.abs(c.lng - longitude) < 0.00002;
  }, fix);
  await openPanel(page);
  await page.getByTestId("loc-scan").click();
  await expect(page.getByTestId("scan-outside")).toBeVisible();
  await expect(page.getByTestId("scan-structure-count")).toBeVisible();
  expect(india).toHaveLength(2);
  expect(external).toHaveLength(before);
  expect(page.url()).not.toMatch(/19\.07433|72\.87511/);
  await page.getByTestId("scan-actions-save").click();
  const stored = await page.evaluate(() => localStorage.getItem("signal.history"));
  expect(stored).toContain("analysis");
  expect(stored).not.toMatch(/19\.07433|72\.87511/);
});

test("national compare, route, density and Passport keep mapped and cell evidence separate", async ({ page }) => {
  await page.goto("/?w=compare&cm=loc&la=19.076,72.8777,5000&na=Mumbai&lb=28.6139,77.209,5000&nb=Delhi");
  await waitForMap(page);
  await openPanel(page);
  await expect(page.getByTestId("loc-records-a")).toHaveText("Unavailable");
  await expect(page.getByTestId("loc-records-b")).toHaveText("Unavailable");
  await expect(page.getByTestId("loc-osm-a")).toHaveText(/^[1-9]\d*$/);
  await expect(page.getByTestId("loc-osm-b")).toHaveText(/^[1-9]\d*$/);
  await page.getByTestId("loc-actions-save").click();

  await page.goto("/?w=insights&route=19.035,72.865;19.115,72.895&cw=3000");
  await waitForMap(page);
  await openPanel(page);
  await expect(page.getByTestId("route-records")).toContainText("Unavailable");
  await expect(page.getByTestId("route-structures")).toContainText(/^[1-9]\d* OpenStreetMap/);

  await page.goto("/?w=insights&im=density");
  await waitForMap(page);
  await openPanel(page);
  await expect(page.getByTestId("density-records").locator(".metric-value")).toHaveText("3,659");
  await page.getByTestId("density-actions-add").click();
  await page.getByTestId("density-source").getByRole("radio", { name: "Regional cells" }).click();
  await expect(page.getByTestId("density-records").locator(".metric-value")).toHaveText("1,021");
  await page.getByTestId("passport-open").click();
  await expect(page.getByTestId("pp-item-density")).toBeVisible();
  await page.getByTestId("pp-tab").getByRole("radio", { name: /History/ }).click();
  await expect(page.getByTestId("history-analysis")).toHaveCount(1);
});
