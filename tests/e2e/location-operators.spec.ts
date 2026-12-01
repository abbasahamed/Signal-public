import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { idle, openFilters, openPanel, setTheme, waitForMap } from "./helpers";

/**
 * Phase 08.4.1: current-location marker and brand-first operators. SYNTHETIC geolocation fixtures only;
 * operator counts on the REAL dataset, checked against an independent restatement of docs/OPERATOR_IDENTITY.md.
 */
const ME = { latitude: 12.8234, longitude: 80.0456, accuracy: 120 };
const COORD = /12\.823|80\.045/;
const DIR: Record<string, string> = { "405-869": "Jio", "405-852": "Vi (legacy Idea)" };
const BRAND: Record<string, string> = { "Bharti Airtel Ltd.": "Airtel", BSNL: "BSNL", "Hutchison Essar South Ltd.": "Vodafone (Vi lineage)", "Hutchison Essar Cellular Ltd.": "Vodafone (Vi lineage)",
  "Aircell Cellular Ltd": "Aircel (legacy)", "Tata Teleservices Ltd/GSM": "Tata Docomo (legacy)", "Reliance Communications Ltd/GSM": "Reliance Communications (legacy)" };

async function audit(page: Page) {
  const external: string[] = [];
  await page.route("https://tiles.openfreemap.org/**", async (route) => {
    external.push(route.request().url());
    if (route.request().url().includes("/styles/")) return route.fulfill({ json: { version: 8, sources: { audit: { type: "raster", tiles: ["https://tiles.openfreemap.org/audit/{z}/{x}/{y}.png"], tileSize: 256 } }, layers: [{ id: "audit", type: "raster", source: "audit" }] } });
    return route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __urls: string[]; __geo: number; __watch: number; __clear: number }; w.__urls = []; w.__geo = 0; w.__watch = 0; w.__clear = 0;
    const rs = history.replaceState.bind(history), ps = history.pushState.bind(history);
    history.replaceState = (d, u, url) => { w.__urls.push(String(url)); return rs(d, u, url); };
    history.pushState = (d, u, url) => { w.__urls.push(String(url)); return ps(d, u, url); };
    const g = navigator.geolocation;
    const get = g.getCurrentPosition.bind(g), watch = g.watchPosition.bind(g), clear = g.clearWatch.bind(g);
    g.getCurrentPosition = (...a: Parameters<typeof get>) => { w.__geo++; return get(...a); };
    g.watchPosition = (...a: Parameters<typeof watch>) => { w.__watch++; return watch(...a); };
    g.clearWatch = (id: number) => { w.__clear++; return clear(id); };
  });
  return external;
}
async function grant(context: BrowserContext, p = ME) { await context.grantPermissions(["geolocation"]); await context.setGeolocation(p); }
const meFeatures = (page: Page) => page.evaluate(() => {
  const m = window.__signal!.map;
  const data = (id: string) => (m.getSource(id) as unknown as { serialize(): { data?: unknown } } | undefined)?.serialize().data;
  const d = data("me") as GeoJSON.Feature<GeoJSON.Point> | undefined;
  const a = data("me-accuracy") as GeoJSON.Feature<GeoJSON.Polygon> | undefined;
  return { point: d?.geometry?.type === "Point" ? d.geometry.coordinates : null, ring: a?.geometry?.type === "Polygon" ? a.geometry.coordinates[0][0] : null,
    layers: ["me-accuracy-fill", "me-accuracy-line"].every((l) => !!m.getLayer(l)) };
});
const nav = (page: Page, d: string) => page.getByTestId(`nav-${page.viewportSize()!.width < 900 ? "bottom" : "top"}-${d}`).click();

