import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { setTheme } from "./helpers";
import { mockProbeScript, mockProviderScript } from "./mock-provider";

/** All tests here use MOCK providers and a fake clock (TEST DATA). The real smoke run is scripts/live-smoke-stability.mjs. */
async function gotoStability(page: Page, fixture = "steady") {
  await page.clock.install();
  await page.addInitScript((f) => { (window as unknown as { __SIGNAL_TEST_STAB: string }).__SIGNAL_TEST_STAB = f; }, fixture);
  await page.addInitScript(mockProviderScript);
  await page.addInitScript(mockProbeScript);
  await page.goto("/regional?w=diagnose");
  await expect(page.getByTestId("diagnose")).toBeVisible();
  await page.getByTestId("diag-mode").getByRole("radio", { name: "Stability monitor" }).click();
  await expect(page.getByTestId("diagnose")).toHaveAttribute("data-mode", "stability");
}
const status = (page: Page) => page.getByTestId("stab-status");
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __probeCalls: number }).__probeCalls);

test("mode selector reaches the monitor; nothing is sent before Start; consent is concise", async ({ page }) => {
  await gotoStability(page);
  await expect(status(page)).toHaveAttribute("data-phase", "ready");
  await expect(page.getByTestId("stab-consent")).toContainText("one empty request per second");
  await expect(page.getByTestId("stab-consent")).toContainText("mock.test.invalid");
  await expect(page.getByTestId("stab-consent")).toContainText("No location");
  await expect(page.getByTestId("stab-timeline")).toContainText("One point per second");
  await page.clock.runFor(3000);
  expect(await calls(page)).toBe(0);
  await expect(page.getByTestId("readiness")).toHaveCount(0);
});

test("a 30 s session renders live samples, completes, and shows metrics, findings and readiness", async ({ page }) => {
  await gotoStability(page);
  await page.getByTestId("stab-start").click();
  await expect(status(page)).toHaveAttribute("data-phase", "running");
  await expect(page.getByTestId("diag-mode-note")).toBeVisible(); // can't switch mid-run
  await page.clock.runFor(5_100);
  await expect(page.getByTestId("stab-timeline")).toHaveAttribute("data-samples", /^[4-6]$/);
  await expect(status(page)).toContainText(/of 30 s/);
  await page.clock.runFor(30_000);
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  await expect(page.getByTestId("stab-timeline")).toHaveAttribute("data-samples", "30");
  await expect(page.getByTestId("stab-ok")).toHaveText("30");
  await expect(page.getByTestId("stab-failed")).toHaveText("0");
  await expect(page.getByTestId("stab-median")).toContainText(/2\d/);
  await expect(page.getByTestId("stab-median-line")).toBeVisible();
  await expect(page.getByTestId("finding-stability-clear")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __probeMax: number }).__probeMax)).toBe(1);
  // Readiness: stability alone can't establish throughput needs → insufficient, labelled honestly
  await expect(page.getByTestId("readiness")).toBeVisible();
  await expect(page.getByTestId("readiness-sources")).toContainText("Connection test: not run");
  await expect(page.getByTestId("activity-4k-streaming")).toHaveAttribute("data-status", "insufficient");
  await expect(page.getByTestId("readiness")).not.toContainText(/guarantee[sd]? (that|your)|score|rank/i);
});

test("spikes, failures, timeouts and gaps are marked, never interpolated (TEST DATA)", async ({ page }) => {
  await gotoStability(page, "spiky");
  await page.getByTestId("stab-start").click();
  await page.clock.runFor(35_000);
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  await expect(page.getByTestId("stab-spike")).toHaveCount(4);
  await expect(page.getByTestId("stab-fail")).toHaveCount(4); // 2 network, 1 timeout, 1 HTTP 503
  await expect(page.getByTestId("stab-gap")).toHaveCount(2); // slots 19 and 20 fall inside the hung request's 2 s timeout
  await expect(page.getByTestId("stab-failed")).toContainText("4");
  await expect(page.getByTestId("finding-stability-spikes")).toContainText("Significant");
  await expect(page.getByTestId("finding-stability-failures")).toContainText("not packet loss");
  await page.getByTestId("stab-methodology").locator("summary").click();
  const table = page.getByTestId("stab-table");
  await expect(table).toContainText("Timed out");
  await expect(table).toContainText("HTTP 503");
  await expect(table).toContainText("Skipped");
  await expect(table.locator("tbody tr")).toHaveCount(30);
});

test("cancel stops sampling, aborts the request and keeps labelled partial results; repeat works", async ({ page }) => {
  await gotoStability(page);
  await page.getByTestId("stab-start").click();
  await page.clock.runFor(8_000);
  await page.getByTestId("stab-cancel").click();
  await expect(status(page)).toHaveAttribute("data-phase", "cancelled");
  await expect(page.getByTestId("stab-partial")).toContainText("cancelled");
  await expect(page.getByTestId("finding-stability-incomplete")).toBeVisible();
  const n = await calls(page);
  await page.clock.runFor(10_000);
  expect(await calls(page)).toBe(n); // nothing further sent
  await page.getByTestId("stab-start").click();
  await expect(status(page)).toHaveAttribute("data-phase", "running");
  await page.clock.runFor(35_000);
  await expect(status(page)).toHaveAttribute("data-phase", "completed");
  await expect(page.getByTestId("stab-timeline")).toHaveAttribute("data-samples", "30");
});

