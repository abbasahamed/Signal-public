import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { openPanel, setTheme, waitForMap } from "./helpers";
import { mockProviderScript } from "./mock-provider";

/** Connectivity Passport and history (Phase 06). Geography uses the REAL dataset; measurements use the MOCK provider (TEST DATA). */
const ROUTE = "12.795,80.02;12.82,80.04;12.845,80.065";
const LOC = "&la=12.82,80.04,2000&na=Potheri&lb=12.84,80.06,2000";

async function addRoute(page: Page) {
  await page.goto(`/regional?w=insights&route=${ROUTE}`);
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("route-actions-add").click();
}
const openPassport = async (page: Page) => { await page.getByTestId("passport-open").click(); await expect(page.getByTestId("passport")).toBeVisible(); };
const tab = (page: Page, name: RegExp) => page.getByTestId("pp-tab").getByRole("radio", { name }).click();
async function downloadText(page: Page, click: () => Promise<void>) {
  const [d] = await Promise.all([page.waitForEvent("download"), click()]);
  return { name: d.suggestedFilename(), text: readFileSync((await d.path())!, "utf8") };
}

test("Passport from real geographic analyses: preview, rename, select sections", async ({ page }) => {
  await page.goto(`/regional?w=compare&cm=loc${LOC}`);
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("loc-actions-add").click();
  await page.keyboard.press("Escape");
  await page.getByTestId(`nav-${page.viewportSize()!.width < 900 ? "bottom" : "top"}-insights`).click();
  await page.goto(`/regional?w=insights&route=${ROUTE}`); // new page: draft is per tab, so add again in this tab
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("route-actions-add").click();
  await openPassport(page);
  const doc = page.getByTestId("passport-doc");
  await expect(doc.getByTestId("pp-route")).toContainText("960"); // records in the 1 km corridor (verified in Phase 05)
  await expect(doc.getByTestId("pp-route")).toContainText("7.41 km");
  await expect(doc).toContainText("not road navigation");
  await expect(doc.getByTestId("pp-limitations")).toBeVisible();
  await expect(doc.getByTestId("pp-methodology")).toContainText("OpenCelliD");
  await expect(doc).not.toContainText("TEST DATA");
  await page.getByTestId("pp-title-input").fill("Kattankulathur corridor review");
  await expect(doc.getByTestId("pp-title")).toHaveText("Kattankulathur corridor review");
  await page.getByLabel("Section title for Route analysis").fill("Commute corridor");
  await expect(doc).toContainText("Commute corridor");
  await page.getByTestId("pp-sec-limitations").uncheck();
  await expect(doc.getByTestId("pp-limitations")).toHaveCount(0);
  await page.getByLabel("Include Commute corridor").uncheck();
  await expect(doc.getByTestId("pp-route")).toHaveCount(0);
  await expect(doc.getByTestId("pp-summary")).toContainText("no evidence yet");
  await page.getByTestId("pp-declared-input").fill("Walked the route on Tuesday");
  await expect(doc.getByTestId("pp-declared")).toContainText("not independently verified");
});

test("measurement fixtures: save test, add test and readiness, TEST DATA labelled", async ({ page }) => {
  await page.addInitScript(mockProviderScript);
  await page.goto("/regional?w=diagnose");
  await page.getByTestId("diag-start").click();
  await expect(page.getByTestId("diag-status")).toHaveAttribute("data-phase", "completed");
  await page.getByTestId("diag-actions-save").click();
  await expect(page.getByRole("status").filter({ hasText: "Saved to history" })).toBeVisible();
  await page.getByTestId("diag-actions-add").click();
  await page.getByTestId("readiness-actions-add").click();
  await openPassport(page);
  const doc = page.getByTestId("passport-doc");
  await expect(doc.getByTestId("pp-measurements")).toContainText("95.4");
  await expect(doc.getByTestId("pp-measurements")).toContainText("mock.test.invalid");
  await expect(doc.getByTestId("pp-measurements")).toContainText("not linked to any place");
  await expect(doc.locator(".pp-testdata").first()).toContainText("TEST DATA");
  await expect(doc.getByTestId("pp-measurements")).toContainText("Suitable based on measurements");
  const csv = await downloadText(page, () => page.getByTestId("pp-csv-measurements").click());
  expect(csv.text.split("\r\n")[0]).toContain("download_mbps");
  expect(csv.text).toContain("mock.test.invalid");
});

