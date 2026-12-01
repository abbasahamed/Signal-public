import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { setTheme } from "./helpers";
import { mockProviderScript } from "./mock-provider";

/** All tests here use the MOCK provider (TEST DATA). The genuine live run is scripts/live-smoke-diagnose.mjs. */
async function gotoDiagnose(page: Page, mode = "complete") {
  await page.addInitScript((m) => { (window as unknown as { __SIGNAL_TEST_MODE: string }).__SIGNAL_TEST_MODE = m; }, mode);
  await page.addInitScript(mockProviderScript);
  await page.goto("/regional?w=diagnose");
  await expect(page.getByTestId("diagnose")).toBeVisible();
}
const status = (page: Page) => page.getByTestId("diag-status");
const setMode = (page: Page, m: string) => page.evaluate((x) => { (window as unknown as { __SIGNAL_TEST_MODE: string }).__SIGNAL_TEST_MODE = x; }, m);

test("navigation reaches Diagnose with the map hidden; default config keeps throughput off, nothing transferred", async ({ page, isMobile }) => {
  let speedRequests = 0;
  await page.route("**/speed.cloudflare.com/**", (r) => { speedRequests++; return r.abort(); });
  await page.goto("/regional");
  await page.getByTestId(isMobile ? "nav-bottom-diagnose" : "nav-top-diagnose").click();
  await expect(page.getByTestId("diagnose")).toBeVisible();
  await expect(page.getByTestId(isMobile ? "nav-bottom-diagnose" : "nav-top-diagnose")).toHaveAttribute("aria-current", "page");
  await expect(status(page)).toHaveAttribute("data-phase", "ready");
  // Safe default (same-origin): no authorised throughput endpoint, so the connection test is unavailable.
  await expect(page.getByTestId("diag-start")).toBeDisabled();
  await expect(page.getByTestId("diag-consent")).toContainText("turned off on this deployment");
  await expect(page.getByTestId("diag-consent")).not.toContainText("speed.cloudflare.com");
  await expect(page.getByTestId("diag-packetloss")).toHaveText("Not measured");
  await page.waitForTimeout(800);
  expect(speedRequests).toBe(0);
  await page.waitForFunction(() => window.location.search.includes("w=diagnose"));
  expect(await page.evaluate(() => window.location.search)).not.toMatch(/Mbps|download|latency/i);
});

test("a completed run shows real-shaped results, genuine step progress and Doctor findings (mock data)", async ({ page }) => {
  await gotoDiagnose(page, "bufferbloat");
  const seen = new Set<string>();
  await page.exposeFunction("__phase", (p: string) => seen.add(p));
  await page.evaluate(() => new MutationObserver(() => (window as unknown as { __phase: (p: string) => void }).__phase(document.querySelector('[data-testid="diag-status"]')!.getAttribute("data-phase")!))
    .observe(document.querySelector('[data-testid="diag-status"]')!, { attributes: true }));
  await page.getByTestId("diag-start").click();
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  expect([...seen]).toEqual(expect.arrayContaining(["preparing", "latency", "download", "upload", "completed"]));
  await expect(page.getByTestId("diag-down")).toContainText("95");
  await expect(page.getByTestId("diag-up")).toContainText("2.1");
  await expect(page.getByTestId("diag-metrics")).toContainText("313"); // 312.5 ms under download, rounded
  await expect(page.getByTestId("finding-download-loaded-latency")).toContainText("Significant");
  await expect(page.getByTestId("finding-download-loaded-latency")).toContainText("+291 ms");
  await expect(page.getByTestId("finding-upload-throughput")).toContainText("2.1 Mbps");
  await expect(page.getByTestId("doctor")).not.toContainText(/your ISP is|router is broken|tower is/i);
  await page.getByTestId("methodology").locator("summary").click();
  await expect(page.getByTestId("samples-table").locator("tbody tr")).toHaveCount(7);
  await expect(page.getByTestId("latency-plot")).toContainText("n=20");
});

test("progress states appear in order while measuring", async ({ page }) => {
  await gotoDiagnose(page, "slow");
  await page.getByTestId("diag-start").click();
  await expect(status(page)).toContainText("Measuring latency");
  await expect(page.getByRole("list", { name: "Measurement stages" }).locator('[aria-current="step"]')).toHaveText("Latency");
  await expect(status(page)).toContainText("Measuring download");
  await expect(status(page)).toContainText("step 2 of 3");
  await expect(status(page)).toHaveAttribute("data-phase", "completed", { timeout: 10_000 });
});

