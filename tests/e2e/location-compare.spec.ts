import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { haversineCount, idle, openPanel, setTheme, waitForMap } from "./helpers";

/** Location Compare and Data Confidence (Phase 05.1) on the REAL dataset; counts checked by independent haversine. */
type P = { lat: number; lon: number };
const A = { lat: 12.82, lon: 80.04 }, B = { lat: 12.84, lon: 80.06 };
const area = (p: P, r = 2000) => `${p.lat},${p.lon},${r}`;
const cellsOf = (page: Page) => page.evaluate(() => window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell").map((r) => ({ id: r.id, lat: r.lat, lon: r.lon })));
const hv = (a: P, b: P) => { const R = 6371008.8, r = Math.PI / 180; const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const num = async (page: Page, id: string) => Number((await page.getByTestId(id).innerText()).replace(/,/g, ""));

async function gotoLoc(page: Page, q = "") {
  await page.goto(`/regional?w=compare&cm=loc${q}`);
  await waitForMap(page);
  await expect(page.getByTestId("loc-compare")).toBeVisible();
}
async function clickAt(page: Page, p: P) {
  const pt = await page.evaluate(([la, lo]) => { const m = window.__signal!.map; const q = m.project([lo, la]); const r = m.getCanvas().getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; }, [p.lat, p.lon]);
  await page.mouse.click(pt.x, pt.y);
}

test("mode switching keeps both Compare modes' state", async ({ page }) => {
  await page.goto("/regional?w=compare");
  await waitForMap(page);
  await expect(page.getByTestId("compare-view")).toBeVisible();
  await page.getByTestId("compare-mode").getByRole("radio", { name: "Locations" }).click();
  await expect(page.getByTestId("loc-empty")).toBeVisible();
  await page.waitForFunction(() => location.search.includes("cm=loc"));
  await page.getByTestId("compare-mode").getByRole("radio", { name: "Networks" }).click();
  await expect(page.getByTestId("compare-summary")).toBeVisible();
});

test("place A and B on the map; results match independent geodesic counts", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop pointer flow; mobile flow below");
  await gotoLoc(page);
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.05, 12.83], zoom: 12.5 }));
  await idle(page);
  await page.getByTestId("area-pick-a").click();
  await expect(page.getByTestId("loc-hint")).toContainText("area A");
  await clickAt(page, A);
  await expect(page.getByTestId("loc-hint")).toContainText("area B"); // picking moves on to B
  await clickAt(page, B);
  await expect(page.getByTestId("loc-results")).toBeVisible();
  await page.waitForFunction(() => new URLSearchParams(location.search).has("lb"));
  const q = new URLSearchParams(await page.evaluate(() => location.search));
  const [pa, pb] = (["la", "lb"] as const).map((k) => { const [lat, lon, r] = q.get(k)!.split(",").map(Number); return { lat, lon, r }; });
  expect(pa.r).toBe(2000); expect(pb.r).toBe(2000);
  const cells = await cellsOf(page);
  const inA = cells.filter((c) => hv(c, pa) <= 2000), inB = cells.filter((c) => hv(c, pb) <= 2000);
  expect(await num(page, "loc-records-a")).toBe(inA.length);
  expect(await num(page, "loc-records-b")).toBe(inB.length);
  expect(await num(page, "loc-coords-a")).toBe(new Set(inA.map((c) => `${c.lat},${c.lon}`)).size);
  const both = inA.filter((c) => inB.some((d) => d.id === c.id)).length;
  expect(await num(page, "loc-both")).toBe(both);
  expect(await num(page, "loc-only-a")).toBe(inA.length - both);
  expect(await num(page, "loc-only-b")).toBe(inB.length - both);
  await expect(page.getByTestId("loc-area-a")).toHaveText(`${(Math.PI * 4).toFixed(1)} km²`);
  await expect(page.getByTestId("loc-connection")).toContainText("Connection quality not measured for this location");
  await expect(page.getByTestId("loc-compare")).not.toContainText(/better coverage than|stronger signal|more reliable/i);
});