test("location is requested only on explicit action; the marker shows the real position and accuracy ring", async ({ page, context }) => {
  const external = await audit(page);
  await grant(context);
  await page.goto("/regional");
  await waitForMap(page);
  await idle(page);
  expect(await page.evaluate(() => (window as unknown as { __geo: number }).__geo)).toBe(0);
  expect((await meFeatures(page)).point).toBeNull();
  const before = external.length;
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await expect(page.getByTestId("loc-fix")).toContainText("±120 m");
  await expect(page.getByTestId("loc-fix")).toContainText("not towers");
  await expect(page.getByTestId("loc-fix")).toContainText("You are here");
  const f = await meFeatures(page);
  expect(f.layers).toBe(true);
  // DOM marker with a visible label, placed exactly at the reported position, above every map layer
  const marker = page.getByTestId("me-marker");
  await expect(marker).toBeVisible();
  // Compare positions once the camera has arrived (since 08.4.3 it moves only after the offline map is ready) and settled.
  await page.waitForFunction(({ latitude, longitude }) => { const m = window.__signal!.map; const c = m.getCenter(); return !m.isMoving() && Math.abs(c.lat - latitude) < 1e-4 && Math.abs(c.lng - longitude) < 1e-4; }, ME);
  await idle(page);
  await expect(marker).toContainText("You are here");
  const [box, proj] = await Promise.all([marker.locator(".me-pin").boundingBox(), page.evaluate(([lo, la]) => { const m = window.__signal!.map; const q = m.project([lo, la]); const r = m.getCanvas().getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; }, [ME.longitude, ME.latitude])]);
  expect(Math.abs(box!.x + box!.width / 2 - proj.x)).toBeLessThan(2);
  expect(Math.abs(box!.y + box!.height / 2 - proj.y)).toBeLessThan(2);
  expect(f.point![0]).toBeCloseTo(ME.longitude, 6);
  expect(f.point![1]).toBeCloseTo(ME.latitude, 6);
  // Ring radius equals the browser-reported accuracy (independent haversine)
  const [lon, lat] = f.ring!, R = 6371008.8, r = Math.PI / 180;
  const d = 2 * R * Math.asin(Math.sqrt(Math.sin(((lat - ME.latitude) * r) / 2) ** 2 + Math.cos(ME.latitude * r) * Math.cos(lat * r) * Math.sin(((lon - ME.longitude) * r) / 2) ** 2));
  expect(Math.abs(d - ME.accuracy)).toBeLessThan(1);
  await idle(page);
  expect(external.slice(before).filter((u) => !u.includes("/styles/"))).toEqual([]); // no tiles fetched at the user's position
});

test("recentre, workspace switching, theme change and Scan Around Me keep the marker and leak nothing", async ({ page, context }) => {
  const external = await audit(page);
  await grant(context);
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  const before = external.length;
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.0, 12.9], zoom: 13 }));
  // Desktop: the locate control becomes "Centre on my location". Phones (controls hidden under the half sheet): the notice's button.
  if (page.viewportSize()!.width < 900) { await openPanel(page); await page.getByTestId("loc-recentre").click(); } else await page.getByTestId("locate").click();
  await page.waitForFunction(({ latitude, longitude }) => { const c = window.__signal!.map.getCenter(); return !window.__signal!.map.isMoving() && Math.abs(c.lat - latitude) < 1e-4 && Math.abs(c.lng - longitude) < 1e-4; }, ME);
  for (const w of ["compare", "insights", "explore"]) { await nav(page, w); expect((await meFeatures(page)).point).not.toBeNull(); }
  await setTheme(page, "Dark");
  await page.waitForFunction(() => !!window.__signal!.map.getLayer("me-accuracy-fill") && window.__signal!.map.isStyleLoaded());
  await expect(page.getByTestId("me-marker")).toBeVisible();
  await expect.poll(async () => (await meFeatures(page)).point).not.toBeNull();
  await openPanel(page);
  await page.getByTestId("loc-scan").click();
  await expect(page.getByTestId("scan-result")).toBeVisible();
  await expect(page.getByTestId("scan-centre")).toContainText("12.8234");
  await expect(page.getByTestId("scan-nearest-note")).toContainText("not the cell serving your device");
  expect((await meFeatures(page)).point).not.toBeNull();
  await page.getByTestId("scan-actions-add").click();
  await page.getByTestId("scan-actions-save").click();
  await idle(page);
  const urls = await page.evaluate(() => (window as unknown as { __urls: string[] }).__urls);
  expect(urls.filter((u) => COORD.test(decodeURIComponent(u)))).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(COORD);
  expect(external.slice(before).filter((u) => !u.includes("/styles/"))).toEqual([]);
  await page.getByTestId("passport-open").click();
  await expect(page.getByTestId("passport-doc")).not.toContainText(COORD);
});

