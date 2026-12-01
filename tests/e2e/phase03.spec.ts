import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { focusOn, idle, openPanel, setTheme, waitForMap } from "./helpers";

/** Independent restatement of docs/OPERATOR_IDENTITY.md: ITU assignee → brand; directory matches by code; anything else unknown. */
const opKey = "(r) => ({ 'Bharti Airtel Ltd.': 'Airtel', 'BSNL': 'BSNL', 'Hutchison Essar South Ltd.': 'Vodafone (Vi lineage)', 'Hutchison Essar Cellular Ltd.': 'Vodafone (Vi lineage)', 'Aircell Cellular Ltd': 'Aircel (legacy)', 'Tata Teleservices Ltd/GSM': 'Tata Docomo (legacy)', 'Reliance Communications Ltd/GSM': 'Reliance Communications (legacy)' })[r.networkOperator] ?? ({ '405-869': 'Jio', '405-852': 'Vi (legacy Idea)' })[`${r.mcc}-${r.mnc}`] ?? `Unknown operator (${r.mcc}-${r.mnc})`";

async function gotoCompare(page: Page, query = "") {
  await page.goto(`/regional?w=compare${query}`);
  await waitForMap(page);
  await expect(page.getByTestId("compare-view")).toBeVisible();
  await openPanel(page);
}

/** Independent recomputation in the page from the loaded records (no app code). */
async function expected(page: Page, a: string, b: string, scan?: { lat: number; lon: number; r: number }) {
  return page.evaluate(([a, b, scan, keyFn]) => {
    const key = new Function("r", `return (${keyFn})(r)`) as (r: unknown) => string;
    const R = 6371008.8, rad = Math.PI / 180;
    const within = (p: { lat: number; lon: number }) => !scan || 2 * R * Math.asin(Math.sqrt(Math.sin(((p.lat - scan.lat) * rad) / 2) ** 2 + Math.cos(scan.lat * rad) * Math.cos(p.lat * rad) * Math.sin(((p.lon - scan.lon) * rad) / 2) ** 2)) <= scan.r;
    const cells = window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell" && within(r));
    const A = cells.filter((r) => key(r) === a), B = cells.filter((r) => key(r) === b);
    const ca = new Set(A.map((r) => `${r.lat},${r.lon}`)), cb = new Set(B.map((r) => `${r.lat},${r.lon}`));
    const shared = [...ca].filter((k) => cb.has(k)).length;
    const pct = (n: number, t: number) => (t ? (Math.round((n / t) * 1000) / 10).toFixed(1) + "%" : "—");
    return {
      a: A.length, b: B.length, ca: ca.size, cb: cb.size, shared, onlyA: ca.size - shared, onlyB: cb.size - shared,
      gsmA: pct(A.filter((r) => r.radio === "GSM").length, A.length), lteB: pct(B.filter((r) => r.radio === "LTE").length, B.length),
    };
  }, [a, b, scan ?? null, opKey] as const);
}

const fmt = (n: number) => n.toLocaleString("en-IN");

