import { expect, test } from "@playwright/test";
import { idle, openPanel, RELEASE_VERSION, waitForMap } from "./helpers";

test.describe("Phase 08.4.5 UI/UX polish", () => {
  test("accurate regional heading and build tag", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);
    await expect(page.getByTestId("study-eyebrow")).toHaveText("Cellular study area");
    await expect(page.locator("h1.overview-title")).toHaveText("Kattankulathur");
    await expect(page.getByTestId("study-place")).toHaveText("Chengalpattu, Tamil Nadu");
    await expect(page.getByTestId("study-sub")).toContainText("55 km²");
    await expect(page.getByTestId("build-tag")).toContainText(`v${RELEASE_VERSION}`);
  });

  test("dataset boundary is hidden by default in Explore, toggleable, and shown contextually", async ({ page, isMobile }) => {
    await page.goto("/regional");
    await waitForMap(page);
    const scopeFeatures = () => page.evaluate(async () => {
      const s = window.__signal!.map.getSource("scope") as { getData?: () => Promise<GeoJSON.GeoJSON> } | undefined;
      const d = s?.getData ? await s.getData() : null;
      return d && d.type === "FeatureCollection" ? d.features.length : d ? 1 : 0;
    });
    expect(await page.evaluate(() => !!window.__signal!.map.getLayer("scope-label"))).toBe(false);
    expect(await scopeFeatures()).toBe(0);

    await openPanel(page);
    await expect(page.getByTestId("layer-scope")).not.toBeChecked();
    await page.getByTestId("layer-scope").check();
    await expect.poll(scopeFeatures).toBe(1);
    await page.getByTestId("layer-scope").uncheck();
    await expect.poll(scopeFeatures).toBe(0);

    // Contextual display in Area Scan, Location Compare, and Insights
    await page.getByTestId("scan-centre").click();
    await expect.poll(scopeFeatures).toBe(1);
    await page.getByTestId(isMobile ? "nav-bottom-insights" : "nav-top-insights").click();
    await expect.poll(scopeFeatures).toBe(1);
  });

  test("compact location panel, privacy mode, Locate Me zoom, and return to study area", async ({ page, context, isMobile }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 12.823, longitude: 80.044, accuracy: 35 });

    let externalTileReqs = 0;
    await page.route("**/*openfreemap.org/**", (route) => {
      if (route.request().url().includes("/tiles/")) externalTileReqs++;
      return route.continue();
    });

    await page.goto("/regional");
    await waitForMap(page);
    const beforeExternal = externalTileReqs;

    await page.getByTestId("locate-me").click();
    await expect(page.getByTestId("loc-inside")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("loc-privacy-mode")).toHaveText("Offline · private");
    await expect(page.getByTestId("loc-scan")).toBeVisible();
    await expect(page.getByTestId("loc-map-note")).toContainText("No map requests leave this device");

    await idle(page);
    const zoom = await page.evaluate(() => window.__signal!.map.getZoom());
    expect(zoom).toBeGreaterThanOrEqual(13);
    expect(zoom).toBeLessThanOrEqual(15);
    expect(externalTileReqs).toBe(beforeExternal);

    // No operator label overlaps the "You are here" marker or map controls
    const overlaps = await page.evaluate(() => {
      const me = document.querySelector('[data-testid="me-marker"]')?.getBoundingClientRect();
      const labels = [...document.querySelectorAll('[data-testid="op-label"]')].map((e) => e.getBoundingClientRect());
      if (!me) return -1;
      return labels.filter((l) => l.left < me.right && l.right > me.left && l.top < me.bottom && l.bottom > me.top).length;
    });
    expect(overlaps).toBe(0);

    if (isMobile) {
      // Mobile: me-marker stays visible above the bottom sheet
      const sheetTop = await page.getByTestId("context-panel").evaluate((e) => e.getBoundingClientRect().top);
      const meBottom = await page.getByTestId("me-marker").evaluate((e) => e.getBoundingClientRect().bottom);
      expect(meBottom).toBeLessThanOrEqual(sheetTop + 8);
      await openPanel(page);
    }

    // Return to study area resets padding and private mode
    await page.getByTestId("loc-study-area").click();
    await idle(page);
    const padding = await page.evaluate(() => window.__signal!.map.getPadding());
    expect(padding.bottom ?? 0).toBeLessThanOrEqual(200);
  });

  test("adaptive operator labels across zoom tiers and selected operator priority", async ({ page }) => {
    await page.goto("/regional");
    await waitForMap(page);

    // Low zoom: minimal non-overlapping labels
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.04, 12.82], zoom: 11 }));
    await idle(page);
    const lowCount = await page.getByTestId("op-label").count();
    expect(lowCount).toBeGreaterThan(0);
    expect(lowCount).toBeLessThanOrEqual(8);

    // High zoom: detailed breakdown, zero label-to-label collisions
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.04, 12.82], zoom: 13.8 }));
    await idle(page);
    const collisions = await page.evaluate(() => {
      const rects = [...document.querySelectorAll('[data-testid="op-label"]')].map((e) => e.getBoundingClientRect());
      let hits = 0;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i], b = rects[j];
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) hits++;
        }
      }
      return hits;
    });
    expect(collisions).toBe(0);

    // Filtered operator visibility (Airtel)
    await openPanel(page);
    await page.getByTestId("major-filter").getByRole("radio", { name: "Airtel" }).click();
    await idle(page);
    await expect.poll(async () => (await page.getByTestId("op-label").allInnerTexts()).every((t) => /Airtel \d+/.test(t))).toBe(true);
  });

  test("manual panning is not interrupted during continuous location updates", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 12.823, longitude: 80.044, accuracy: 25 });
    await page.goto("/regional");
    await waitForMap(page);

    await page.getByTestId("locate-me").click();
    await expect(page.getByTestId("loc-inside")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("loc-more").locator("summary").click();
    await page.getByTestId("loc-watch").click();
    await expect(page.getByTestId("loc-watch")).toHaveAttribute("aria-pressed", "true");

    // Pan away manually
    await page.evaluate(() => window.__signal!.map.jumpTo({ center: [80.02, 12.81], zoom: 13.5 }));
    await idle(page);

    // Simulate a new watchPosition update
    await context.setGeolocation({ latitude: 12.824, longitude: 80.045, accuracy: 20 });
    await page.waitForTimeout(400);
    const centre = await page.evaluate(() => window.__signal!.map.getCenter());
    expect(centre.lng).toBeCloseTo(80.02, 2);
    expect(centre.lat).toBeCloseTo(12.81, 2);
  });
});