test("cancel stops the run; late provider events cannot revive it", async ({ page }) => {
  await gotoDiagnose(page, "slow");
  await page.getByTestId("diag-start").click();
  await expect(status(page)).toContainText("Measuring latency");
  await page.getByTestId("diag-cancel").click();
  await expect(status(page)).toHaveAttribute("data-phase", "cancelled");
  await expect(page.getByTestId("diag-partial")).toContainText("cancelled");
  expect(await page.evaluate(() => (window as unknown as { __mockCancels: number }).__mockCancels)).toBe(1);
  await page.waitForTimeout(3200); // past the mock's remaining schedule
  await expect(status(page)).toHaveAttribute("data-phase", "cancelled");
  await expect(page.getByTestId("diag-down")).toContainText("—");
});

test("provider failure shows a meaningful error and retry works", async ({ page }) => {
  await gotoDiagnose(page, "error");
  await page.getByTestId("diag-start").click();
  await expect(page.getByTestId("diag-error")).toContainText("HTTP 503");
  await expect(status(page)).toHaveAttribute("data-phase", "failed");
  await setMode(page, "complete");
  await page.getByTestId("diag-error").getByRole("button", { name: "Try again" }).click();
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
});

test("offline before and during a run is handled", async ({ page, context }) => {
  await gotoDiagnose(page, "slow");
  await context.setOffline(true);
  await page.getByTestId("diag-start").click();
  await expect(page.getByTestId("diag-error")).toContainText("offline");
  await context.setOffline(false);
  await page.getByTestId("diag-error").getByRole("button", { name: "Try again" }).click();
  await expect(status(page)).toContainText("Measuring");
  await context.setOffline(true);
  await expect(page.getByTestId("diag-error")).toContainText("Connection lost");
  await context.setOffline(false);
});

test("repeated tests run one at a time; double-click starts once", async ({ page }) => {
  await gotoDiagnose(page);
  await page.getByTestId("diag-start").dblclick();
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  expect(await page.evaluate(() => (window as unknown as { __mockStarts: number }).__mockStarts)).toBe(1);
  await page.getByTestId("diag-start").click(); // "Run again"
  await expect(status(page)).not.toHaveAttribute("data-phase", "completed");
  await expect(page.getByTestId("diag-start")).toHaveCount(0); // Start becomes a disabled "Measuring…" while running
  await expect(page.getByRole("button", { name: "Measuring…" })).toBeDisabled();
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  expect(await page.evaluate(() => (window as unknown as { __mockStarts: number }).__mockStarts)).toBe(2);
});

test("leaving Diagnose mid-run cancels it; Explore still works", async ({ page, isMobile }) => {
  await gotoDiagnose(page, "slow");
  await page.getByTestId("diag-start").click();
  await expect(status(page)).toContainText("Measuring");
  await page.getByTestId(isMobile ? "nav-bottom-explore" : "nav-top-explore").click();
  await expect(page.getByTestId("diagnose")).toBeHidden();
  await expect(page.getByTestId("metric-cells")).toContainText("1,021");
  await page.getByTestId(isMobile ? "nav-bottom-diagnose" : "nav-top-diagnose").click();
  await expect(status(page)).toHaveAttribute("data-phase", "cancelled");
});

test("theme switch keeps results; keyboard can run the test", async ({ page }) => {
  await gotoDiagnose(page);
  await page.getByTestId("diag-start").focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  await expect(status(page)).toBeFocused();
  const before = (await page.getByTestId("diag-down").textContent()) ?? "";
  await setTheme(page, (await page.locator("html").getAttribute("data-theme")) === "dark" ? "Light" : "Dark");
  await expect(page.getByTestId("diag-down")).toHaveText(before);
});

test.describe("layout and accessibility", () => {
  test.skip(({ isMobile }) => isMobile, "explicit viewports; run once");
  for (const [w, h] of [[1440, 900], [1024, 768], [390, 844], [360, 800]]) {
    test(`${w}x${h}: no overflow; start reachable; primary figures visible after a run`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await gotoDiagnose(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.getByTestId("diag-start")).toBeInViewport();
      await page.getByTestId("diag-start").click();
      await expect(status(page)).toHaveAttribute("data-phase", "completed");
      await page.getByTestId("diag-down").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("diag-down")).toBeInViewport();
      await expect(page.getByTestId("diag-up")).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
  for (const theme of ["Light", "Dark"] as const) {
    test(`Diagnose ${theme}: no serious or critical axe violations (ready and completed)`, async ({ page }) => {
      await gotoDiagnose(page, "bufferbloat");
      await setTheme(page, theme);
      const scan = async () => (await new AxeBuilder({ page }).include('[data-testid="diagnose"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze())
        .violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
      expect(await scan()).toEqual([]);
      await page.getByTestId("diag-start").click();
      await expect(status(page)).toHaveAttribute("data-phase", "completed");
      expect(await scan()).toEqual([]);
    });
  }
});
