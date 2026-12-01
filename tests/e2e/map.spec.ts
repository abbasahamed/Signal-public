import { expect, test } from "@playwright/test";
import { focusOn, haversineCount, idle, openFilters, openPanel, setTheme, waitForMap, type Rec } from "./helpers";

const fmt = (n: number) => n.toLocaleString("en-IN");

test.describe("data, attribution and selection", () => {
  test("counts come from the dataset and attribution is visible", async ({ page, request }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const manifest = await (await request.get("/data/chennai-chengalpattu/manifest.json")).json();
    const cells = manifest.layers.find((l: { source: string }) => l.source === "opencellid");
    const osm = manifest.layers.find((l: { source: string }) => l.source === "openstreetmap");
    const locations = await page.evaluate(() => new Set(window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell").map((r) => `${r.lat},${r.lon}`)).size);
    await expect(page.getByTestId("metric-cells")).toContainText(fmt(cells.recordCount));
    await expect(page.getByTestId("metric-locations")).toContainText(String(locations));
    await expect(page.getByTestId("metric-structures")).toContainText(String(osm.recordCount));
    const attrib = page.locator(".maplibregl-ctrl-attrib");
    await expect(attrib).toContainText("OpenCelliD");
    await expect(attrib).toContainText("CC BY-SA 4.0");
    await expect(attrib).toContainText("OpenStreetMap contributors");
    const box = (await attrib.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    await expect(page.getByTestId("attribution")).toContainText("OpenCelliD");
    await expect(page.getByTestId("attribution")).toContainText("ODbL-1.0");
  });

  test("clicking a mapped structure shows its record", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const { rec, x, y } = await focusOn(page, "mapped_infrastructure", 16);
    await page.mouse.click(x, y);
    await expect(page.getByTestId("record-view")).toBeVisible();
    await expect(page.getByTestId("selected")).toContainText(rec.id);
    await expect(page.getByTestId("selected")).toContainText("ODbL-1.0");
  });

  test("clicking a cell location opens its same-coordinate group and records", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const { rec, x, y } = await focusOn(page, "estimated_cell", 14);
    const expected = await page.evaluate(([la, lo]) => window.__signal!.records().filter((r) => r.lat === la && r.lon === lo).length, [rec.lat, rec.lon]);
    await page.mouse.click(x, y);
    await expect(page.getByTestId("group-title")).toHaveText(`${fmt(expected)} cell record${expected === 1 ? "" : "s"}`);
    await expect(page.getByTestId("group-records").locator("li")).toHaveCount(expected);
    await openPanel(page);
    await page.getByTestId("group-records").locator("button").first().click();
    await expect(page.getByTestId("record-view")).toContainText("estimated_cell");
    await expect(page.getByTestId("selected")).toContainText("CC-BY-SA-4.0");
    await expect(page.getByTestId("selected")).toContainText("Rounded to 0.01°");
  });
});

test.describe("filters and Area Scan after migration", () => {
  test("operator and radio filters narrow cell records", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await openPanel(page);
    const bsnl = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.networkOperator === "BSNL").length);
    await openFilters(page);
    await page.getByTestId("operator-filter").selectOption({ label: `BSNL (${bsnl})` });
    await expect(page.getByTestId("metric-cells")).toContainText(String(bsnl));
    expect(await page.evaluate(() => window.__signal!.records().filter((r) => r.recordType === "estimated_cell").every((r) => r.networkOperator === "BSNL"))).toBe(true);
    await page.getByTestId("radio-filter").getByRole("radio", { name: "GSM" }).click();
    const expected = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.networkOperator === "BSNL" && r.radio === "GSM").length);
    await expect(page.getByTestId("metric-cells")).toContainText(String(expected));
    expect(await page.evaluate(() => window.__signal!.records().filter((r) => r.recordType === "estimated_cell").every((r) => r.radio === "GSM"))).toBe(true);
    // structures are unaffected by cell-only filters
    const osm = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.recordType === "mapped_infrastructure").length);
    await expect(page.getByTestId("metric-structures")).toContainText(String(osm));
  });

  test("Area Scan counts equal an independent geodesic count", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.0442, 12.8231], zoom: 12 }));
    await idle(page);
    await openPanel(page);
    await page.getByTestId("radius").fill("3000");
    await page.getByTestId("scan-centre").click();
    await expect(page.getByTestId("scan-result")).toBeVisible();
    const text = await page.getByTestId("scan-centre").innerText();
    const [lat, lon, within] = (/Centre ([\d.]+), ([\d.]+), radius (\d+) m/.exec(text) ?? []).slice(1).map(Number);
    expect(within).toBe(3000);
    const recs = await page.evaluate(() => window.__signal!.records());
    const cells = recs.filter((r) => r.recordType === "estimated_cell");
    const structs = recs.filter((r) => r.recordType === "mapped_infrastructure");
    const cellCount = Number((await page.getByTestId("scan-cell-count").innerText()).replace(/\D+/g, " ").trim().split(" ")[0]);
    expect(Math.abs(cellCount - haversineCount(cells, { lat, lon }, 3000))).toBeLessThanOrEqual(1); // centre shown at 5 dp
    expect(cellCount).toBeGreaterThan(0);
    const sCount = haversineCount(structs, { lat, lon }, 3000);
    if (sCount > 0) await expect(page.getByTestId("scan-structure-count")).toContainText(String(sCount));
  });

  test("radius is raised to 1 km for rounded cell positions", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await openPanel(page);
    await page.getByTestId("radius").fill("300");
    await page.getByTestId("scan-centre").click();
    await expect(page.getByTestId("radius-clamped")).toBeVisible();
    await expect(page.getByTestId("scan-centre")).toContainText("radius 1000 m");
  });
});

