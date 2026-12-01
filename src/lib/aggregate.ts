import type { SignalRecord } from "./types";

/** Records that share one *reported* coordinate. Not a site and not a tower: the source rounds positions. */
export interface LocationGroup {
  key: string;
  lat: number;
  lon: number;
  records: SignalRecord[];
}

export const coordKey = (lat: number, lon: number) => `${lat},${lon}`;

/** Groups by identical reported coordinates only. Never moves or jitters a position. Output is sorted by size. */
export function groupByCoordinate(records: readonly SignalRecord[]): LocationGroup[] {
  const map = new Map<string, LocationGroup>();
  for (const r of records) {
    const key = coordKey(r.lat, r.lon);
    let g = map.get(key);
    if (!g) { g = { key, lat: r.lat, lon: r.lon, records: [] }; map.set(key, g); }
    g.records.push(r);
  }
  return [...map.values()].sort((a, b) => b.records.length - a.records.length || a.key.localeCompare(b.key));
}

export function groupsToGeoJSON(groups: readonly LocationGroup[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: groups.map((g) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [g.lon, g.lat] },
      properties: { key: g.key, count: g.records.length },
    })),
  };
}