test.describe("Compare workspace", () => {
  test("metrics, technology shares and coordinate overlap match an independent count", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await page.getByTestId(page.viewportSize()!.width < 900 ? "nav-bottom-compare" : "nav-top-compare").click();
    await expect(page.getByTestId("compare-view")).toBeVisible();
    await openPanel(page);
    const a = await page.getByTestId("compare-a").inputValue();
    const b = await page.getByTestId("compare-b").inputValue();
    expect(a).not.toBe(b);
    const e = await expected(page, a, b);
    await expect(page.getByTestId("cmp-records-a")).toHaveText(fmt(e.a));
    await expect(page.getByTestId("cmp-records-b")).toHaveText(fmt(e.b));
    await expect(page.getByTestId("cmp-coords-a")).toHaveText(String(e.ca));
    await expect(page.getByTestId("cmp-coords-b")).toHaveText(String(e.cb));
    await expect(page.getByTestId("cmp-shared")).toHaveText(String(e.shared));
    await expect(page.getByTestId("cmp-only-a")).toHaveText(String(e.onlyA));
    await expect(page.getByTestId("cmp-only-b")).toHaveText(String(e.onlyB));
    await expect(page.getByTestId("tech-GSM")).toContainText(e.gsmA);
    await expect(page.getByTestId("tech-LTE")).toContainText(e.lteB);
    await expect(page.getByTestId("compare-locations").locator("li")).toHaveCount(e.onlyA + e.onlyB + e.shared);
    // No affirmative quality claims (the disclaimer itself negates them: "more records is not … a stronger signal").
    await expect(page.getByTestId("compare-view")).not.toContainText(/(has|have|offers?) (better|more|stronger) (coverage|signal)|best network|winner|ranked/i);
    await page.waitForFunction(() => window.location.search.includes("w=compare"));
  });

  test("selectors are independent, swap works, and identical choices are explained", async ({ page }) => {
    await gotoCompare(page);
    const a0 = await page.getByTestId("compare-a").inputValue();
    const b0 = await page.getByTestId("compare-b").inputValue();
    await page.getByTestId("compare-a").selectOption({ value: "BSNL" });
    await expect(page.getByTestId("compare-b")).toHaveValue(b0);
    const e = await expected(page, "BSNL", b0);
    await expect(page.getByTestId("cmp-records-a")).toHaveText(fmt(e.a));
    await page.getByTestId("compare-swap").click();
    await expect(page.getByTestId("compare-a")).toHaveValue(b0);
    await expect(page.getByTestId("compare-b")).toHaveValue("BSNL");
    await page.getByTestId("compare-a").selectOption({ value: "BSNL" });
    await expect(page.getByTestId("compare-same")).toBeVisible();
    expect(a0).not.toBe("");
  });

  test("directory-matched operators are labelled as such and counted from their codes, not guessed", async ({ page }) => {
    await gotoCompare(page);
    const values = await page.getByTestId("compare-a").locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(values).toEqual(expect.arrayContaining(["Jio", "Vi (legacy Idea)"]));
    expect(values.some((v) => v.startsWith("Unknown operator ("))).toBe(false); // every code in this dataset now has an assignment or directory match
    await page.getByTestId("compare-a").selectOption({ value: "Jio" });
    const e = await expected(page, "Jio", await page.getByTestId("compare-b").inputValue());
    await expect(page.getByTestId("cmp-records-a")).toHaveText(fmt(e.a));
  });

  test("scan comparison counts only records within the radius and labels partial scope", async ({ page }) => {
    // centre on the study-area edge so the circle crosses it
    const centre = await (async () => { await page.goto("/regional"); await waitForMap(page);
      return page.evaluate(() => { const c = window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell"); return { lat: Math.max(...c.map((r) => r.lat)), lon: Number(((Math.min(...c.map((r) => r.lon)) + Math.max(...c.map((r) => r.lon))) / 2).toFixed(4)) }; }); })();
    await gotoCompare(page, `&in=scan&scan=${centre.lat}%2C${centre.lon}%2C3000`);
    await expect(page.getByTestId("compare-scope-partial")).toContainText("Partial");
    const a = await page.getByTestId("compare-a").inputValue(), b = await page.getByTestId("compare-b").inputValue();
    const e = await expected(page, a, b, { lat: centre.lat, lon: centre.lon, r: 3000 });
    await expect(page.getByTestId("cmp-records-a")).toHaveText(fmt(e.a));
    await expect(page.getByTestId("cmp-records-b")).toHaveText(fmt(e.b));
    await page.getByTestId("compare-scope").getByRole("radio", { name: "Study area" }).click();
    const all = await expected(page, a, b);
    await expect(page.getByTestId("cmp-records-a")).toHaveText(fmt(all.a));
  });

  test("a scan outside the dataset says so instead of reporting zero", async ({ page }) => {
    await gotoCompare(page, "&in=scan&scan=13.0827%2C80.2757%2C2000");
    await expect(page.getByTestId("compare-scope-outside")).toContainText("Outside available cellular dataset");
    await expect(page.getByTestId("compare-empty")).toHaveCount(0);
    await expect(page.getByTestId("compare-scope-outside")).toContainText("different from no coverage");
    await expect(page.getByTestId("compare-view")).not.toContainText(/there is no coverage|no network here|dead zone/i);
  });

  test("switching workspaces and themes keeps camera, selection and overlays", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const { x, y } = await focusOn(page, "estimated_cell", 14);
    await page.mouse.click(x, y);
    await expect(page.getByTestId("group-view")).toBeVisible();
    await idle(page);
    const before = await page.evaluate(() => ({ c: window.__signal!.map.getCenter(), z: window.__signal!.map.getZoom() }));
    const nav = page.viewportSize()!.width < 900 ? "nav-bottom" : "nav-top";
    await page.getByTestId(`${nav}-compare`).click();
    await expect(page.getByTestId("compare-view")).toBeVisible();
    await page.waitForFunction(async () => ((await (window.__signal!.map.getSource("compare") as unknown as { getData: () => Promise<{ features: unknown[] }> }).getData()).features.length > 0));
    await setTheme(page, (await page.locator("html").getAttribute("data-theme")) === "dark" ? "Light" : "Dark");
    await page.waitForFunction(() => !!window.__signal!.map.getLayer("compare-points") && window.__signal!.map.isStyleLoaded());
    await page.getByTestId(`${nav}-explore`).click();
    await expect(page.getByTestId("group-view")).toBeVisible();
    const after = await page.evaluate(() => ({ c: window.__signal!.map.getCenter(), z: window.__signal!.map.getZoom() }));
    expect(after.z).toBeCloseTo(before.z, 6);
    expect(after.c.lat).toBeCloseTo(before.c.lat, 6);
  });
});

test.describe("URL state", () => {
  test("restores workspace, assignments, scan area and map position from a link", async ({ page }) => {
    // A link made before brand names (ITU assignee value) still resolves to the same records.
    await page.goto("/regional?w=compare&a=BSNL&b=Aircell+Cellular+Ltd&in=scan&scan=12.8231%2C80.0442%2C2000&at=12.81%2C80.03%2C13.5");
    await waitForMap(page);
    await openPanel(page);
    await expect(page.getByTestId("compare-a")).toHaveValue("BSNL");
    await expect(page.getByTestId("compare-b")).toHaveValue("Aircel (legacy)");
    await expect(page.getByTestId("compare-scope").getByRole("radio", { checked: true })).toContainText("Area Scan");
    await page.waitForFunction(() => Math.abs(window.__signal!.map.getZoom() - 13.5) < 0.01 && Math.abs(window.__signal!.map.getCenter().lat - 12.81) < 1e-4);
    const e = await expected(page, "BSNL", "Aircel (legacy)", { lat: 12.8231, lon: 80.0442, r: 2000 });
    await expect(page.getByTestId("cmp-records-a")).toHaveText(fmt(e.a));
  });

  test("restores Explore filters and scan", async ({ page }) => {
    await page.goto("/regional?op=BSNL&radio=GSM&scan=12.8231%2C80.0442%2C2000");
    await waitForMap(page);
    await expect(page.getByTestId("scan-result")).toBeVisible();
    const n = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.networkOperator === "BSNL" && r.radio === "GSM").length);
    await page.getByTestId("scan-title").getByText(/radius/).waitFor();
    await page.keyboard.press("Escape").catch(() => {});
    await page.getByRole("button", { name: "Explore", exact: true }).first().click();
    await expect(page.getByTestId("metric-cells")).toContainText(String(n));
  });

  test("invalid and unknown parameters are ignored with a notice, and the URL is normalised", async ({ page }) => {
    await page.goto("/regional?w=admin&radio=5G&a=NotAnOperator&at=999%2C80%2C12&op=BSNL");
    await waitForMap(page);
    await expect(page.getByRole("status").filter({ hasText: "weren’t recognised" })).toBeVisible();
    await expect(page.getByTestId("overview")).toBeVisible();
    await page.waitForFunction(() => window.location.search.includes("op=BSNL") && !/5G|admin|NotAnOperator|999/.test(window.location.search));
  });

  test("map position is written to the URL without adding history entries", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const len = await page.evaluate(() => history.length);
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.05, 12.83], zoom: 13.25 }));
    await page.waitForFunction(() => window.location.search.includes("at=12.83%2C80.05%2C13.25"));
    expect(await page.evaluate(() => history.length)).toBe(len);
  });

  test("copy link puts the current view on the clipboard", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "clipboard permissions");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/regional?w=compare");
    await waitForMap(page);
    await page.getByTestId("copy-link").click();
    await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("w=compare");
    expect(text).toContain("a=");
  });
});

