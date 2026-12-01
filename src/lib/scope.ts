import { distanceMeters, radiusBBox } from "./geo";
import type { BBox } from "./types";

export type ScopeStatus = "inside" | "partial" | "outside";

/**
 * Relationship between a scan circle and a dataset's coverage bbox.
 * - outside: the circle does not touch the bbox (the data was never collected there)
 * - partial: the circle crosses the bbox edge
 * - inside: the circle lies entirely within the bbox
 */
export function scanScopeStatus(centre: { lat: number; lon: number }, radiusM: number, [w, s, e, n]: BBox): ScopeStatus {
  const clampLat = Math.min(Math.max(centre.lat, s), n);
  const clampLon = Math.min(Math.max(centre.lon, w), e);
  const toNearest = distanceMeters(centre, { lat: clampLat, lon: clampLon });
  if (toNearest > radiusM) return "outside";
  const insideBox = clampLat === centre.lat && clampLon === centre.lon;
  if (!insideBox) return "partial";
  const edges = [
    distanceMeters(centre, { lat: s, lon: centre.lon }), distanceMeters(centre, { lat: n, lon: centre.lon }),
    distanceMeters(centre, { lat: centre.lat, lon: w }), distanceMeters(centre, { lat: centre.lat, lon: e }),
  ];
  return Math.min(...edges) >= radiusM ? "inside" : "partial";
}

export function bboxPolygon([w, s, e, n]: BBox): GeoJSON.Feature<GeoJSON.Polygon> {
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } };
}

/** Approximate area in km² of a small bbox (equirectangular; fine at < 1° spans). */
export function bboxAreaKm2([w, s, e, n]: BBox): number {
  const midLat = ((s + n) / 2) * (Math.PI / 180);
  return ((e - w) * 111.32 * Math.cos(midLat)) * ((n - s) * 110.57);
}

/** Geodesic distance from a point to the nearest point of a bbox (0 when inside). */
export function distanceToBBox(p: { lat: number; lon: number }, [w, s, e, n]: BBox): number {
  return distanceMeters(p, { lat: Math.min(Math.max(p.lat, s), n), lon: Math.min(Math.max(p.lon, w), e) });
}

/** Inclusive intersection for selecting point-bearing partitions on shared edges. */
export function intersectsBounds(a: BBox, b: BBox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function pointInScope(p: {lat: number; lon: number}, regions: readonly BBox[]): boolean {
  return regions.some(([w, s, e, n]) => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n);
}

/** Subtract the rectangle union without double-counting overlaps or dropping seams. */
function uncovered(query: BBox, regions: readonly BBox[]): BBox[] {
  let remaining = [query];
  for (const region of regions) {
    remaining = remaining.flatMap((box): BBox[] => {
      const [w, s, e, n] = box;
      const W = Math.max(w, region[0]), S = Math.max(s, region[1]);
      const E = Math.min(e, region[2]), N = Math.min(n, region[3]);
      if (W >= E || S >= N) return [box];
      return ([[w, s, W, n], [E, s, e, n], [W, s, E, S], [W, N, E, n]] as BBox[])
        .filter(([x, y, right, top]) => x < right && y < top);
    });
    if (!remaining.length) break;
  }
  return remaining;
}

export function boundsScopeStatus(query: BBox, regions: readonly BBox[]): ScopeStatus {
  if (!regions.some((box) => query[0] < box[2] && query[2] > box[0] && query[1] < box[3] && query[3] > box[1])) return "outside";
  return uncovered(query, regions).length ? "partial" : "inside";
}

export const CELLULAR_MIN_ZOOM = 10;

export function isCellularStudyInView(
  national: boolean,
  camera: { lat: number; lon: number; zoom: number } | null,
  scopeBbox: BBox | null,
  scan: { centre: { lat: number; lon: number }; radiusM: number } | null,
): boolean {
  if (!national) return true;
  if (!scopeBbox) return false;
  if (scan && scanScopeStatus(scan.centre, Math.max(scan.radiusM, 1000), scopeBbox) !== "outside") return true;
  return camera !== null && camera.zoom >= CELLULAR_MIN_ZOOM && distanceToBBox(camera, scopeBbox) <= 25_000;
}

export function scanRegionsStatus(centre: {lat: number; lon: number}, radiusM: number, regions: readonly BBox[]): ScopeStatus {
  const relevant = regions.filter((box) => scanScopeStatus(centre, radiusM, box) !== "outside");
  if (!relevant.length) return "outside";
  if (relevant.length === 1) return scanScopeStatus(centre, radiusM, relevant[0]);
  const gaps = uncovered(radiusBBox(centre, radiusM), relevant);
  return gaps.some((gap) => distanceToBBox(centre, gap) < radiusM) ? "partial" : "inside";
}
