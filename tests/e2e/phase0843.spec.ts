import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { idle, openPanel, RELEASE_VERSION, setTheme, waitForMap } from "./helpers";

/**
 * Phase 08.4.3: neutral first visit, and a map that keeps its streets after locating. SYNTHETIC geolocation only.
 * External basemap requests are intercepted and recorded (never sent); the offline pack is served by the app itself.
 */
const STUDY = { lat: 12.82, lon: 80.04 };
const IN = { latitude: 12.8234, longitude: 80.0456, accuracy: 120 };
const DELHI = { latitude: 28.6139, longitude: 77.209, accuracy: 900 };

async function audit(page: Page) {
  const external: string[] = [];
  await page.route("https://tiles.openfreemap.org/**", async (route) => {
    external.push(route.request().url());
    if (route.request().url().includes("/styles/")) return route.fulfill({ json: { version: 8, sources: { audit: { type: "raster", tiles: ["https://tiles.openfreemap.org/audit/{z}/{x}/{y}.png"], tileSize: 256 } }, layers: [{ id: "audit", type: "raster", source: "audit" }] } });
    return route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __urls: string[]; __geo: number; __watch: number }; w.__urls = []; w.__geo = 0; w.__watch = 0;
    const rs = history.replaceState.bind(history);
    history.replaceState = (d, u, url) => { w.__urls.push(String(url)); return rs(d, u, url); };
    const g = navigator.geolocation;
    const get = g.getCurrentPosition.bind(g), watch = g.watchPosition.bind(g);
    g.getCurrentPosition = (...a: Parameters<typeof get>) => { w.__geo++; return get(...a); };
    g.watchPosition = (...a: Parameters<typeof watch>) => { w.__watch++; return watch(...a); };
  });
  return external;
}
const grant = async (context: BrowserContext, p: { latitude: number; longitude: number; accuracy?: number }) => { await context.grantPermissions(["geolocation"]); await context.setGeolocation(p); };
const centre = (page: Page) => page.evaluate(() => { const c = window.__signal!.map.getCenter(); return { lat: c.lat, lon: c.lng }; });
const basemap = (page: Page) => page.evaluate(() => {
  const m = window.__signal!.map;
  const src = m.getStyle()?.sources?.openmaptiles as { tiles?: string[] } | undefined;
  return { tiles: src?.tiles?.[0] ?? null, features: m.queryRenderedFeatures().filter((f) => f.source === "openmaptiles").length };
});
const geoCalls = (page: Page) => page.evaluate(() => { const w = window as unknown as { __geo: number; __watch: number }; return w.__geo + w.__watch; });
async function locate(page: Page, testId: "loc-inside" | "loc-outside" = "loc-inside") {
  // Phones: a fully open sheet covers the map (and its Locate me pill); lower it first, as a person would.
  for (let i = 0; i < 2 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) === "full"; i++) { await page.getByTestId("sheet-handle").click(); await page.waitForTimeout(350); }
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId(testId)).toBeVisible();
  await expect(page.getByTestId("me-marker")).toBeVisible();
  await page.waitForFunction(() => { const s = window.__signal!.map.getStyle()?.sources?.openmaptiles as { tiles?: string[] } | undefined; return !!s?.tiles?.[0]?.startsWith("signal-local://"); });
  await idle(page);
}

for (const [name, geo] of [["Chennai", IN], ["Delhi", DELHI], ["London", { latitude: 51.5074, longitude: -0.1278 }]] as const) {
  test(`fresh visit from ${name} with permission already granted: study-area overview, no location request, no marker, no scan`, async ({ page, context }) => {
    await audit(page);
    await grant(context, geo);
    await page.goto("/regional");
    await waitForMap(page);
    await page.waitForTimeout(500);
    expect(await geoCalls(page)).toBe(0);
    const c = await centre(page);
    expect(Math.abs(c.lat - STUDY.lat)).toBeLessThan(1e-6);
    expect(Math.abs(c.lon - STUDY.lon)).toBeLessThan(1e-6);
    await expect(page.getByTestId("map-context")).toHaveText("Dataset study area · not your location");
    await expect(page.getByTestId("map-context")).toHaveAttribute("data-source", "dataset");
    await expect(page.getByTestId("locate-me")).toHaveText("Locate me");
    await expect(page.getByTestId("me-marker")).toHaveCount(0);
    await expect(page.getByTestId("scan-result")).toHaveCount(0);
    await openPanel(page);
    await expect(page.getByTestId("study-eyebrow")).toContainText("study area");
    await expect(page.getByTestId("study-sub")).toContainText("not on your location");
    await expect(page.getByTestId("overview")).not.toContainText(/near you|around you|your area/i);
  });
}

