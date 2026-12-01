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

test("hides regional cells on India overview, keeps OSM filters active outside Kattankulathur, and reveals cells on study zoom", async ({ page }) => {
  await page.goto("/");
  await waitForMap(page);
  await idle(page);

  // India overview hides regional 1,021 cell bubble and keeps cellular filters collapsed/disabled while OSM structure filter stays live.
  const overviewCells = await page.evaluate(() => window.__signal!.map.queryRenderedFeatures({ layers: ["cell-clusters", "cell-groups"] }).length);
  expect(overviewCells).toBe(0);

  await openPanel(page);
  await expect(page.getByTestId("cellular-filters-unavailable")).toBeVisible();
  await expect(page.getByTestId("cellular-filters-unavailable")).not.toHaveAttribute("open", "");
  await page.getByTestId("cellular-filters-unavailable").locator("summary").click();
  await expect(page.getByTestId("major-filter").getByRole("radio").first()).toBeDisabled();

  const totalOsm = Number((await page.getByTestId("metric-structures").locator(".metric-value").innerText()).replace(/,/g, ""));
  await page.getByTestId("kind-filter").selectOption("telecom_facility");
  const facilityOsm = Number((await page.getByTestId("metric-structures").locator(".metric-value").innerText()).replace(/,/g, ""));
  expect(facilityOsm).toBeGreaterThan(0);
  expect(facilityOsm).toBeLessThan(totalOsm);
  await page.getByTestId("kind-filter").selectOption("all");

  // Browsing Kattankulathur at study-area zoom reveals cellular clusters/groups and enables operator/radio filters.
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.04, 12.82], zoom: 12 }));
  await idle(page);
  await expect.poll(() => page.evaluate(() => window.__signal!.map.queryRenderedFeatures({ layers: ["cell-clusters", "cell-groups"] }).length)).toBeGreaterThan(0);
  await expect(page.getByTestId("major-filter").getByRole("radio", { name: "Jio" })).toBeEnabled();
  await expect(page.getByTestId("radio-filter")).toBeVisible();
});

test("geolocation distinguishes permission pending (no premature timeout), acquiring, granted fix, denied, and genuine post-grant timeout", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const listeners = new Set<() => void>();
    let state: PermissionState = "prompt";
    const statusObj = {
      get state() { return state; },
      onchange: null as ((this: PermissionStatus, ev: Event) => unknown) | null,
      addEventListener(_: string, cb: EventListenerOrEventListenerObject) { if (typeof cb === "function") listeners.add(cb as () => void); },
      removeEventListener(_: string, cb: EventListenerOrEventListenerObject) { if (typeof cb === "function") listeners.delete(cb as () => void); },
      dispatchEvent: () => true,
    } as unknown as PermissionStatus;
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => statusObj },
    });
    let onOk: PositionCallback | null = null;
    let onErr: PositionErrorCallback | null = null;
    navigator.geolocation.getCurrentPosition = (ok, err) => { onOk = ok; onErr = err ?? null; };
    Reflect.set(window, "__geoCtrl", {
      emitTimeout: () => onErr?.({ code: 3, message: "timeout", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError),
      setState(next: PermissionState) { state = next; listeners.forEach((cb) => cb()); },
      deliverFix(lat: number, lon: number) { onOk?.({ coords: { latitude: lat, longitude: lon, accuracy: 25, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now(), toJSON: () => ({}) } as GeolocationPosition); },
    });
  });

  await page.goto("/");
  await waitForMap(page);
  await page.getByTestId("locate-me").click();
  await openPanel(page);
  await expect(page.getByTestId("loc-pending")).toBeVisible();

  // Advancing 12s while permission prompt sits open must stay pending and suppress premature timeout.
  await page.clock.runFor(12_000);
  await page.evaluate(() => (window as unknown as { __geoCtrl: { emitTimeout: () => void } }).__geoCtrl.emitTimeout());
  await expect(page.getByTestId("loc-pending")).toBeVisible();
  await expect(page.getByTestId("loc-timeout")).toHaveCount(0);

  // Granting permission switches to acquiring state, then fix succeeds without leaking coordinates.
  await page.evaluate(() => (window as unknown as { __geoCtrl: { setState: (s: PermissionState) => void } }).__geoCtrl.setState("granted"));
  await expect(page.getByTestId("loc-locating")).toBeVisible();
  await page.evaluate(() => (window as unknown as { __geoCtrl: { deliverFix: (a: number, b: number) => void } }).__geoCtrl.deliverFix(19.074, 72.875));
  await expect(page.getByTestId("loc-outside")).toBeVisible();
  await expect(page.getByTestId("me-marker")).toBeVisible();

  // Clear, return to prompt -> denied shows honest denial with no marker.
  const lowerSheet = async () => {
    for (let i = 0; i < 2 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) === "full"; i++) {
      await page.getByTestId("sheet-handle").click();
      await page.waitForTimeout(250);
    }
  };
  await page.getByTestId("loc-clear").click();
  await page.evaluate(() => (window as unknown as { __geoCtrl: { setState: (s: PermissionState) => void } }).__geoCtrl.setState("prompt"));
  await lowerSheet();
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("loc-pending")).toBeVisible();
  await page.evaluate(() => (window as unknown as { __geoCtrl: { setState: (s: PermissionState) => void } }).__geoCtrl.setState("denied"));
  await expect(page.getByTestId("loc-denied")).toBeVisible();
  await expect(page.getByTestId("me-marker")).toHaveCount(0);

  // Clear, set already granted -> advancing 15s triggers genuine acquisition timeout.
  await page.getByTestId("loc-denied").getByRole("button", { name: "Dismiss" }).click();
  await page.evaluate(() => (window as unknown as { __geoCtrl: { setState: (s: PermissionState) => void } }).__geoCtrl.setState("granted"));
  await lowerSheet();
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("loc-locating")).toBeVisible();
  await page.clock.runFor(15_500);
  await expect(page.getByTestId("loc-timeout")).toBeVisible();
});