test("continuous updates only when switched on; the watcher is cleared on stop and clear", async ({ page, context }) => {
  await audit(page);
  await grant(context);
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __watch: number }).__watch)).toBe(0);
  await openPanel(page);
  await page.getByTestId("loc-more").locator("summary").click(); // "Keep updating" moved into the location details (Phase 08.4.3)
  await page.getByTestId("loc-watch").click();
  await expect(page.getByTestId("loc-watch")).toHaveAttribute("aria-pressed", "true");
  await context.setGeolocation({ latitude: 12.83, longitude: 80.05, accuracy: 40 });
  await expect.poll(async () => (await meFeatures(page)).point?.[1]).toBeCloseTo(12.83, 5);
  await page.getByTestId("loc-watch").click();
  expect(await page.evaluate(() => (window as unknown as { __clear: number }).__clear)).toBe(1);
  await page.getByTestId("loc-watch").click();
  await page.getByTestId("loc-clear").click();
  expect(await page.evaluate(() => (window as unknown as { __clear: number }).__clear)).toBe(2);
  expect((await meFeatures(page)).point).toBeNull();
});

test("an old fix is labelled as possibly out of date", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (ok) => setTimeout(() => ok({ coords: { latitude: 12.8234, longitude: 80.0456, accuracy: 30, altitude: null, altitudeAccuracy: null, heading: null, speed: null, toJSON: () => ({}) }, timestamp: Date.now() - 5 * 60_000, toJSON: () => ({}) } as GeolocationPosition), 20);
  });
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-stale")).toBeVisible();
});

test("denied and unavailable locations are stated honestly and show no marker", async ({ page }) => {
  await page.addInitScript(() => {
    let n = 0;
    navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: n++ === 0 ? 1 : 2, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError), 20);
  });
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-denied")).toBeVisible();
  expect((await meFeatures(page)).point).toBeNull();
  await openPanel(page);
  await page.getByTestId("loc-denied").getByRole("button", { name: "Dismiss" }).click();
  if (page.viewportSize()!.width < 900) { const h = page.getByTestId("sheet-handle"); for (let i = 0; i < 3 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) !== "peek"; i++) { await h.click(); await page.waitForTimeout(300); } }
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-unavailable")).toBeVisible();
  expect((await meFeatures(page)).point).toBeNull();
});