test("a shared link restores its view and scan as a shared view, never as the device position", async ({ page, context }) => {
  await audit(page);
  await grant(context, DELHI);
  await page.goto("/regional?at=12.8301,80.0512,14&scan=12.8301,80.0512,1000");
  await waitForMap(page);
  await expect(page.getByTestId("scan-result")).toBeVisible();
  await expect(page.getByTestId("map-context")).toHaveAttribute("data-source", "link");
  await expect(page.getByTestId("map-context")).toContainText("not your location");
  await expect(page.getByTestId("scan-result")).not.toContainText(/around you|you are/i);
  await expect(page.getByTestId("scan-locate")).toBeVisible(); // "Your location isn't shown" + Locate me
  await expect(page.getByTestId("me-marker")).toHaveCount(0);
  expect(await geoCalls(page)).toBe(0);
  const c = await centre(page);
  expect(Math.abs(c.lat - 12.8301)).toBeLessThan(1e-3);
});

test("after locating, the map keeps streets and labels from the offline pack with zero external map requests", async ({ page, context }) => {
  const external = await audit(page);
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  await expect.poll(() => external.some((u) => u.includes("/audit/"))).toBe(true); // the online map before locating
  const before = external.length;
  await locate(page);
  const b = await basemap(page);
  expect(b.features).toBeGreaterThan(50); // roads, water, buildings, names: not a blank canvas
  expect(await page.evaluate(() => window.__signal!.map.getStyle().glyphs)).toMatch(/^signal-local:/);
  await expect(page.getByTestId("map-context")).toHaveCount(0);
  await expect(page.getByTestId("locate-me")).toContainText("You are here");
  await expect(page.getByTestId("loc-map-note")).toContainText("No map requests leave this device");
  // Records and operator labels stay on the map.
  expect(await page.evaluate(() => window.__signal!.map.queryRenderedFeatures().filter((f) => f.source === "cells").length)).toBeGreaterThan(0);
  // Recentre, theme change and workspace switching keep the offline map.
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.0, 12.9], zoom: 12 }));
  await openPanel(page);
  await page.getByTestId("loc-recentre").click();
  await page.waitForFunction(({ latitude, longitude }) => { const m = window.__signal!.map; const c = m.getCenter(); return !m.isMoving() && Math.abs(c.lat - latitude) < 1e-4 && Math.abs(c.lng - longitude) < 1e-4; }, IN);
  await setTheme(page, "Dark");
  await page.waitForFunction(() => window.__signal!.map.isStyleLoaded() && !!window.__signal!.map.getLayer("me-accuracy-fill"));
  expect((await basemap(page)).tiles).toMatch(/^signal-local:/);
  const nav = page.viewportSize()!.width < 900 ? "nav-bottom" : "nav-top";
  for (const w of ["compare", "insights", "explore"]) { await page.getByTestId(`${nav}-${w}`).click(); await expect(page.getByTestId("me-marker")).toBeVisible(); }
  await idle(page);
  expect(external.slice(before)).toEqual([]);
});

test("online map needs explicit consent; revoking it stops external requests at once; Clear location resets it", async ({ page, context }) => {
  const external = await audit(page);
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  await locate(page);
  await openPanel(page);
  const mark = external.length;
  await expect(page.getByTestId("loc-map-note")).toContainText("OpenFreeMap"); // the consent information is visible before switching
  await page.getByTestId("loc-map-mode").getByRole("radio", { name: "Online map" }).click();
  await expect.poll(() => external.slice(mark).some((u) => u.includes("/audit/"))).toBe(true);
  await expect(page.getByTestId("loc-map-note")).toContainText("can reveal where you are");
  await page.getByTestId("loc-map-mode").getByRole("radio", { name: "Offline map" }).click();
  const revoked = external.length;
  await page.evaluate(() => { const m = window.__signal!.map; m.panBy([240, 160], { duration: 0 }); m.zoomTo(15, { duration: 200 }); });
  await page.waitForTimeout(800);
  await idle(page);
  expect(external.slice(revoked)).toEqual([]);
  expect((await basemap(page)).tiles).toMatch(/^signal-local:/);
  // Consent is per location session: after Clear location and locating again, the map is offline again.
  await page.getByTestId("loc-clear").click();
  // Back at the study area the online map returns (no location any more); wait for that swap to finish.
  await page.waitForFunction(() => { const m = window.__signal!.map; return !!m.getStyle()?.sources?.audit && m.loaded() && !m.isMoving(); }, undefined, { timeout: 20_000 });
  await locate(page);
  await openPanel(page);
  await expect(page.getByTestId("loc-map-mode").getByRole("radio", { name: "Offline map" })).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/online|12\.823|80\.045/i);
});

