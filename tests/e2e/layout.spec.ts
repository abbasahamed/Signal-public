import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { setTheme, waitForMap } from "./helpers";

const SIZES = [
  { name: "1440x900", width: 1440, height: 900, sheet: false },
  { name: "1280x800", width: 1280, height: 800, sheet: false },
  { name: "1024x768", width: 1024, height: 768, sheet: false },
  { name: "768x1024", width: 768, height: 1024, sheet: true },
  { name: "390x844", width: 390, height: 844, sheet: true },
  { name: "360x800", width: 360, height: 800, sheet: true },
  { name: "200% zoom of 1440x900", width: 720, height: 450, sheet: true },
];

test.describe("responsive layout", () => {
  test.skip(({ isMobile }) => isMobile, "viewports are set explicitly; run once");
  for (const s of SIZES) {
    test(`${s.name}: no overflow, primary controls reachable`, async ({ page }) => {
      await page.setViewportSize({ width: s.width, height: s.height });
      await page.goto("/regional");
      await waitForMap(page);
      const overflow = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
      expect(overflow.doc).toBeLessThanOrEqual(overflow.vw);
      expect(overflow.body).toBeLessThanOrEqual(overflow.vw);
      await expect(page.getByTestId("search")).toBeInViewport();
      await expect(page.getByTestId("theme-button")).toBeInViewport();
      await expect(page.getByTestId("map")).toBeVisible();
      await expect(page.getByTestId(s.sheet ? "nav-bottom" : "nav-top")).toBeInViewport();
      await expect(page.getByTestId("scan-centre-map")).toBeInViewport();
      await expect(page.locator(".maplibregl-ctrl-attrib")).toBeInViewport();
      if (s.sheet) await expect(page.getByTestId("sheet-handle")).toBeInViewport();
      else {
        const panel = (await page.getByTestId("context-panel").boundingBox())!;
        // Phase 03.1 brief: a roughly 360–420 px contextual panel (clamp(360px, 28vw, 420px))
        expect(panel.width).toBeGreaterThanOrEqual(359);
        expect(panel.width).toBeLessThanOrEqual(421);
      }
      // map keeps most of the viewport
      const map = (await page.getByTestId("map").boundingBox())!;
      expect(map.width * map.height).toBeGreaterThan(0.55 * s.width * s.height);
    });
  }
  test("map attribution remains visible above a half-open tablet sheet", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/regional");
    await waitForMap(page);
    await page.getByTestId("sheet-handle").click();
    await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "half");
    await expect.poll(async () => {
      const credit = await page.locator(".maplibregl-ctrl-attrib").boundingBox();
      const sheet = await page.getByTestId("context-panel").boundingBox();
      return !!credit && !!sheet && credit.y + credit.height <= sheet.y;
    }).toBe(true);
  });
});

test.describe("accessibility (axe, WCAG 2.2 AA rules)", () => {
  for (const theme of ["Light", "Dark"] as const) {
    test(`${theme} theme has no serious or critical violations`, async ({ page }) => {
      await page.goto("/regional");
      await waitForMap(page);
      await setTheme(page, theme);
      const res = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .exclude(".maplibregl-canvas-container") // WebGL canvas; its content is exposed via the panel
        .analyze();
      const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
    });
  }
  test("reduced motion is honoured", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/regional");
    await waitForMap(page);
    const dur = await page.evaluate(() => getComputedStyle(document.querySelector(".segmented-thumb")!).transitionDuration);
    expect(dur).toBe("0.001s");
  });
});