test("brand-first operators with historical assignee disclosure, filters, search and compare counts", async ({ page }) => {
  await page.goto("/regional");
  await waitForMap(page);
  const expected = await page.evaluate(([B, D]) => {
    const c = window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell");
    const out: Record<string, number> = {};
    for (const r of c) { const k = (r.networkOperator && B[r.networkOperator]) ?? D[`${r.mcc}-${r.mnc}`] ?? `Unknown operator (${r.mcc}-${r.mnc})`; out[k] = (out[k] ?? 0) + 1; }
    return out;
  }, [BRAND, DIR] as const);
  expect(Object.keys(expected).sort()).toEqual(["Aircel (legacy)", "Airtel", "BSNL", "Jio", "Reliance Communications (legacy)", "Tata Docomo (legacy)", "Vi (legacy Idea)", "Vodafone (Vi lineage)"]);
  expect(Object.values(expected).reduce((a, b) => a + b, 0)).toBe(1021);
  await openPanel(page);
  await openFilters(page);
  const labels = await page.getByTestId("operator-filter").locator("option").allInnerTexts();
  for (const [k, n] of Object.entries(expected)) expect(labels).toContain(`${k} (${n})`);
  expect(labels.join(" ")).not.toMatch(/Bharti|Hutchison|Unresolved|Unknown operator/);
  await expect(page.getByText("Historical assignments may not reflect current operation").first()).toBeVisible();
  // legacy records stay discoverable; record detail shows brand first, assignee and code second
  await page.getByTestId("search").fill("Aircell");
  await page.getByRole("option").first().click();
  const detail = page.getByTestId("operator-detail");
  await expect(detail).toContainText("Aircel (legacy)");
  await expect(detail).toContainText("Historical assignee: Aircell Cellular Ltd");
  await expect(detail).toContainText("MCC/MNC 404-41");
  await page.getByTestId("search").fill("405-869");
  await expect(page.getByRole("option").first()).toContainText("Jio");
  // Compare by brand, counts against the independent mapping
  await page.goto("/regional?w=compare");
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("compare-a").selectOption({ value: "Airtel" });
  await page.getByTestId("compare-b").selectOption({ value: "Vodafone (Vi lineage)" });
  await expect(page.getByTestId("cmp-records-a")).toHaveText(expected.Airtel.toLocaleString("en-IN"));
  await expect(page.getByTestId("cmp-records-b")).toHaveText(expected["Vodafone (Vi lineage)"].toLocaleString("en-IN"));
  // Data Confidence carries the mapping evidence, including the unverified third-party claims
  await page.getByTestId("evidence-open").click();
  const ev = page.getByTestId("ev-source-operator-identity");
  await expect(ev).toContainText("Jio · Directory match");
  await expect(ev).toContainText("JIO - Tamil Nadu");
  await expect(ev).toContainText("Vodafone (Vi lineage) · Historical assignment / lineage");
  await expect(ev).toContainText("Bharti Airtel Ltd.");
});

test("exports carry brand names; CSV header names the operator", async ({ page }) => {
  await page.goto("/regional?w=compare");
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("cmp-actions-add").click();
  await page.getByTestId("passport-open").click();
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId("pp-csv-network").click()]);
  const { readFileSync } = await import("node:fs");
  const csv = readFileSync((await d.path())!, "utf8");
  expect(csv.split("\r\n")[0]).toMatch(/^side,operator,records/);
  expect(csv).toMatch(/\nA,Airtel,/);
});

test("mobile: locate, marker and Scan Around Me", async ({ page, context, isMobile }) => {
  test.skip(!isMobile, "Mobile only");
  await audit(page);
  await grant(context);
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await expect.poll(async () => (await meFeatures(page)).point).not.toBeNull();
  await openPanel(page);
  await page.getByTestId("loc-scan").click();
  await expect(page.getByTestId("scan-result")).toBeVisible();
  const box = await page.getByTestId("locate").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(40);
});

test("no location yet: a labelled Locate me action, and manual scans offer it instead of omitting it silently", async ({ page, context }) => {
  await audit(page);
  await grant(context);
  await page.goto("/regional");
  await waitForMap(page);
  await expect(page.getByTestId("locate-me")).toHaveText(/Locate me/);
  await expect(page.getByTestId("me-marker")).toHaveCount(0);
  await openPanel(page);
  await page.getByTestId("scan-centre").click();
  await expect(page.getByTestId("scan-you")).toContainText("Your location isn’t shown");
  await page.getByTestId("scan-locate").click();
  await expect(page.getByTestId("me-marker")).toBeVisible();
  await expect(page.getByTestId("locate-me")).toContainText("You are here");
  // Back to a manual scan of another place: the marker stays, and the distance to it is stated
  if (page.viewportSize()!.width < 900) await openPanel(page);
  await page.getByRole("button", { name: "Explore" }).first().click();
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.03, 12.80], zoom: 13 }));
  await idle(page);
  await openPanel(page);
  await page.getByTestId("scan-centre").click();
  await expect(page.getByTestId("scan-you")).toContainText("from this scan centre");
  await expect(page.getByTestId("me-marker")).toBeAttached();
  expect((await meFeatures(page)).point).not.toBeNull();
});

