/** GeoJSON for the Insights map overlay. Pure; real record positions are never moved. */
import type { RouteAnalysis, LatLon } from "./route";
import type { BBox } from "./types";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const line = (pts: readonly LatLon[]) => ({ type: "LineString" as const, coordinates: pts.map((p) => [p.lon, p.lat]) });

export interface InsightsGeo {
  line: GeoJSON.FeatureCollection;
  segments: GeoJSON.FeatureCollection;
  waypoints: GeoJSON.FeatureCollection;
  hits: GeoJSON.FeatureCollection;
  mask: GeoJSON.FeatureCollection;
}

export function routeGeo(waypoints: readonly LatLon[], a: RouteAnalysis | null, selected: number | null): Omit<InsightsGeo, "mask"> {
  const n = waypoints.length;
  return {
    line: n >= 2 ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: line(waypoints) }] } : EMPTY,
    segments: a ? {
      type: "FeatureCollection",
      features: a.segments.map((s) => ({ type: "Feature", properties: { index: s.index, availability: s.availability, selected: s.index === selected, label: String(s.index + 1) }, geometry: line(s.coords) })),
    } : EMPTY,
    waypoints: {
      type: "FeatureCollection",
      features: waypoints.map((p, i) => ({
        type: "Feature",
        properties: { index: i, role: i === 0 ? "start" : i === n - 1 && n > 1 ? "end" : "mid", label: i === 0 ? "Start" : i === n - 1 && n > 1 ? "End" : "" },
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      })),
    },
    hits: a ? {
      type: "FeatureCollection",
      features: a.hits.map((h) => ({ type: "Feature", properties: { key: h.group.key, count: h.group.records.length, segment: h.segment, selected: h.segment === selected }, geometry: { type: "Point", coordinates: [h.group.lon, h.group.lat] } })),
    } : EMPTY,
  };
}

/** The world with the dataset's collection area cut out: dims everything outside the loaded data. */
export function outsideMask(b: BBox | null): GeoJSON.FeatureCollection {
  if (!b) return EMPTY;
  const [w, s, e, n] = b;
  return { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [
    [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]],
    [[w, s], [w, n], [e, n], [e, s], [w, s]],
  ] } }] };
}

/** Pixel width of a ground distance at each zoom (512-px tiles, Web Mercator) as a MapLibre expression. */
export function metresToPixels(metres: number, lat: number, extraPx = 0): unknown {
  const mpp0 = 78271.517 * Math.cos((lat * Math.PI) / 180);
  const stops: number[] = [];
  for (let z = 0; z <= 22; z++) stops.push(z, (metres * 2 ** z) / mpp0 + extraPx);
  return ["interpolate", ["exponential", 2], ["zoom"], ...stops];
}

/** Opaque mix of two #rrggbb colours (corridor bands must be opaque: a translucent line darkens where it overlaps itself). */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => { const m = /^#?([0-9a-f]{6})$/i.exec(h.trim()); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
  const A = p(a), B = p(b);
  if (!A || !B) return b;
  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}
