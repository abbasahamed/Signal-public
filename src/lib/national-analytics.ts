import { groupByCoordinate } from "./aggregate";
import { compareOperators } from "./compare";
import { densityGrid, type GridSize } from "./density";
import { distanceMeters, inBBox, isValidLatLon, radiusBBox } from "./geo";
import { compareLocations, type AreaSpec } from "./location-compare";
import { nationalOperatorKey } from "./national-operator";
import { analyseRoute, interpolate, pointToPath, validateRoute, ROUNDING_UNCERTAINTY_M, type LatLon } from "./route";
import { scanRegionsStatus } from "./scope";
import type { RegionalDataLoader, SpatialResult } from "./spatial-loader";
import type { BBox } from "./types";

const cellsOf = (result: SpatialResult) => result.records.map((row) => row.record);
export const NATIONAL_OSM = "osm-india";
export const NATIONAL_CELLS = "opencellid-india";
export const REGIONAL_CELLS = "opencellid-kattankulathur";

function scanDataset(loader: RegionalDataLoader, id: string, centre: LatLon, radiusM: number) {
  if (!isValidLatLon(centre.lat, centre.lon) || !Number.isFinite(radiusM) || radiusM <= 0 || radiusM > 100_000) throw new Error("Invalid scan circle");
  const dataset = loader.datasets().find((item) => item.id === id);
  if (!dataset) throw new Error("Unknown dataset");
  return loader.query(id, [radiusBBox(centre, radiusM)], (point) => distanceMeters(centre, point) <= radiusM,
    scanRegionsStatus(centre, radiusM, dataset.coverage));
}

export function nationalScan(loader: RegionalDataLoader, centre: LatLon, radiusM: number, cellDataset = NATIONAL_CELLS) {
  return { cells: scanDataset(loader, cellDataset, centre, radiusM), structures: scanDataset(loader, NATIONAL_OSM, centre, radiusM) };
}

export function nationalNetworkCompare(loader: RegionalDataLoader, centre: LatLon, radiusM: number, a: string, b: string, cellDataset = NATIONAL_CELLS) {
  const cells = scanDataset(loader, cellDataset, centre, radiusM);
  return { cells, analysis: cells.count === null ? null : compareOperators(cellsOf(cells), a, b,
    { scan: { centre, radiusM }, scopeRegions: cells.dataset.coverage, operatorOf: nationalOperatorKey }) };
}

export function nationalLocationCompare(loader: RegionalDataLoader, a: AreaSpec, b: AreaSpec, cellDataset = NATIONAL_CELLS) {
  const A = nationalScan(loader, a, a.radiusM, cellDataset);
  const B = nationalScan(loader, b, b.radiusM, cellDataset);
  const merge = (left: SpatialResult, right: SpatialResult) => [...new Map([...left.records, ...right.records].map(({ record }) => [record.id, record])).values()];
  // The rounding edge metric reads beyond each analysis circle. Keep its input completeness separate.
  const aEdge = scanDataset(loader, cellDataset, a, a.radiusM + ROUNDING_UNCERTAINTY_M);
  const bEdge = scanDataset(loader, cellDataset, b, b.radiusM + ROUNDING_UNCERTAINTY_M);
  if ([aEdge, A.structures, bEdge, B.structures].some((source) => source.count === null)) return { A, B, analysis: null };
  const analysis = compareLocations(a, b, merge(aEdge, bEdge), merge(A.structures, B.structures), null, nationalOperatorKey, A.cells.dataset.coverage);
  // Another input area can contribute a farther candidate. Report nearest only within each verified window.
  for (const area of [analysis.a, analysis.b]) {
    if (area.nearestM !== null && area.nearestM > area.spec.radiusM + ROUNDING_UNCERTAINTY_M) area.nearestM = null;
  }
  return { A, B, analysis };
}

/** Conservative great-circle corridor prefilter, tightened per 2 km sub-leg. */
function corridorBounds(waypoints: readonly LatLon[], halfWidthM: number): BBox[] {
  const boxes: BBox[] = [];
  for (let i = 1; i < waypoints.length; i++) {
    const a = waypoints[i - 1], b = waypoints[i], length = distanceMeters(a, b);
    const steps = Math.max(1, Math.ceil(length / 2_000));
    for (let j = 0; j < steps; j++) boxes.push(radiusBBox(interpolate(a, b, (j + 0.5) / steps), halfWidthM + length / (2 * steps)));
  }
  return boxes;
}

export function nationalRoute(loader: RegionalDataLoader, waypoints: readonly LatLon[], halfWidthM: number, cellDataset = NATIONAL_CELLS) {
  if (!validateRoute(waypoints).ok || !Number.isFinite(halfWidthM) || halfWidthM <= 0 || halfWidthM > 5_000) throw new Error("Invalid route corridor");
  const boxes = corridorBounds(waypoints, halfWidthM);
  const within = (point: LatLon) => pointToPath(point, waypoints).distanceM <= halfWidthM + 1e-6;
  const cells = loader.query(cellDataset, boxes, within);
  const structures = loader.query(NATIONAL_OSM, boxes, within);
  if (cells.count === null || structures.count === null) return { cells, structures, analysis: null };
  const analysis = analyseRoute({ waypoints, halfWidthM, groups: groupByCoordinate(cellsOf(cells)), structures: cellsOf(structures),
    scopeBbox: null, scopeRegions: cells.dataset.coverage, operatorOf: nationalOperatorKey });
  for (const segment of analysis.segments) {
    if (segment.nearestM !== null && segment.nearestM > halfWidthM) segment.nearestM = null;
  }
  return { cells, structures, analysis };
}

/** Only enumerate a bounded window. Zero-valued cells require verified complete data in that window. */
export function nationalDensity(loader: RegionalDataLoader, bounds: BBox, size: GridSize, cellDataset = NATIONAL_CELLS) {
  const [w, s, e, n] = bounds;
  if (![w, s, e, n].every(Number.isFinite) || w >= e || s >= n ||
      (Math.ceil((e - w) * 100 / size) + 3) * (Math.ceil((n - s) * 100 / size) + 3) > 10_000) throw new Error("Density window exceeds the grid limit");
  const cells = loader.query(cellDataset, [bounds], (point) => inBBox(point.lat, point.lon, bounds));
  return { cells, grid: cells.count === null ? null : densityGrid(cellsOf(cells), { size, scopeBbox: null, scopeRegions: [bounds], operatorOf: nationalOperatorKey }) };
}