test("operator labels on the map: brand names with counts; mixed groups show every operator", async ({ page }) => {
  await page.goto("/regional");
  await waitForMap(page);
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.04, 12.82], zoom: 13.6 }));
  await idle(page);
  const labels = page.getByTestId("op-label");
  await expect.poll(() => labels.count()).toBeGreaterThan(3);
  const check = await page.evaluate(() => {
    const groups = new Map<string, Set<string>>();
    const MAJ = (r: { networkOperator: string | null; mcc: number | null; mnc: number | null }) => {
      const code = `${r.mcc}-${r.mnc}`;
      if (code === "405-869") return "jio";
      if (["405-852", "404-84", "404-43"].includes(code)) return "vi";
      if (["404-40", "404-94"].includes(code)) return "airtel";
      if (code === "404-64") return "bsnl";
      return "other";
    };
    for (const r of window.__signal!.allRecords().filter((x) => x.recordType === "estimated_cell")) {
      const k = `${r.lat},${r.lon}`; const s = groups.get(k) ?? new Set<string>(); s.add(MAJ(r)); groups.set(k, s);
    }
    return [...document.querySelectorAll<HTMLElement>('[data-testid="op-label"]')].map((el) => ({
      key: el.dataset.key!, segs: el.querySelectorAll(".op-seg").length, expected: groups.get(el.dataset.key!)?.size ?? -1, text: el.innerText,
    }));
  });
  for (const c of check) expect(c.segs).toBe(c.expected); // never a mixed group shown as one operator
  expect(check.some((c) => c.expected > 1)).toBe(true);
  expect(check.map((c) => c.text).join(" ")).toMatch(/Airtel \d+/);
  expect(check.map((c) => c.text).join(" ")).toMatch(/Jio|Vi|BSNL/);
  // Zoomed out, clusters carry compact operator labels too (summed per operator); far out, none
  await page.evaluate(() => window.__signal!.map.jumpTo({ zoom: 11 }));
  await idle(page);
  await expect.poll(() => page.locator('[data-testid="op-label"][data-cluster="true"]').count()).toBeGreaterThan(0);
  await page.evaluate(() => window.__signal!.map.jumpTo({ zoom: 9.5 }));
  await idle(page);
  await expect(labels).toHaveCount(0);
});

test("major operator filter: Jio, Airtel, Vi, BSNL and other; links keep it", async ({ page }) => {
  await page.goto("/regional");
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("major-filter").getByRole("radio", { name: "Jio" }).click();
  await expect(page.getByTestId("major-hint")).toContainText("Directory match");
  await page.waitForFunction(() => location.search.includes("mo=jio"));
  const codes = await page.evaluate(() => [...new Set(window.__signal!.records().filter((r) => r.recordType === "estimated_cell").map((r) => `${r.mcc}-${r.mnc}`))]);
  expect(codes).toEqual(["405-869"]);
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.05, 12.84], zoom: 13.6 }));
  await idle(page);
  await expect.poll(() => page.getByTestId("op-label").count()).toBeGreaterThan(0);
  // Labels refresh on the next source update after the filter; wait for them to settle (same condition).
  await expect.poll(async () => (await page.getByTestId("op-label").allInnerTexts()).every((t) => /^Jio \d+$/.test(t.trim()))).toBe(true);
  await page.goto("/regional?mo=vi");
  await waitForMap(page);
  const vi = await page.evaluate(() => [...new Set(window.__signal!.records().filter((r) => r.recordType === "estimated_cell").map((r) => `${r.mcc}-${r.mnc}`))].sort());
  expect(vi).toEqual(["404-43", "404-84", "405-852"]);
  // Links from earlier releases still resolve
  await page.goto("/regional?w=compare&a=Unknown+operator+(405-869)&b=Hutch%2FVodafone+(legacy)");
  await waitForMap(page);
  await openPanel(page);
  await expect(page.getByTestId("compare-a")).toHaveValue("Jio");
  await expect(page.getByTestId("compare-b")).toHaveValue("Vodafone (Vi lineage)");
});
