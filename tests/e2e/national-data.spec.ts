import { expect, test } from "@playwright/test";
import { waitForMap } from "./helpers";

test("only an explicit coarse region download can fetch national data", async ({ page, context }) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/data/india/")) return;
    requested.push(url.pathname + url.search);
    expect(request.headers().range).toBeUndefined();
    expect(request.method()).toBe("GET");
  });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 12.82317, longitude: 80.04423, accuracy: 35 });
  await page.goto("/regional");
  await waitForMap(page);
  await page.getByTestId("locate-me").click();
  await expect(page.getByTestId("me-marker")).toBeVisible();
  expect(requested).toHaveLength(0);

  await page.getByTestId("about-button").click();
  const section = page.getByTestId("national-data");
  await section.getByText("India dataset downloads").click();
  await section.getByRole("button", { name: "Open dataset index" }).click();
  const selector = section.getByLabel("Coarse region");
  await selector.selectOption("g2_12_80");
  await expect(section).toContainText("Partition not loaded");
  expect(requested).toEqual(["/data/india/manifest.json"]);
  await section.getByRole("button", { name: "Download selected region" }).click();
  await expect(section).toContainText("Records available");
  await expect(section).toContainText("Dataset unavailable");
  expect(requested).toHaveLength(2);
  expect(requested[1]).toMatch(/^\/data\/india\/osm\/[a-f0-9]+\/shards-grid2\/g2_12_80\.json\.gz$/);

  await section.getByRole("button", { name: "Download selected region" }).click();
  await expect(section).toContainText("Records available");
  expect(requested).toHaveLength(2);
  await section.getByRole("button", { name: "Add data availability to Passport" }).click();
  await page.getByTestId("about-dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByTestId("passport-open").click();
  await expect(page.getByTestId("pp-item-spatial-availability")).toBeVisible();
  expect(requested).toHaveLength(2);
  expect(page.url()).not.toMatch(/80\.04423|12\.82317/);
});
