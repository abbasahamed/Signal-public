import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { idle, openPanel, setTheme, waitForMap } from "./helpers";

/**
 * Insights (Phase 05) on the REAL dataset (1,021 OpenCelliD records). Results are checked against independent
 * calculations done here in the test (haversine + dense great-circle sampling), not against the app's own code.
 */
type P = { lat: number; lon: number };
const R = 6371008.8, rad = Math.PI / 180;
const hav = (a: P, b: P) => {
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const slerp = (a: P, b: P, f: number): P => {
  const d = hav(a, b) / R; if (d === 0) return a;
  const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
  const [p1, l1, p2, l2] = [a.lat * rad, a.lon * rad, b.lat * rad, b.lon * rad];
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2), y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2), z = A * Math.sin(p1) + B * Math.sin(p2);
  return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lon: Math.atan2(y, x) / rad };
};
/** Independent corridor membership: min distance to ~1 m-spaced samples of the path. */
const distToPath = (p: P, pts: P[]) => {
  let m = Infinity;
  for (let i = 1; i < pts.length; i++) { const n = Math.ceil(hav(pts[i - 1], pts[i])); for (let k = 0; k <= n; k++) m = Math.min(m, hav(p, slerp(pts[i - 1], pts[i], k / n))); }
  return m;
};
const ROUTE = [{ lat: 12.795, lon: 80.02 }, { lat: 12.82, lon: 80.04 }, { lat: 12.845, lon: 80.065 }];

async function gotoInsights(page: Page, query = "") {
  await page.goto(`/regional?w=insights${query}`);
  await waitForMap(page);
  await expect(page.getByTestId("insights")).toBeVisible();
}
async function tapMap(page: Page, p: P) {
  const pt = await page.evaluate(([la, lo]) => {
    const m = window.__signal!.map; const q = m.project([lo, la]); const r = m.getCanvas().getBoundingClientRect();
    return { x: q.x + r.left, y: q.y + r.top };
  }, [p.lat, p.lon]);
  await page.mouse.click(pt.x, pt.y);
}
async function frame(page: Page) {
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.042, 12.82], zoom: 12.6 }));
  await idle(page);
}
const routeFromUrl = (page: Page) => page.evaluate(() => new URLSearchParams(location.search).get("route"));
const parse = (v: string) => v.split(";").map((s) => { const [lat, lon] = s.split(",").map(Number); return { lat, lon }; });
async function addByCoordinates(page: Page, pts: P[]) {
  const wp = page.getByTestId("route-waypoints");
  if ((await wp.getAttribute("open")) === null) await wp.locator("summary").click();
  for (const p of pts) {
    await page.getByTestId("wp-lat").fill(String(p.lat));
    await page.getByTestId("wp-lon").fill(String(p.lon));
    await page.getByTestId("wp-add").click();
  }
}

test("navigation: Insights opens in route mode, ready to draw; nothing is analysed yet", async ({ page, isMobile }) => {
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId(isMobile ? "nav-bottom-insights" : "nav-top-insights").click();
  await expect(page.getByTestId(isMobile ? "nav-bottom-insights" : "nav-top-insights")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("insights")).toHaveAttribute("data-mode", "route");
  await expect(page.getByTestId("route-status")).toContainText("place the start");
  await expect(page.getByTestId("route-hint")).toBeVisible();
  await expect(page.getByTestId("route-finish")).toBeDisabled();
  await expect(page.getByTestId("insights")).toContainText("Not road navigation");
  await page.waitForFunction(() => location.search.includes("w=insights"));
});