test("outside the dataset: centred on the real position, no unrelated records, honest note, return to study area", async ({ page, context }) => {
  const external = await audit(page);
  await grant(context, DELHI);
  await page.goto("/regional");
  await waitForMap(page);
  const before = external.length;
  await locate(page, "loc-outside");
  const c = await centre(page);
  expect(Math.abs(c.lat - DELHI.latitude)).toBeLessThan(1e-4);
  expect(Math.abs(c.lon - DELHI.longitude)).toBeLessThan(1e-4);
  await expect(page.getByTestId("loc-outside")).toContainText("not the same as no coverage");
  await expect(page.getByTestId("loc-scan")).toHaveCount(0);
  await expect(page.getByTestId("map-no-detail")).toBeVisible();
  expect(await page.evaluate(() => window.__signal!.map.queryRenderedFeatures().filter((f) => f.source === "cells").length)).toBe(0);
  expect(external.slice(before)).toEqual([]);
  await openPanel(page);
  await page.getByTestId("loc-study-area").click();
  await idle(page);
  const s = await centre(page);
  expect(s.lat > 12.78 && s.lat < 12.86 && s.lon > 80.0 && s.lon < 80.08).toBe(true);
  await expect(page.getByTestId("me-marker")).toBeVisible(); // still shown where it is, just off-screen
});

test("denied permission: no marker, no private switch, honest message, map unchanged", async ({ page }) => {
  await audit(page);
  await page.addInitScript(() => { navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: 1, message: "denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError), 30); });
  await page.goto("/regional");
  await waitForMap(page);
  const c0 = await centre(page);
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("loc-denied")).toBeVisible();
  await expect(page.getByTestId("locate-me")).toHaveText("Location blocked");
  await expect(page.getByTestId("me-marker")).toHaveCount(0);
  expect((await basemap(page)).tiles ?? "online").not.toMatch(/^signal-local:/);
  const c1 = await centre(page);
  expect(c1).toEqual(c0);
});

test("Scan Around Me uses the acquired position; a manual scan keeps the marker and the offline map", async ({ page, context }) => {
  const external = await audit(page);
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  const before = external.length;
  await locate(page);
  await openPanel(page);
  await page.getByTestId("loc-scan").click();
  await expect(page.getByTestId("scan-centre")).toContainText("12.8234");
  await expect(page.getByTestId("me-marker")).toBeVisible();
  await expect(page.getByTestId("scan-title")).toContainText("around you");
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.03, 12.81] }));
  if (await page.getByTestId("sheet-handle").isVisible()) { // phones: lower the sheet so the map controls are reachable
    await page.getByTestId("sheet-handle").click();
    await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "peek");
  }
  await page.getByTestId("scan-centre-map").click();
  await expect(page.getByTestId("scan-result")).toBeVisible();
  await expect(page.getByTestId("scan-title")).not.toContainText("around you"); // a manual scan elsewhere is not "around you"
  await expect(page.getByTestId("me-marker")).toBeVisible();
  expect((await basemap(page)).tiles).toMatch(/^signal-local:/);
  await idle(page);
  expect(external.slice(before)).toEqual([]);
  const urls = await page.evaluate(() => (window as unknown as { __urls: string[] }).__urls);
  expect(urls.filter((u) => /12\.823|80\.045/.test(decodeURIComponent(u)))).toEqual([]);
});