test.describe("study-area messaging", () => {
  test("outside the study area says data is unavailable, not no coverage", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.2757, 13.0827], zoom: 12 }));
    await idle(page);
    await page.getByTestId("scan-centre-map").click();
    await expect(page.getByTestId("scan-outside")).toContainText("Outside available cellular dataset");
    await expect(page.getByTestId("scan-result")).not.toContainText(/no coverage/i);
  });

  test("inside the study area, zero matches is distinguished from unavailable data", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const combo = await page.evaluate(() => {
      const cells = window.__signal!.allRecords().filter((r) => r.recordType === "estimated_cell");
      const BRAND: Record<string, string> = { "Bharti Airtel Ltd.": "Airtel", BSNL: "BSNL", "Hutchison Essar South Ltd.": "Vodafone (Vi lineage)", "Hutchison Essar Cellular Ltd.": "Vodafone (Vi lineage)",
        "Aircell Cellular Ltd": "Aircel (legacy)", "Tata Teleservices Ltd/GSM": "Tata Docomo (legacy)", "Reliance Communications Ltd/GSM": "Reliance Communications (legacy)" };
      const DIR: Record<string, string> = { "405-869": "Jio", "405-852": "Vi (legacy Idea)" };
      const key = (c: (typeof cells)[number]) => (c.networkOperator && BRAND[c.networkOperator]) ?? DIR[`${c.mcc}-${c.mnc}`] ?? `Unknown operator (${c.mcc}-${c.mnc})`;
      const ops = [...new Set(cells.map(key))];
      const radios = [...new Set(cells.map((r) => r.radio!))];
      for (const o of ops) for (const r of radios) if (!cells.some((c) => key(c) === o && c.radio === r)) return { o, r, n: cells.filter((c) => key(c) === o).length };
      return null;
    });
    test.skip(!combo, "every operator × radio combination has records");
    await openPanel(page);
    await openFilters(page);
    await page.getByTestId("operator-filter").selectOption({ label: `${combo!.o} (${combo!.n})` });
    await page.getByTestId("radio-filter").getByRole("radio", { name: combo!.r }).click();
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.04, 12.82], zoom: 12 }));
    await page.getByTestId("scan-centre").click();
    await expect(page.getByTestId("scan-zero")).toContainText("none match the current filters");
    await expect(page.getByTestId("scan-outside")).toHaveCount(0);
  });
});

