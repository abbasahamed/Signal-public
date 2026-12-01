import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

export const RELEASE_VERSION = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version as string;

export type Rec = { id: string; lat: number; lon: number; recordType: string; networkOperator: string | null; radio: string | null; mcc: number | null; mnc: number | null };

export async function waitForMap(page: Page) {
  await page.waitForFunction(() => {
    const s = window.__signal;
    return !!s && s.map.isStyleLoaded() && !!s.map.getSource("cells") && s.records().length > 0;
  }, undefined, { timeout: 30_000 });
}

export async function idle(page: Page) {
  await page.evaluate(() => new Promise<void>((r) => { const m = window.__signal!.map; if (m.loaded() && !m.isMoving()) setTimeout(r, 50); m.once("idle", () => r()); }));
}

/** On sheet layouts, expand the panel fully so controls inside it are on screen. */
export async function openPanel(page: Page) {
  const handle = page.getByTestId("sheet-handle");
  if (!(await handle.isVisible())) return;
  for (let i = 0; i < 3 && (await page.getByTestId("context-panel").getAttribute("data-sheet")) !== "full"; i++) await handle.click();
  await expect(page.getByTestId("context-panel")).toHaveAttribute("data-sheet", "full");
  await page.waitForTimeout(300); // sheet transition
}

/** Centres the camera on a record (or a cell location) and returns its pixel position. */
export async function focusOn(page: Page, type: "mapped_infrastructure" | "estimated_cell", zoom: number) {
  return page.evaluate(async ([t, z]) => {
    const s = window.__signal!;
    const rec = s.records().find((r) => r.recordType === t)!;
    s.map.jumpTo({ center: [rec.lon, rec.lat], zoom: z as number });
    const layer = t === "mapped_infrastructure" ? "structures" : "cell-groups";
    // The first idle event can occur while the initial basemap is replacing its overlay layers.
    await new Promise<void>((resolve) => {
      const onIdle = () => {
        const hit = s.map.getLayer(layer) && s.map.queryRenderedFeatures(s.map.project([rec.lon, rec.lat]), { layers: [layer] }).length;
        if (hit) { s.map.off("idle", onIdle); resolve(); }
      };
      s.map.on("idle", onIdle);
    });
    const p = s.map.project([rec.lon, rec.lat]);
    const b = s.map.getCanvas().getBoundingClientRect();
    return { rec: { id: rec.id, lat: rec.lat, lon: rec.lon }, x: b.left + p.x, y: b.top + p.y };
  }, [type, zoom] as const);
}

export function haversineCount(records: { lat: number; lon: number }[], c: { lat: number; lon: number }, radius: number) {
  const R = 6371008.8, r = Math.PI / 180;
  return records.filter((p) => {
    const h = Math.sin(((p.lat - c.lat) * r) / 2) ** 2 + Math.cos(c.lat * r) * Math.cos(p.lat * r) * Math.sin(((p.lon - c.lon) * r) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h)) <= radius;
  }).length;
}

export async function setTheme(page: Page, label: "Auto" | "Light" | "Dark") {
  await page.getByTestId("theme-button").click();
  await page.getByTestId("theme-control").getByRole("radio", { name: label }).click();
  await page.keyboard.press("Escape");
}

/** Advanced filters live in a disclosure since Phase 03.1; open it before using its controls. */
export async function openFilters(page: Page) {
  const d = page.getByTestId("more-filters");
  if (!(await d.evaluate((e) => (e as HTMLDetailsElement).open))) await d.locator("summary").click();
  await expect(page.getByTestId("operator-filter")).toBeVisible();
}