test("60 s duration; only one measurement at a time across both modes", async ({ page }) => {
  await gotoStability(page);
  await page.getByTestId("stab-duration").getByRole("radio", { name: "60 seconds" }).click();
  await expect(page.getByTestId("stab-consent")).toContainText("60 s");
  await page.getByTestId("stab-start").click();
  await expect(page.getByTestId("diag-mode").getByRole("radio", { name: "Connection test" })).toBeDisabled();
  await page.clock.runFor(65_000);
  await expect(page.getByTestId("stab-timeline")).toHaveAttribute("data-samples", "60");
  // throughput run blocks stability
  await page.getByTestId("diag-mode").getByRole("radio", { name: "Connection test" }).click();
  await page.evaluate(() => { (window as unknown as { __SIGNAL_TEST_MODE: string }).__SIGNAL_TEST_MODE = "slow"; });
  await page.getByTestId("diag-start").click();
  await expect(page.getByTestId("diag-mode").getByRole("radio", { name: "Stability monitor" })).toBeDisabled();
  await page.clock.runFor(5_000);
  await expect(page.getByTestId("diag-status")).toHaveAttribute("data-phase", "completed");
  // Readiness now shows both sessions with their own times, labelled separate
  await expect(page.getByTestId("readiness-sources")).toContainText("Separate sessions");
  await expect(page.getByTestId("activity-4k-streaming")).toHaveAttribute("data-status", "suitable");
  const act = page.getByTestId("activity-video-conferencing");
  await act.locator("summary").click();
  await expect(act).toContainText("Published");
  await expect(act).toContainText("Signal heuristic");
  await expect(act.getByRole("link", { name: /Zoom/ })).toHaveAttribute("href", /zoom/);
  await expect(act).toContainText("stability monitor");
  await expect(act).toContainText("connection test");
});

test("offline mid-session stops with genuine samples kept", async ({ page, context }) => {
  await gotoStability(page);
  await page.getByTestId("stab-start").click();
  await page.clock.runFor(6_000);
  await context.setOffline(true);
  await expect(status(page)).toHaveAttribute("data-phase", "failed");
  await expect(page.getByTestId("stab-error")).toContainText("Connection lost");
  await expect(page.getByTestId("stab-partial")).toBeVisible();
  await context.setOffline(false);
});

test("a hung request times out at 2 s and is recorded as a failure", async ({ page }) => {
  await gotoStability(page, "spiky");
  await page.getByTestId("stab-start").click();
  await page.clock.runFor(21_500);
  expect(await page.evaluate(() => (window as unknown as { __probeAborts: number }).__probeAborts)).toBeGreaterThanOrEqual(1);
  await page.getByTestId("stab-cancel").click();
  await page.getByTestId("stab-methodology").locator("summary").click();
  await expect(page.getByTestId("stab-table")).toContainText("Timed out");
});

test("leaving Diagnose cancels the session", async ({ page, isMobile }) => {
  await gotoStability(page);
  await page.getByTestId("stab-start").click();
  await page.clock.runFor(3_000);
  await page.getByTestId(isMobile ? "nav-bottom-explore" : "nav-top-explore").click();
  await page.getByTestId(isMobile ? "nav-bottom-diagnose" : "nav-top-diagnose").click();
  await expect(status(page)).toHaveAttribute("data-phase", "cancelled");
});

test("keyboard: mode, duration and start are reachable; status receives focus", async ({ page }) => {
  await gotoStability(page);
  await page.getByTestId("diag-mode").getByRole("radio", { name: "Stability monitor" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("diagnose")).toHaveAttribute("data-mode", "test");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("diagnose")).toHaveAttribute("data-mode", "stability");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("stab-duration").getByRole("radio", { name: "60 seconds" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("stab-start")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(status(page)).toBeFocused();
  await expect(status(page)).toHaveAttribute("data-phase", "running");
});

for (const theme of ["Light", "Dark"] as const) {
  test(`completed spiky session has no axe violations, no overflow (${theme})`, async ({ page }) => {
    await gotoStability(page, "spiky");
    await setTheme(page, theme);
    await page.getByTestId("stab-start").click();
    await page.clock.runFor(35_000);
    await expect(status(page)).toHaveAttribute("data-phase", "completed");
    await page.getByTestId("activity-cloud-gaming").locator("summary").click();
    const res = await new AxeBuilder({ page }).include('[data-testid="diagnose"]').analyze();
    expect(res.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="diagnose"]')!;
      return el.scrollWidth - el.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