test("draw, undo, finish: results match independent geodesic calculations", async ({ page }) => {
  test.skip(test.info().project.name.includes("mobile"), "Desktop pointer flow; mobile tap flow is covered separately");
  await gotoInsights(page);
  await frame(page);
  for (const p of [...ROUTE, { lat: 12.84, lon: 80.07 }]) await tapMap(page, p);
  await expect(page.getByTestId("route-status")).toContainText("4 waypoints");
  await page.getByTestId("route-undo").click();
  await expect(page.getByTestId("route-status")).toContainText("3 waypoints");
  await page.getByTestId("route-finish").click();
  await expect(page.getByTestId("route-summary")).toBeVisible();
  await page.waitForFunction(() => new URLSearchParams(location.search).has("route"));
  const pts = parse((await routeFromUrl(page))!);
  expect(pts).toHaveLength(3);
  pts.forEach((p, i) => { expect(hav(p, ROUTE[i])).toBeLessThan(25); }); // clicks land where intended

  const len = hav(pts[0], pts[1]) + hav(pts[1], pts[2]);
  await expect(page.getByTestId("route-length")).toContainText(`${(len / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km`);
  const cells = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell").map((r) => ({ lat: r.lat, lon: r.lon })));
  const inside = cells.filter((c) => distToPath(c, pts) <= 1000);
  const coords = new Set(inside.map((c) => `${c.lat},${c.lon}`)).size;
  await expect(page.getByTestId("route-records").locator(".metric-value")).toHaveText(inside.length.toLocaleString("en-IN"));
  await expect(page.getByTestId("route-coords").locator(".metric-value")).toHaveText(String(coords));
  // Segment totals add up to the route total (no double counting)
  const segTotal = await page.getByTestId("seg-list").locator(".seg-count b").allInnerTexts();
  expect(segTotal.map(Number).reduce((a, b) => a + b, 0)).toBe(inside.length);
  await expect(page.getByTestId("seg-list").locator("li.seg")).toHaveCount(Math.ceil(len / 1000));
  await expect(page.getByTestId("insights")).not.toContainText(/dead zone|good signal|bad signal|predicted coverage/i);
});

test("corridor changes recount; segment selection, Escape and clear", async ({ page }) => {
  await gotoInsights(page, `&route=${ROUTE.map((p) => `${p.lat},${p.lon}`).join(";")}`);
  await openPanel(page);
  const cells = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell").map((r) => ({ lat: r.lat, lon: r.lon })));
  for (const km of [2, 3, 1]) {
    await page.getByTestId("corridor").getByRole("radio", { name: `${km} km` }).click();
    const expected = cells.filter((c) => distToPath(c, ROUTE) <= km * 1000).length;
    await expect(page.getByTestId("route-records").locator(".metric-value")).toHaveText(expected.toLocaleString("en-IN"));
  }
  await page.getByTestId("corridor").getByRole("radio", { name: "2 km" }).click();
  await page.waitForFunction(() => location.search.includes("cw=2000"));
  const seg = page.getByTestId("seg-2").locator("button");
  await seg.click();
  await expect(seg).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("seg-detail")).toContainText("Uncertainty");
  await expect(page.getByTestId("seg-detail")).toContainText("Nearest reported coordinate");
  await page.keyboard.press("Escape");
  await expect(seg).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("route-clear").click();
  await expect(page.getByTestId("route-status")).toContainText(/place the start|Enter coordinates/);
  await page.waitForFunction(() => !location.search.includes("route="));
});

test("edit waypoints: insert intermediate, move by coordinate, remove; partial and outside dataset", async ({ page }) => {
  await gotoInsights(page);
  await openPanel(page);
  await addByCoordinates(page, [{ lat: 12.82, lon: 80.04 }, { lat: 12.82, lon: 80.12 }]); // runs east out of the study area
  await page.getByTestId("wp-insert-0").click();
  await expect(page.getByTestId("wp-editor").locator(".wp-row")).toHaveCount(3);
  await page.getByTestId("route-finish").click();
  await expect(page.getByTestId("route-availability")).toContainText("inside the cellular study area; the rest has no data");
  await expect(page.getByTestId("seg-list").locator('[data-evidence="outside"]').first()).toBeVisible();
  await expect(page.getByTestId("seg-list").locator('[data-evidence="partial"]').first()).toBeVisible();
  await expect(page.getByTestId("seg-list")).toContainText("Outside available dataset");
  // Move the whole path outside the dataset by editing coordinates
  await page.getByTestId("route-edit").click(); // on phones this lowers the sheet to free the map
  await openPanel(page);
  await page.getByTestId("wp-remove-1").click();
  const lat0 = page.getByLabel("Waypoint 1 longitude");
  await lat0.fill("80.2"); await lat0.press("Enter");
  await page.getByTestId("route-finish").click();
  await expect(page.getByTestId("route-availability")).toContainText("outside the loaded cellular dataset");
  await expect(page.getByTestId("route-records").locator(".metric-value")).toHaveText("0");
  await expect(page.getByTestId("seg-list").locator('[data-evidence="records"]')).toHaveCount(0);
});

test("invalid coordinates and limits are refused; malformed links are ignored", async ({ page }) => {
  await gotoInsights(page, "&route=12.8,80;banana&cw=10");
  await expect(page.getByRole("status").filter({ hasText: "weren’t recognised" })).toBeVisible();
  await openPanel(page);
  await addByCoordinates(page, [{ lat: 95, lon: 80 }]);
  await expect(page.getByTestId("wp-error")).toBeVisible();
  await addByCoordinates(page, [{ lat: 12.8, lon: 80 }, { lat: 13.9, lon: 80 }]);
  await expect(page.getByTestId("wp-error")).toContainText("100 km");
});