test.describe("theme", () => {
  test("choice persists across reloads and themes the map", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await setTheme(page, "Dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => localStorage.getItem("signal-theme"))).toBe("dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await waitForMap(page);
    // getPaintProperty throws while a style swap is in flight; treat that as "not yet".
    await page.waitForFunction(() => { try { return String(window.__signal!.map.getPaintProperty("background", "background-color")).toLowerCase() === "#15181c"; } catch { return false; } });
    await setTheme(page, "Light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("switching theme keeps camera, filters and selection", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await openPanel(page);
    const bsnl = await page.evaluate(() => window.__signal!.allRecords().filter((r) => r.networkOperator === "BSNL").length);
    await openFilters(page);
    await page.getByTestId("operator-filter").selectOption({ label: `BSNL (${bsnl})` });
    if (await page.getByTestId("sheet-handle").isVisible()) { await page.getByTestId("sheet-handle").click(); }
    const { rec, x, y } = await focusOn(page, "mapped_infrastructure", 15.5);
    await page.mouse.click(x, y);
    await expect(page.getByTestId("selected")).toContainText(rec.id);
    await idle(page); // sheet layouts ease the camera to keep the selection above the sheet
    const before = await page.evaluate(() => ({ c: window.__signal!.map.getCenter(), z: window.__signal!.map.getZoom(), bg: String(window.__signal!.map.getPaintProperty("background", "background-color")) }));
    const current = await page.locator("html").getAttribute("data-theme");
    await setTheme(page, current === "dark" ? "Light" : "Dark");
    await page.waitForFunction((bg) => { const m = window.__signal!.map; return m.isStyleLoaded() && !!m.getLayer("background") && String(m.getPaintProperty("background", "background-color")) !== bg && !!m.getLayer("cell-groups"); }, before.bg);
    const after = await page.evaluate(() => ({ c: window.__signal!.map.getCenter(), z: window.__signal!.map.getZoom() }));
    expect(after.z).toBeCloseTo(before.z, 6);
    expect(after.c.lat).toBeCloseTo(before.c.lat, 6);
    expect(after.c.lng).toBeCloseTo(before.c.lng, 6);
    await expect(page.getByTestId("selected")).toContainText(rec.id);
    expect(await page.evaluate(() => window.__signal!.records().filter((r) => r.recordType === "estimated_cell").every((r) => r.networkOperator === "BSNL"))).toBe(true);
    expect(await page.evaluate(() => !!window.__signal!.map.getSource("structures") && !!window.__signal!.map.getLayer("scope-line"))).toBe(true);
  });
});

test.describe("states", () => {
  test("error state when the dataset cannot be fetched", async ({ page }) => {
    await page.route("**/data/*/manifest.json", (r) => r.fulfill({ status: 500, body: "boom" }));
    await page.goto("/regional");
    await expect(page.getByTestId("error")).toContainText("HTTP 500");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dataset unavailable");
    await expect(page.getByTestId("legend")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("empty state for a dataset with no records", async ({ page }) => {
    await page.route("**/data/*/manifest.json", (r) => r.fulfill({ json: { schemaVersion: 1, region: { id: "x", name: "Empty test region", bbox: [0, 0, 1, 1] }, generatedAt: "", layers: [], blocked: [] } }));
    await page.goto("/regional");
    await expect(page.getByTestId("empty")).toBeVisible();
  });

  test("records stay usable when the basemap provider fails", async ({ page }) => {
    await page.route("https://tiles.openfreemap.org/**", (r) => r.abort());
    await page.goto("/regional");
    await waitForMap(page);
    await expect(page.getByTestId("basemap-error")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("metric-cells")).toContainText(/\d/);
  });
});

test.describe("navigation and keyboard", () => {
  test("responsive primary navigation; unavailable destinations explain themselves", async ({ page, isMobile }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const shown = page.getByTestId(isMobile ? "nav-bottom" : "nav-top");
    await expect(shown).toBeVisible();
    await expect(page.getByTestId(isMobile ? "nav-top" : "nav-bottom")).toBeHidden();
    await expect(shown.getByRole("button", { name: "Explore" })).toHaveAttribute("aria-current", "page");
    // Phase 05: Insights became a real workspace, so every destination is now available (previously asserted unavailable).
    const insights = shown.getByRole("button", { name: "Insights" });
    await expect(insights).not.toHaveAttribute("aria-disabled", "true");
    await insights.click();
    await expect(insights).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("insights")).toBeVisible();
    await expect(shown.getByRole("button", { name: "Compare" })).not.toHaveAttribute("aria-disabled", "true");
  });

  test("search, selection and scan work from the keyboard", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      if (await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "search")) break;
    }
    await expect(page.getByTestId("search")).toBeFocused();
    await page.keyboard.type("BSNL");
    await expect(page.getByRole("listbox", { name: "Matching records" })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("record-view")).toBeVisible();
    await expect(page.getByTestId("record-title")).toBeFocused();
    await expect(page.getByTestId("selected")).toContainText("BSNL");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("group-view")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overview")).toBeVisible();
    await page.getByTestId("theme-button").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("theme-control").getByRole("radio", { checked: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("theme-button")).toBeFocused();
    // On sheet layouts the map controls are hidden while the sheet is expanded; collapse it so the control is reachable.
    const handle = page.getByTestId("sheet-handle");
    if (await handle.isVisible()) while ((await page.getByTestId("context-panel").getAttribute("data-sheet")) !== "peek") await handle.click();
    await expect(page.getByTestId("scan-centre-map")).toBeVisible();
    await page.getByTestId("scan-centre-map").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("scan-result")).toBeAttached();
    await expect(page.getByTestId("scan-title")).toHaveText(/radius/);
  });
});

