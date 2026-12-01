import { distanceMeters } from "./geo";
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
