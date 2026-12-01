import distance from "@turf/distance";
import type { BBox, SignalRecord } from "./types";

export function isValidLatLon(lat: unknown, lon: unknown): boolean {
  if (typeof lat !== "number" || typeof lon !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false;
  // Null Island is almost always a missing-value artefact, not a real position.
  if (lat === 0 && lon === 0) return false;
  return true;
}

export function inBBox(lat: number, lon: number, [w, s, e, n]: BBox): boolean {
  return lon >= w && lon <= e && lat >= s && lat <= n;
}

/** Great-circle distance in metres (WGS84 mean radius via Turf). */
export function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return distance([a.lon, a.lat], [b.lon, b.lat], { units: "meters" });
}

/** Degree-box that is guaranteed to contain the circle; used as a cheap prefilter. */
export function radiusBBox(center: { lat: number; lon: number }, radiusM: number): BBox {
  const rad = Math.PI / 180;
  const angular = radiusM / 6_371_008.8;
  const dLat = angular / rad + 1e-9;
  const dLon = Math.abs(center.lat) + dLat >= 90 ? 180 : Math.asin(Math.min(1, Math.sin(angular) / Math.cos(center.lat * rad))) / rad + 1e-9;
  return [center.lon - dLon, Math.max(-90, center.lat - dLat), center.lon + dLon, Math.min(90, center.lat + dLat)];
}

export interface RadiusHit {
  record: SignalRecord;
  distanceM: number;
}

/** Records whose point lies within `radiusM` metres (inclusive), sorted nearest first. */
export function recordsWithinRadius(
  records: readonly SignalRecord[],
  center: { lat: number; lon: number },
  radiusM: number,
): RadiusHit[] {
  if (!isValidLatLon(center.lat, center.lon)) throw new Error("Invalid radius centre");
  if (!Number.isFinite(radiusM) || radiusM < 0) throw new Error("Radius must be a non-negative number of metres");
  const box = radiusBBox(center, radiusM);
  const hits: RadiusHit[] = [];
  for (const r of records) {
    if (!isValidLatLon(r.lat, r.lon)) continue;
    const lon = center.lon + ((r.lon - center.lon + 540) % 360) - 180;
    if (!inBBox(r.lat, lon, box)) continue;
    const d = distanceMeters(center, r);
    if (d <= radiusM) hits.push({ record: r, distanceM: d });
  }
  return hits.sort((a, b) => a.distanceM - b.distanceM);
}

export function countBy<T>(items: readonly T[], key: (t: T) => string | null): Record<string, number> {
  const out = new Map<string, number>();
  for (const it of items) {
    const k = key(it) ?? "unknown";
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return Object.fromEntries(out);
}

export function boundsOf(records: readonly { lat: number; lon: number }[]): BBox | null {
  if (records.length === 0) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const r of records) {
    w = Math.min(w, r.lon); e = Math.max(e, r.lon);
    s = Math.min(s, r.lat); n = Math.max(n, r.lat);
  }
  return [w, s, e, n];
}