test.describe("Geolocation (explicit, private)", () => {
  test("is never requested automatically", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __geoCalls: number }).__geoCalls = 0;
      const orig = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...a: Parameters<typeof orig>) => { (window as unknown as { __geoCalls: number }).__geoCalls++; return orig(...a); };
    });
    await page.goto("/regional");
    await waitForMap(page);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(0);
  });

  test("inside the study area: marker shown, location kept out of the URL, sharing asks first", async ({ page, context }) => {
    await context.grantPermissions(["geolocation", "clipboard-read", "clipboard-write"]);
    await context.setGeolocation({ latitude: 12.8231, longitude: 80.0442 });
    await page.goto("/regional");
    await waitForMap(page);
    await page.getByTestId("locate").click();
    await expect(page.getByTestId("loc-inside")).toBeVisible();
    await idle(page);
    expect(await page.evaluate(async () => (await (window.__signal!.map.getSource("me") as unknown as { getData: () => Promise<{ type: string }> }).getData()).type)).toBe("Feature");
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.location.search)).not.toContain("at=");
    await page.getByTestId("loc-scan").click();
    await expect(page.getByTestId("scan-result")).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.location.search)).not.toMatch(/scan=|at=/);
    expect(await page.evaluate(() => JSON.stringify(localStorage) + document.cookie)).not.toContain("12.8231");
    await page.getByTestId("copy-link").click();
    await expect(page.getByTestId("share-dialog")).toBeVisible();
    await page.getByTestId("share-without").click();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).not.toMatch(/scan=|at=/);
  });

  test("outside the study area: explains missing data, offers the study area", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 13.0827, longitude: 80.2757 });
    await page.goto("/regional");
    await waitForMap(page);
    await page.getByTestId("locate").click();
    await expect(page.getByTestId("loc-outside")).toContainText("Outside available cellular dataset");
    await expect(page.getByTestId("loc-outside")).toContainText(/km from the study area/);
    await expect(page.getByTestId("loc-outside")).not.toContainText(/no signal|dead zone/i);
    await page.getByTestId("loc-study-area").click();
    await idle(page);
    const inScope = await page.evaluate(() => { const c = window.__signal!.map.getCenter(); return c.lat > 12.78 && c.lat < 12.86 && c.lng > 80.0 && c.lng < 80.08; });
    expect(inScope).toBe(true);
    await page.getByTestId("loc-clear").click();
    await expect(page.getByTestId("loc-outside")).toHaveCount(0);
  });

  test("denied permission is handled", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: 1, message: "denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError), 50);
    });
    await page.goto("/regional");
    await waitForMap(page);
    await page.getByTestId("locate").click();
    await expect(page.getByTestId("loc-denied")).toContainText("denied");
  });

  test("timeout and unavailable are handled", async ({ page }) => {
    await page.addInitScript(() => {
      let n = 0;
      navigator.geolocation.getCurrentPosition = (_ok, err) => setTimeout(() => err?.({ code: n++ === 0 ? 3 : 2, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError), 50);
    });
    await page.goto("/regional");
    await waitForMap(page);
    await page.getByTestId("locate").click();
    await expect(page.getByTestId("loc-timeout")).toBeVisible();
    await page.getByTestId("loc-timeout").getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("loc-unavailable")).toBeVisible();
  });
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

  test("shows a list instead of a blank map; inspection, scan and attribution still work", async ({ page }) => {
    await page.goto("/regional");
    await expect(page.getByTestId("map-fallback")).toBeVisible();
    await expect(page.getByTestId("map-fallback")).toContainText("Map unavailable");
    await expect(page.getByTestId("metric-cells")).toContainText("1,021");
    const rows = page.getByTestId("fallback-list").locator("li");
    await expect(rows).toHaveCount(Number(await page.getByTestId("metric-locations").locator(".metric-value").innerText()));
    await expect(page.getByTestId("fallback-attribution")).toContainText("OpenCelliD");
    await expect(page.getByTestId("fallback-attribution")).toContainText("OpenStreetMap");
    await page.getByTestId("fallback-search").fill("BSNL");
    const filtered = await rows.count();
    expect(filtered).toBeGreaterThan(0);
    expect(filtered).toBeLessThanOrEqual(27);
    await rows.first().getByRole("button").first().click();
    await expect(page.getByTestId("group-view")).toBeVisible();
    await openPanel(page);
    await page.getByTestId("group-records").locator("button").first().click();
    await expect(page.getByTestId("record-view")).toContainText("CC-BY-SA-4.0");
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    const handle = page.getByTestId("sheet-handle");
    if (await handle.isVisible()) while ((await page.getByTestId("context-panel").getAttribute("data-sheet")) !== "peek") await handle.click();
    await page.getByTestId("fallback-search").fill("");
    await rows.first().getByRole("button", { name: /Area Scan around/ }).click();
    await expect(page.getByTestId("scan-cell-count")).toBeVisible();
  });

  test("compare still computes without a map", async ({ page }) => {
    await page.goto("/regional?w=compare");
    await expect(page.getByTestId("map-fallback")).toBeVisible();
    await expect(page.getByTestId("compare-view")).toBeVisible();
    await expect(page.getByTestId("compare-legend-inline")).toBeAttached();
    const n = await page.getByTestId("fallback-list").locator("li").count();
    await openPanel(page);
    const shared = Number(await page.getByTestId("cmp-shared").innerText()), a = Number(await page.getByTestId("cmp-only-a").innerText()), b = Number(await page.getByTestId("cmp-only-b").innerText());
    expect(n).toBe(shared + a + b);
  });
});