test("while the offline map is still downloading, a located map makes no online requests, even if moved", async ({ page, context }) => {
  const external = await audit(page);
  await page.route("**/basemap/region.pack", async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  await expect.poll(() => external.some((u) => u.includes("/audit/"))).toBe(true);
  const before = external.length;
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await expect(page.getByTestId("map-offline-loading")).toBeVisible(); // never an unexplained blank map while it loads
  // The pack has not arrived yet: pan and zoom around anyway.
  await page.evaluate(() => { const m = window.__signal!.map; m.jumpTo({ center: [80.0, 12.9], zoom: 13 }); m.jumpTo({ center: [80.06, 12.84], zoom: 14 }); });
  await page.waitForTimeout(800);
  await page.waitForFunction(() => (window.__signal!.map.getStyle()?.sources?.openmaptiles as { tiles?: string[] } | undefined)?.tiles?.[0]?.startsWith("signal-local://"), undefined, { timeout: 15_000 });
  await idle(page);
  expect(external.slice(before)).toEqual([]);
});

test("phones: after locating, the dot sits in the visible map above the sheet", async ({ page, context }) => {
  test.skip(page.viewportSize()!.width >= 900, "sheet layouts only");
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await page.waitForFunction(() => { const m = window.__signal!.map; return !m.isMoving() && (m.getStyle()?.sources?.openmaptiles as { tiles?: string[] } | undefined)?.tiles?.[0]?.startsWith("signal-local://"); });
  await idle(page);
  const dot = (await page.getByTestId("me-marker").boundingBox())!;
  const sheetTop = (await page.getByTestId("context-panel").boundingBox())!.y;
  const attribution = (await page.locator(".maplibregl-ctrl-attrib").boundingBox())!.y;
  expect(dot.y + dot.height).toBeLessThan(Math.min(sheetTop, attribution));
  expect(dot.y).toBeGreaterThan(0);
});

// Phase 08.4.4 regression: on an SSO-protected preview the pack request must carry the session cookie.
// With credentials "omit" it was redirected to the SSO login and the located map went blank.
test("the offline map request carries the site's session cookie (protected deployments)", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "_vercel_jwt", value: "test-session", url: baseURL! }]);
  const cookies: string[] = [];
  await page.route("**/basemap/region.pack", async (route) => {
    const cookie = (await route.request().allHeaders()).cookie ?? "";
    cookies.push(cookie);
    if (!cookie.includes("_vercel_jwt=")) return route.fulfill({ status: 302, headers: { location: "https://vercel.com/sso-api" } }); // what protection does
    return route.continue();
  });
  await audit(page);
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  await locate(page);
  expect(cookies.length).toBeGreaterThan(0);
  expect(cookies.every((c) => c.includes("_vercel_jwt=test-session"))).toBe(true);
  expect((await basemap(page)).features).toBeGreaterThan(50);
});

test("a failed offline-map download is explained on the map, stays private, and can be retried", async ({ page, context }) => {
  const external = await audit(page);
  let fail = true;
  await page.route("**/basemap/region.pack", (route) => (fail ? route.abort("failed") : route.continue()));
  await grant(context, IN);
  await page.goto("/regional");
  await waitForMap(page);
  await expect.poll(() => external.some((u) => u.includes("/audit/"))).toBe(true);
  const before = external.length;
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("map-offline-failed")).toBeVisible();
  await expect(page.getByTestId("me-marker")).toBeVisible();
  await page.evaluate(() => window.__signal!.map.panBy([200, 100], { duration: 0 }));
  await page.waitForTimeout(500);
  expect(external.slice(before)).toEqual([]); // no silent fallback to the online map
  fail = false;
  await page.getByTestId("map-offline-retry").click();
  await page.waitForFunction(() => (window.__signal!.map.getStyle()?.sources?.openmaptiles as { tiles?: string[] } | undefined)?.tiles?.[0]?.startsWith("signal-local://"), undefined, { timeout: 20_000 });
  await expect(page.getByTestId("map-offline-failed")).toHaveCount(0);
  await idle(page);
  expect((await basemap(page)).features).toBeGreaterThan(50);
  expect(external.slice(before)).toEqual([]);
});

test("the release version and build are visible on screen", async ({ page }) => {
  await page.goto("/regional");
  await waitForMap(page);
  await openPanel(page);
  const version = RELEASE_VERSION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(page.getByTestId("build-tag")).toHaveText(new RegExp(`^v${version} · [0-9a-f]{7}$`));
});