test("history: save, persist across reload, reopen, delete and clear with confirmation", async ({ page }) => {
  await addRoute(page);
  await page.getByTestId("route-actions-save").click();
  await page.reload();
  await waitForMap(page);
  await openPassport(page);
  await tab(page, /History/);
  const row = page.getByTestId("history-analysis");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("960 records");
  await row.getByRole("button", { name: /^Open/ }).click();
  await expect(page.getByTestId("passport-doc").getByTestId("pp-route")).toContainText("7.41 km");
  await page.getByTestId("pp-back").click();
  // save a passport too, then delete one entry and clear the rest
  await tab(page, /Report/);
  await page.getByTestId("pp-save").click();
  await tab(page, /History/);
  await expect(page.getByTestId("history").locator(".history-row")).toHaveCount(2);
  await page.getByTestId("history-passport").getByTestId("history-delete").click();
  await expect(page.getByTestId("history").locator(".history-row")).toHaveCount(1);
  await page.getByTestId("history-clear").click();
  await page.getByTestId("history-confirm").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("history").locator(".history-row")).toHaveCount(1);
  await page.getByTestId("history-clear").click();
  await page.getByTestId("history-confirm-yes").click();
  await expect(page.getByTestId("history-empty")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("signal.history"))).toBeNull();
});

test("exports: JSON and CSV; location exclusion removes selected coordinates and labels", async ({ page }) => {
  await page.goto(`/regional?w=compare&cm=loc${LOC}`);
  await waitForMap(page);
  await openPanel(page);
  await page.getByTestId("loc-actions-add").click();
  await openPassport(page);
  await expect(page.getByTestId("pp-location-warning")).toBeVisible();
  const full = await downloadText(page, () => page.getByTestId("pp-json").click());
  expect(full.name).toMatch(/^signal-passport-\d{8}-\d{4}\.json$/);
  const parsed = JSON.parse(full.text);
  expect(parsed).toMatchObject({ schema: "signal.passport", version: 1 });
  expect(full.text).toContain("Potheri");
  expect(full.text).not.toMatch(/cellIds|"ip"|cf-meta/);
  await page.getByTestId("pp-exclude-location").check();
  await expect(page.getByTestId("pp-location-warning")).toHaveCount(0);
  await expect(page.getByTestId("passport-doc")).toContainText("Excluded from this report");
  const safe = await downloadText(page, () => page.getByTestId("pp-json").click());
  expect(safe.text).not.toContain("Potheri");
  expect(safe.text).not.toMatch(/"lat": 12\.8[24]/);
  expect(JSON.parse(safe.text).options.excludeLocation).toBe(true);
  const csv = await downloadText(page, () => page.getByTestId("pp-csv-location").click());
  expect(csv.text).not.toContain("80.04");
  expect(csv.text.split("\r\n")).toHaveLength(4); // header, A, B, trailing newline
});

test("print layout shows only the light document", async ({ page }) => {
  await addRoute(page);
  await setTheme(page, "Dark");
  await openPassport(page);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("passport-doc")).toBeVisible();
  await expect(page.locator(".pp-bar")).toBeHidden();
  await expect(page.getByTestId("pp-controls")).toBeHidden();
  await expect(page.locator(".topbar")).toBeHidden();
  const bg = await page.getByTestId("passport-doc").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe("rgb(255, 255, 255)");
  const overflow = await page.getByTestId("passport-doc").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("invalid stored history is kept, saving pauses, reset keeps a backup", async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("signal.history", "{broken"); sessionStorage.setItem("seeded", "1"); } });
  await addRoute(page);
  await page.getByTestId("route-actions-save").click();
  await expect(page.getByRole("status").filter({ hasText: "needs attention" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("signal.history"))).toBe("{broken");
  await openPassport(page);
  await tab(page, /History/);
  await expect(page.getByTestId("history-problem")).toContainText("couldn’t be read");
  await page.getByTestId("history-reset").click();
  await page.getByTestId("history-confirm-yes").click();
  await expect(page.getByTestId("history-empty")).toBeVisible();
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.some((k) => k.startsWith("signal.history.backup-"))).toBe(true);
});