test.describe("Compare layout and accessibility", () => {
  test.skip(({ isMobile }) => isMobile, "explicit viewports; run once");
  for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 800]]) {
    test(`${w}x${h}: compare has no overflow and selectors are reachable`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await gotoCompare(page);
      const o = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: innerWidth }));
      expect(o.doc).toBeLessThanOrEqual(o.vw);
      await expect(page.getByTestId("compare-a")).toBeInViewport();
      await expect(page.getByTestId("compare-b")).toBeInViewport();
      await expect(page.getByTestId("copy-link")).toBeInViewport();
    });
  }
  for (const theme of ["Light", "Dark"] as const) {
    test(`compare ${theme} has no serious or critical axe violations`, async ({ page }) => {
      await gotoCompare(page);
      await setTheme(page, theme);
      const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).exclude(".maplibregl-canvas-container").analyze();
      expect(res.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
    });
  }
  test("compare controls work from the keyboard", async ({ page }) => {
    await gotoCompare(page);
    const b0 = await page.getByTestId("compare-b").inputValue();
    await page.getByTestId("compare-swap").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("compare-a")).toHaveValue(b0);
    // Tab order: A selector → swap → B selector (native selects are keyboard-operable by the platform).
    await page.getByTestId("compare-a").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("compare-swap")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("compare-b")).toBeFocused();
  });
});