test("coordinates, reported locations, labels, radius, unequal radii, swap and clear", async ({ page }) => {
  await gotoLoc(page);
  await openPanel(page);
  await page.getByTestId("area-lat-a").fill(String(A.lat));
  await page.getByTestId("area-lon-a").fill(String(A.lon));
  await page.getByTestId("area-apply-a").click();
  await page.getByTestId("area-loc-b").selectOption({ index: 1 }); // largest reported location
  await expect(page.getByTestId("loc-results")).toBeVisible();
  await page.getByTestId("loc-edit").click();
  const label = page.getByTestId("area-label-a");
  await label.fill("Campus <x>");
  await label.press("Enter");
  await expect(page.getByTestId("area-strip").or(page.getByTestId("loc-summary")).first()).toBeVisible();
  await expect(page.getByTestId("loc-summary")).toContainText("A"); // hostile label rejected → falls back to A
  await label.fill("Campus");
  await label.press("Enter");
  await expect(page.getByTestId("loc-summary")).toContainText("Campus");
  await page.waitForFunction(() => location.search.includes("na=Campus"));
  // shared radius change
  const cells = await cellsOf(page);
  await page.getByTestId("loc-radius").getByRole("radio", { name: "5 km" }).click();
  expect(await num(page, "loc-records-a")).toBe(haversineCount(cells, A, 5000));
  await page.waitForFunction(() => /la=[^&]*%2C5000|la=[^&]*,5000/.test(location.search) && /lb=[^&]*(%2C|,)5000/.test(location.search));
  // unequal radii need an explicit opt-in and explain themselves
  await page.getByTestId("loc-unequal").check();
  await page.getByTestId("loc-radius-b").getByRole("radio", { name: "1 km" }).click();
  await expect(page.getByTestId("loc-unequal-note")).toContainText("Unequal areas");
  await expect(page.getByTestId("loc-area-b")).toHaveText(`${Math.PI.toFixed(1)} km²`);
  // swap
  const a0 = await page.getByTestId("loc-records-a").innerText(), b0 = await page.getByTestId("loc-records-b").innerText();
  await page.getByTestId("loc-swap-edit").click();
  await expect(page.getByTestId("loc-records-a")).toHaveText(b0);
  await expect(page.getByTestId("loc-records-b")).toHaveText(a0);
  await page.getByTestId("loc-clear").click();
  await expect(page.getByTestId("loc-empty")).toBeVisible();
  await page.waitForFunction(() => !location.search.includes("la="));
});

test("overlapping, identical and outside-dataset areas", async ({ page }) => {
  await gotoLoc(page, `&la=${area(A)}&lb=${area(A)}`);
  await expect(page.getByTestId("loc-overlap")).toContainText("identical");
  await expect(page.getByTestId("loc-only-a")).toHaveText("0");
  await gotoLoc(page, `&la=${area(A)}&lb=12.95,80.3,2000`);
  await expect(page.getByTestId("loc-records-b")).toHaveText("0");
  await expect(page.getByTestId("loc-scope-b")).toContainText("Outside");
  await expect(page.getByTestId("loc-scope-note")).toBeVisible();
  await expect(page.getByTestId("loc-overlap")).toContainText("don’t overlap");
});

test("fit control frames both areas; Diagnose is reachable but never linked", async ({ page, isMobile }) => {
  await gotoLoc(page, `&la=${area(A)}&lb=${area(B)}`);
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.3, 13.2], zoom: 14 }));
  await idle(page);
  await openPanel(page);
  await page.getByTestId("loc-fit").click();
  await idle(page);
  const c = await page.evaluate(() => window.__signal!.map.getCenter());
  expect(Math.abs(c.lng - 80.05)).toBeLessThan(isMobile ? 0.05 : 0.02);
  await page.getByTestId("loc-diagnose").click();
  await expect(page.getByTestId("diagnose")).toBeVisible();
  await expect(page.getByTestId("diagnose")).not.toContainText(/12\.82|Potheri|area A/);
});

test("Data Confidence from Compare, Explore and Insights: facts and statuses, no score", async ({ page }) => {
  await gotoLoc(page, `&la=${area(A)}&lb=12.84,80.074,2000`);
  await openPanel(page);
  await page.getByTestId("loc-results").getByTestId("evidence-open").click();
  const ev = page.getByTestId("evidence");
  await expect(ev).toBeVisible();
  await expect(ev.getByTestId("ev-completeness").first()).toContainText("Not measured");
  await expect(ev.getByTestId("ev-completeness").first()).toHaveAttribute("data-status", "unknown");
  await expect(ev.getByTestId("ev-records").first()).toContainText(await page.getByTestId("loc-records-a").innerText());
  await expect(ev.getByTestId("ev-intersection").first()).toHaveAttribute("data-status", "available");
  await expect(ev.getByTestId("ev-timestamps").first()).toContainText("Not provided");
  await expect(ev.getByTestId("ev-snapshot")).toContainText("2026-07-24");
  await expect(ev).toContainText("Connection quality");
  await expect(ev).toContainText("Not measured for this location");
  await expect(ev).not.toContainText(/\d+\s*% (confiden|reliab)|score:|rating/i);
  await ev.getByTestId("evidence-pick").getByRole("radio", { name: /^B/ }).click();
  await expect(ev.getByTestId("ev-intersection").first()).toHaveAttribute("data-status", "partial");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("evidence-dialog")).not.toBeVisible();
  // Explore
  await page.goto("/regional");
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("overview").getByTestId("evidence-open").click();
  await expect(page.getByTestId("evidence-selection")).toHaveText("Whole dataset");
  await expect(page.getByTestId("evidence").getByTestId("ev-records").first()).toContainText("1,021");
  await page.keyboard.press("Escape");
  // Insights
  await page.goto("/regional?w=insights&im=density");
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("insights").getByTestId("evidence-open").click();
  await expect(page.getByTestId("evidence")).toBeVisible();
});