test("keyboard: open with Enter, Escape closes and returns focus; axe clean in light and dark", async ({ page, isMobile }) => {
  test.skip(isMobile, "Run once");
  await addRoute(page);
  for (const theme of ["Light", "Dark"] as const) {
    await setTheme(page, theme);
    await page.getByTestId("passport-open").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("passport")).toBeVisible();
    await page.getByTestId("passport").evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished))); // audit the settled state, not mid-fade
    const r = await new AxeBuilder({ page }).include('[data-testid="passport"]').analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("passport")).toHaveCount(0);
    await expect(page.getByTestId("passport-open")).toBeFocused();
  }
});

test("mobile: controls and preview are usable without horizontal scrolling", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile only");
  await addRoute(page);
  await page.keyboard.press("Escape");
  await openPassport(page);
  await expect(page.getByTestId("pp-title-input")).toBeVisible();
  await page.getByTestId("passport-doc").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("passport-doc").getByTestId("pp-route")).toBeVisible();
  const over = await page.evaluate(() => { const b = document.querySelector(".pp-body")!; return b.scrollWidth - b.clientWidth; });
  expect(over).toBeLessThanOrEqual(1);
  const box = await page.getByTestId("pp-print").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(36);
});

test("privacy: a scan around the device location never stores that position", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 12.8234, longitude: 80.0456 });
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate").click();
  await page.getByTestId("loc-scan").click();
  await openPanel(page);
  await page.getByTestId("scan-actions-add").click();
  await page.getByTestId("scan-actions-save").click();
  await openPassport(page);
  await expect(page.getByTestId("passport-doc")).toContainText("Excluded from this report");
  const j = await downloadText(page, () => page.getByTestId("pp-json").click());
  expect(j.text).not.toMatch(/12\.823|80\.045/);
  const stored = await page.evaluate(() => localStorage.getItem("signal.history"));
  expect(stored).not.toMatch(/12\.823|80\.045/);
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
  test("history and Passport work without the map", async ({ page }) => {
    await page.goto(`/regional?w=insights&route=${ROUTE}`);
    await expect(page.getByTestId("map-fallback")).toBeVisible();
    await openPanel(page);
    await page.getByTestId("route-actions-add").click();
    await page.getByTestId("route-actions-save").click();
    await openPassport(page);
    await expect(page.getByTestId("passport-doc").getByTestId("pp-route")).toContainText("7.41 km");
    await tab(page, /History/);
    await expect(page.getByTestId("history-analysis")).toHaveCount(1);
  });
});

test("reduced motion: the report workspace opens without animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/regional");
  await waitForMap(page);
  await openPassport(page);
  expect(await page.getByTestId("passport").evaluate((el) => el.getAnimations().length)).toBe(0);
});

test("the Passport traps keyboard focus and excludes free text from the print and JSON views", async ({ page }) => {
  await page.goto("/regional");
  await openPassport(page);
  const title = page.getByTestId("pp-title-input");
  await title.fill("Private place label");
  await page.getByTestId("pp-declared-input").fill("Private place label");
  await expect(page.getByTestId("passport-doc")).toContainText("Private place label");
  await page.getByTestId("passport-open").evaluate((button) => (button as HTMLButtonElement).focus());
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]')?.getAttribute("data-testid"))).toBe("passport");
  await page.getByTestId("pp-exclude-location").check();
  const safe = await downloadText(page, () => page.getByTestId("pp-json").click());
  expect(safe.text).not.toContain("Private place label");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("passport-doc")).not.toContainText("Private place label");
  await page.emulateMedia({ media: "screen" });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("passport-open")).toBeFocused();
});
