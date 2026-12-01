/**
 * Recorded-cell density (Phase 05): counts of actual OpenCelliD records per geographic grid cell.
 * Not signal strength, coverage quality, capacity or a tower count.
 *
 * Grid: aligned to the 0.01° lattice the source rounds positions to. Cell edges fall half-way between
 * lattice points, so every reported coordinate lies strictly inside exactly one cell. Lattice indices use
 * integer hundredths of a degree (no floating-point edge cases).
 *   size 1 → 0.01° cells (one reported coordinate each, ≈ 1.1 × 1.1 km here)
 *   size 2 → 0.02° cells (up to four reported coordinates each)
 */
import { bboxAreaKm2 } from "./scope";
import type { BBox, SignalRecord } from "./types";

export type GridSize = 1 | 2;
export type Coverage = "inside" | "partial" | "outside";
export interface DensityCell {
  id: string;
  ix: number;
  iy: number;
  bounds: BBox;
  centre: { lat: number; lon: number };
  records: number;
  coordinates: number;
  radios: Record<string, number>;
  operators: Record<string, number>;
  /** How the cell relates to the dataset's collection bbox. */
  coverage: Coverage;
  areaKm2: number;
  bin: number;
}
/** Record-count classes (lower bounds). Class 0 = no records. */
export const DENSITY_BINS = [1, 10, 50, 100] as const;
export const binOf = (n: number) => DENSITY_BINS.filter((b) => n >= b).length;
export const BIN_LABELS = ["0", "1–9", "10–49", "50–99", "100+"];

const k = (deg: number) => Math.round(deg * 100);
const edge = (i: number, size: GridSize) => (i * size - 0.5) / 100;
const cellIndex = (deg: number, size: GridSize) => Math.floor((k(deg) + 0.5) / size);

function coverageOf([w, s, e, n]: BBox, scope: BBox | null): Coverage {
  if (!scope) return "outside";
  const [W, S, E, N] = scope;
  if (e <= W || w >= E || n <= S || s >= N) return "outside";
  return w >= W && e <= E && s >= S && n <= N ? "inside" : "partial";
}

export function densityGrid(records: readonly SignalRecord[], opts: { size: GridSize; scopeBbox: BBox | null; operatorOf: (r: SignalRecord) => string }): DensityCell[] {
  const { size, scopeBbox } = opts;
  const cells = new Map<string, DensityCell>();
  const make = (ix: number, iy: number): DensityCell => {
    const bounds: BBox = [edge(ix, size), edge(iy, size), edge(ix + 1, size), edge(iy + 1, size)];
    return {
      id: `${size}:${ix}:${iy}`, ix, iy, bounds, centre: { lat: (bounds[1] + bounds[3]) / 2, lon: (bounds[0] + bounds[2]) / 2 },
      records: 0, coordinates: 0, radios: {}, operators: {}, coverage: coverageOf(bounds, scopeBbox), areaKm2: bboxAreaKm2(bounds), bin: 0,
    };
  };
  // Every cell touching the collection area appears, including empty ones (0 is a finding inside the area).
  if (scopeBbox) {
    for (let ix = cellIndex(scopeBbox[0], size) - 1; ix <= cellIndex(scopeBbox[2], size) + 1; ix++)
      for (let iy = cellIndex(scopeBbox[1], size) - 1; iy <= cellIndex(scopeBbox[3], size) + 1; iy++) {
        const c = make(ix, iy);
        if (c.coverage !== "outside") cells.set(`${ix}:${iy}`, c);
      }
  }
  const seen = new Map<string, Set<string>>();
  for (const r of records) {
    const ix = cellIndex(r.lon, size), iy = cellIndex(r.lat, size);
    const key = `${ix}:${iy}`;
    let c = cells.get(key);
    if (!c) { c = make(ix, iy); cells.set(key, c); }
    c.records++;
    const rk = r.radio ?? "unknown", ok = opts.operatorOf(r);
    c.radios[rk] = (c.radios[rk] ?? 0) + 1;
    c.operators[ok] = (c.operators[ok] ?? 0) + 1;
    let s = seen.get(key);
    if (!s) { s = new Set(); seen.set(key, s); }
    s.add(`${k(r.lat)},${k(r.lon)}`);
  }
  for (const [key, c] of cells) { c.coordinates = seen.get(key)?.size ?? 0; c.bin = binOf(c.records); }
  return [...cells.values()].sort((a, b) => b.iy - a.iy || a.ix - b.ix);
}

export function densitySummary(cells: readonly DensityCell[]) {
  const withRecords = cells.filter((c) => c.records > 0);
  return {
    cells: cells.length,
    cellsWithRecords: withRecords.length,
    emptyInScope: cells.filter((c) => c.records === 0 && c.coverage !== "outside").length,
    records: cells.reduce((a, c) => a + c.records, 0),
    max: withRecords.reduce<DensityCell | null>((m, c) => (!m || c.records > m.records ? c : m), null),
    outsideRecords: cells.filter((c) => c.coverage === "outside").reduce((a, c) => a + c.records, 0),
  };
}

export function densityToGeoJSON(cells: readonly DensityCell[], selected: string | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: cells.map((c) => ({
      type: "Feature",
      properties: { id: c.id, records: c.records, bin: c.bin, coverage: c.coverage, selected: c.id === selected, label: String(c.records) },
      geometry: { type: "Polygon", coordinates: [[[c.bounds[0], c.bounds[1]], [c.bounds[2], c.bounds[1]], [c.bounds[2], c.bounds[3]], [c.bounds[0], c.bounds[3]], [c.bounds[0], c.bounds[1]]]] },
    })),
  };
}