test("drag a waypoint on the map: analysis recomputes once on release", async ({ page }) => {
  test.skip(test.info().project.name.includes("mobile"), "Mouse drag; touch drag uses the same handler");
  await gotoInsights(page, `&route=${ROUTE.map((p) => `${p.lat},${p.lon}`).join(";")}`);
  await frame(page);
  const before = await page.getByTestId("route-length").locator(".metric-value").innerText();
  const pt = await page.evaluate(([la, lo]) => { const m = window.__signal!.map; const q = m.project([lo, la]); const r = m.getCanvas().getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; }, [ROUTE[1].lat, ROUTE[1].lon]);
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.down();
  await page.mouse.move(pt.x + 60, pt.y + 10, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("route-length").locator(".metric-value")).not.toHaveText(before);
  const moved = parse((await page.evaluate(() => new URLSearchParams(location.search).get("route")))!)[1];
  expect(hav(moved, ROUTE[1])).toBeGreaterThan(300);
});

test("density: counts real records, filters, grid size and inspection", async ({ page }) => {
  await gotoInsights(page, "&im=density");
  await openPanel(page);
  await expect(page.getByTestId("density-records").locator(".metric-value")).toHaveText("1,021");
  await expect(page.getByTestId("density-cells").locator(".metric-value")).toHaveText("27"); // one per reported coordinate at 0.01°
  const all = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell").map((r) => ({ radio: r.radio, lat: r.lat, lon: r.lon })));
  await page.getByTestId("ins-filters").locator("summary").click();
  await page.getByTestId("ins-radio").getByRole("radio", { name: "LTE" }).click();
  const lte = all.filter((r) => r.radio === "LTE");
  await expect(page.getByTestId("density-records").locator(".metric-value")).toHaveText(lte.length.toLocaleString("en-IN"));
  await expect(page.getByTestId("density-cells").locator(".metric-value")).toHaveText(String(new Set(lte.map((r) => `${r.lat},${r.lon}`)).size));
  await page.getByTestId("ins-radio").getByRole("radio", { name: "All" }).click();
  await page.getByTestId("grid-size").getByRole("radio", { name: "0.02°" }).click();
  await page.waitForFunction(() => location.search.includes("grid=2"));
  // Independent 0.02° aggregation on the same lattice (edges half-way between 0.01° points)
  const cellsOf = new Set(all.map((r) => `${Math.floor((Math.round(r.lon * 100) + 0.5) / 2)}:${Math.floor((Math.round(r.lat * 100) + 0.5) / 2)}`));
  await expect(page.getByTestId("density-cells").locator(".metric-value")).toHaveText(String(cellsOf.size));
  await page.getByTestId("density-all").locator("summary").click();
  await page.getByTestId("density-table").locator("tbody tr").first().getByRole("button").click();
  await expect(page.getByTestId("density-selected")).toContainText("records");
  await expect(page.getByTestId("insights")).not.toContainText(/signal strength (is|of)|coverage quality|towers? count/i);
});

test("workspace state survives switching to Explore, Compare and Diagnose", async ({ page, isMobile }) => {
  await gotoInsights(page, `&route=${ROUTE.map((p) => `${p.lat},${p.lon}`).join(";")}&cw=1500`);
  const records = await page.getByTestId("route-records").locator(".metric-value").innerText();
  for (const d of ["explore", "compare", "diagnose", "insights"]) await page.getByTestId(`nav-${isMobile ? "bottom" : "top"}-${d}`).click();
  await expect(page.getByTestId("route-records").locator(".metric-value")).toHaveText(records);
  await expect(page.getByTestId("corridor").getByRole("radio", { name: "1.5 km" })).toHaveAttribute("aria-checked", "true");
});

test("keyboard only: build and finish a path from coordinates", async ({ page }) => {
  await gotoInsights(page);
  await openPanel(page);
  await page.getByTestId("route-waypoints").locator("summary").focus();
  if ((await page.getByTestId("route-waypoints").getAttribute("open")) === null) await page.keyboard.press("Enter");
  for (const p of [{ lat: 12.81, lon: 80.03 }, { lat: 12.84, lon: 80.06 }]) {
    await page.getByTestId("wp-lat").focus();
    await page.keyboard.type(String(p.lat));
    await page.keyboard.press("Tab");
    await page.keyboard.type(String(p.lon));
    await page.keyboard.press("Enter");
  }
  await page.getByTestId("route-finish").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("route-summary")).toBeVisible();
  await page.getByTestId("seg-0").locator("button").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("seg-detail")).toBeVisible();
});