test.describe("mobile bottom sheet", () => {
  test("expands, collapses and opens on selection without covering attribution", async ({ page, isMobile }) => {
    test.skip(!isMobile, "sheet layout only");
    await page.goto("/regional");
    await waitForMap(page);
    const handle = page.getByTestId("sheet-handle");
    const sheet = page.getByTestId("context-panel");
    await expect(handle).toHaveAttribute("aria-expanded", "false");
    const attrib = (await page.locator(".maplibregl-ctrl-attrib").boundingBox())!;
    const sheetTop = (await sheet.boundingBox())!.y + 0; // transformed position
    expect(attrib.y + attrib.height).toBeLessThanOrEqual(sheetTop + 1);
    await handle.click();
    await expect(sheet).toHaveAttribute("data-sheet", "half");
    await expect(handle).toHaveAttribute("aria-expanded", "true");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-sheet", "full");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-sheet", "peek");
    const { x, y } = await focusOn(page, "mapped_infrastructure", 16);
    await page.mouse.click(x, y);
    await expect(sheet).toHaveAttribute("data-sheet", "half");
    await expect(page.getByTestId("record-view")).toBeInViewport();
    const hb = (await handle.boundingBox())!;
    expect(hb.height).toBeGreaterThanOrEqual(24);
  });
});

export type { Rec };

test.describe("Phase 02.1 refinements", () => {
  test("Enter in the radius field runs an Area Scan", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await openPanel(page);
    await page.getByTestId("radius").fill("2500");
    await page.getByTestId("radius").press("Enter");
    await expect(page.getByTestId("scan-centre")).toContainText("radius 2500 m");
  });

  test("a new panel view starts at its headline", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await openPanel(page);
    await page.locator(".context-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await page.locator(".context-scroll").evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    await page.getByTestId("scan-centre").click();
    await expect(page.getByTestId("scan-title")).toBeInViewport();
    expect(await page.locator(".context-scroll").evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("selection ring is sized to the selected marker", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const { rec, x, y } = await focusOn(page, "estimated_cell", 14);
    await page.mouse.click(x, y);
    await expect(page.getByTestId("group-view")).toBeVisible();
    const r = await page.evaluate(async () => {
      const d = await (window.__signal!.map.getSource("selection") as unknown as { getData: () => Promise<{ properties: { r: number } }> }).getData();
      return d.properties.r;
    });
    const count = await page.evaluate(([la, lo]) => window.__signal!.records().filter((c) => c.lat === la && c.lon === lo).length, [rec.lat, rec.lon]);
    // Phase 03.1: area-proportional discs, radius = min(20, 8 + (√n − 1) × 0.8)
    expect(r).toBeCloseTo(Math.min(20, 8 + (Math.sqrt(count) - 1) * 0.8), 6);
  });

  test("touch layouts get 40-44 px controls and an inline legend", async ({ page, isMobile }) => {
    test.skip(!isMobile, "coarse pointer only");
    await page.goto("/regional");
    await waitForMap(page);
    await openPanel(page);
    await expect(page.getByTestId("legend-inline")).toBeVisible();
    await expect(page.getByTestId("legend")).toHaveCount(0);
    // Measure the border-box layout height. The sheet's translation can introduce fractional error in viewport bounds.
    const h = (loc: ReturnType<typeof page.locator>) => loc.evaluate((el) => Number.parseFloat(getComputedStyle(el).height));
    expect(await h(page.getByTestId("radio-filter").getByRole("radio").first())).toBeGreaterThanOrEqual(40);
    await openFilters(page);
    expect(await h(page.getByTestId("operator-filter"))).toBeGreaterThanOrEqual(44);
    expect(await h(page.getByTestId("scan-centre"))).toBeGreaterThanOrEqual(44);
    await page.getByTestId("scan-centre").click();
    expect(await h(page.locator(".back-btn"))).toBeGreaterThanOrEqual(44);
  });

  test("keyboard focus inside a peeking sheet expands it; a cancelled drag does not lock the sheet", async ({ page, isMobile }) => {
    test.skip(!isMobile, "sheet layout only");
    await page.goto("/regional");
    await waitForMap(page);
    const sheet = page.getByTestId("context-panel");
    await expect(sheet).toHaveAttribute("data-sheet", "peek");
    await page.getByTestId("limitations-link").focus();
    await expect(sheet).toHaveAttribute("data-sheet", "half");
    const handle = page.getByTestId("sheet-handle");
    await handle.dispatchEvent("pointerdown", { pointerId: 7, isPrimary: true, clientY: 500, bubbles: true });
    await handle.dispatchEvent("pointercancel", { pointerId: 7, isPrimary: true, bubbles: true });
    await handle.click();
    await expect(sheet).toHaveAttribute("data-sheet", "full");
  });
});