test("keyboard: set both areas and open the evidence inspector", async ({ page }) => {
  await gotoLoc(page);
  await openPanel(page);
  for (const [s, p] of [["a", A], ["b", B]] as const) {
    await page.getByTestId(`area-lat-${s}`).focus();
    await page.keyboard.type(String(p.lat));
    await page.keyboard.press("Tab");
    await page.keyboard.type(String(p.lon));
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("loc-results")).toBeVisible();
  await page.getByTestId("loc-results").getByTestId("evidence-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("evidence")).toBeVisible();
});

test("mobile: after both areas are set, results come before configuration", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile only");
  await gotoLoc(page);
  await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.05, 12.83], zoom: 12 }));
  await idle(page);
  await openPanel(page);
  await page.getByTestId("area-pick-a").click();
  await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "peek");
  await page.waitForTimeout(400); // sheet transition
  await clickAt(page, A);
  await clickAt(page, B);
  await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "half");
  await expect(page.getByTestId("area-strip")).toBeVisible();
  await expect(page.getByTestId("area-editors")).toHaveCount(0);
  const strip = await page.getByTestId("area-strip").boundingBox(), table = await page.getByTestId("loc-summary").boundingBox();
  expect(table!.y).toBeGreaterThan(strip!.y);
});

test("workspace and theme switches keep the comparison", async ({ page, isMobile }) => {
  await gotoLoc(page, `&la=${area(A)}&na=Campus&lb=${area(B)}`);
  const a = await page.getByTestId("loc-records-a").innerText();
  for (const d of ["explore", "insights", "diagnose", "compare"]) await page.getByTestId(`nav-${isMobile ? "bottom" : "top"}-${d}`).click();
  await expect(page.getByTestId("loc-records-a")).toHaveText(a);
  await setTheme(page, "Dark");
  await page.waitForFunction(() => !!window.__signal!.map.getLayer("loc-line-a") && window.__signal!.map.isStyleLoaded(), undefined, { timeout: 30_000 });
  await expect(page.getByTestId("loc-summary")).toContainText("Campus");
  if (!isMobile) {
    const r = await new AxeBuilder({ page }).include('[data-testid="loc-compare"]').analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
});

test("privacy: a located device is never used as an area or written to the URL", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 12.8234, longitude: 80.0456 });
  await page.addInitScript(() => {
    const w = window as unknown as { __urls: string[] }; w.__urls = [];
    const orig = history.replaceState.bind(history);
    history.replaceState = (d, u, url) => { w.__urls.push(String(url)); return orig(d, u, url); };
  });
  await gotoLoc(page, `&la=${area(A)}&lb=${area(B)}`);
  await page.getByTestId("locate").click();
  await expect(page.getByTestId("loc-inside")).toBeVisible();
  await idle(page);
  await page.waitForTimeout(400);
  const urls = await page.evaluate(() => (window as unknown as { __urls: string[] }).__urls);
  expect(urls.filter((u) => /12\.823|80\.045/.test(decodeURIComponent(u)))).toEqual([]);
  await expect(page.getByTestId("loc-summary")).not.toContainText("12.823");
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
  test("coordinate controls, comparison table and evidence work without the map", async ({ page }) => {
    await page.goto("/regional?w=compare&cm=loc");
    await expect(page.getByTestId("map-fallback")).toBeVisible();
    await openPanel(page);
    await expect(page.getByTestId("area-pick-a")).toBeDisabled();
    for (const [s, p] of [["a", A], ["b", B]] as const) {
      await page.getByTestId(`area-lat-${s}`).fill(String(p.lat));
      await page.getByTestId(`area-lon-${s}`).fill(String(p.lon));
      await page.getByTestId(`area-apply-${s}`).click();
    }
    await expect(page.getByTestId("map-fallback").getByTestId("loc-summary")).toBeVisible();
    await page.getByTestId("loc-results").getByTestId("evidence-open").click();
    await expect(page.getByTestId("evidence")).toBeVisible();
  });
});