test("mobile: tap to add waypoints with the sheet at peek; results open the sheet", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile only");
  await gotoInsights(page);
  await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "peek");
  await expect(page.getByTestId("route-bar")).toBeInViewport();
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.042, 12.815], zoom: 12.2 }));
  await idle(page);
  for (const p of ROUTE.slice(0, 2)) await tapMap(page, p);
  await expect(page.getByTestId("route-status")).toContainText("2 waypoints");
  await page.getByTestId("route-finish").click();
  await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "half");
  await expect(page.getByTestId("route-length")).toBeVisible();
  const box = await page.getByTestId("route-finish").or(page.getByTestId("route-edit")).first().boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(40);
});

test("location privacy: a located device never enters the URL or the route", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 12.8234, longitude: 80.0456 });
  await page.addInitScript(() => {
    const w = window as unknown as { __urls: string[] }; w.__urls = [];
    const orig = history.replaceState.bind(history);
    history.replaceState = (d, u, url) => { w.__urls.push(String(url)); return orig(d, u, url); };
  });
  await gotoInsights(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await idle(page);
  await openPanel(page);
  await addByCoordinates(page, [{ lat: 12.81, lon: 80.03 }, { lat: 12.84, lon: 80.06 }]);
  await page.getByTestId("route-finish").click();
  await page.waitForTimeout(400);
  const urls = await page.evaluate(() => (window as unknown as { __urls: string[] }).__urls);
  expect(urls.some((u) => u.includes("route="))).toBe(true);
  expect(urls.filter((u) => /12\.823|80\.045/.test(decodeURIComponent(u)))).toEqual([]);
});

test.describe("WebGL unavailable", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, ...a: unknown[]) {
        return /webgl/.test(String(t)) ? null : (orig as (...x: unknown[]) => unknown).call(this, t, ...a);
      } as typeof orig;
    });
  });
  test("route and density stay fully usable as tables", async ({ page }) => {
    await page.goto("/regional?w=insights");
    await expect(page.getByTestId("map-fallback")).toBeVisible();
    await openPanel(page);
    await expect(page.getByTestId("route-status")).toContainText("Enter coordinates");
    await addByCoordinates(page, [{ lat: 12.81, lon: 80.03 }, { lat: 12.84, lon: 80.06 }]);
    await page.getByTestId("route-finish").click();
    await expect(page.getByTestId("fallback-segments").locator("tbody tr")).toHaveCount(await page.getByTestId("seg-list").locator("li.seg").count());
    await expect(page.getByTestId("route-records")).toBeVisible();
    await page.getByTestId("ins-mode").getByRole("radio", { name: "Recorded-cell density" }).click();
    await expect(page.getByTestId("map-fallback").getByTestId("density-table")).toBeVisible();
    await expect(page.getByTestId("density-records").locator(".metric-value")).toHaveText("1,021");
  });
});

for (const theme of ["Light", "Dark"] as const) {
  test(`theme switch keeps results; no axe violations (${theme})`, async ({ page }) => {
    test.skip(test.info().project.name.includes("mobile"), "Run once");
    await gotoInsights(page, `&route=${ROUTE.map((p) => `${p.lat},${p.lon}`).join(";")}`);
    const records = await page.getByTestId("route-records").locator(".metric-value").innerText();
    await setTheme(page, theme);
    await page.waitForFunction(() => !!window.__signal!.map.getLayer("corridor-fill") && window.__signal!.map.isStyleLoaded(), undefined, { timeout: 30_000 });
    await expect(page.getByTestId("route-records").locator(".metric-value")).toHaveText(records);
    await page.getByTestId("seg-1").locator("button").click();
    const a = await new AxeBuilder({ page }).include('[data-testid="insights"]').analyze();
    expect(a.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await page.getByTestId("ins-mode").getByRole("radio", { name: "Recorded-cell density" }).click();
    await page.getByTestId("density-all").locator("summary").click();
    const b = await new AxeBuilder({ page }).include('[data-testid="insights"]').analyze();
    expect(b.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ") + " " + n.any.map((x) => x.message).join("")).join(", ")}`)).toEqual([]);
  });
}
