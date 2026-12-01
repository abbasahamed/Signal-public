/**
 * Location Compare (Phase 05.1): two user-defined geodesic circles, A and B, over the same records.
 * Pure and deterministic. Counts describe where crowdsourced records were reported, never network quality.
 * Output is structured for reuse by the Phase 06 Connectivity Passport.
 */
import { coordKey } from "./aggregate";
import { countBy, distanceMeters, isValidLatLon, recordsWithinRadius } from "./geo";
import { ROUNDING_UNCERTAINTY_M } from "./route";
import { pointInScope, scanRegionsStatus, type ScopeStatus } from "./scope";
import type { BBox, SignalRecord } from "./types";

export const AREA_LIMITS = { minRadiusM: 250, minRadiusRoundedM: 1_000, maxRadiusM: 10_000, maxLabel: 40 } as const;
export const RADIUS_PRESETS = [1_000, 2_000, 5_000] as const;
export const DEFAULT_RADIUS_M = 2_000;
const R = 6_371_008.8;

export interface AreaSpec { label: string; lat: number; lon: number; radiusM: number }
export const LABEL_RE = /^[\p{L}\p{N} .,'()&/+-]{1,40}$/u;
export const cleanLabel = (s: string, fallback: string) => {
  const t = s.replace(/\s+/g, " ").trim().slice(0, AREA_LIMITS.maxLabel);
  return LABEL_RE.test(t) ? t : fallback;
};
export const clampRadius = (m: number, rounded: boolean) =>
  Math.min(AREA_LIMITS.maxRadiusM, Math.max(rounded ? AREA_LIMITS.minRadiusRoundedM : AREA_LIMITS.minRadiusM, Number.isFinite(m) ? Math.round(m) : DEFAULT_RADIUS_M));
export const validArea = (a: AreaSpec) =>
  isValidLatLon(a.lat, a.lon) && Number.isFinite(a.radiusM) && a.radiusM >= AREA_LIMITS.minRadiusM && a.radiusM <= AREA_LIMITS.maxRadiusM && LABEL_RE.test(a.label);

/** Area of a geodesic circle (spherical cap): 2πR²(1 − cos(r/R)), km². */
export const circleAreaKm2 = (radiusM: number) => (2 * Math.PI * R * R * (1 - Math.cos(radiusM / R))) / 1e6;

/** Area shared by two circles (lens), km². Plane formula with the geodesic centre distance: < 0.01% error below 10 km. */
export function lensAreaKm2(r1: number, r2: number, d: number): number {
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) return circleAreaKm2(Math.min(r1, r2));
  const a = r1 * r1 * Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1));
  const b = r2 * r2 * Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2));
  const c = 0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  return (a + b - c) / 1e6;
}

/** Share of a circle's area inside a bbox, by a fixed 121 × 121 lattice in local metres (deterministic, ±1%). */
export function shareInsideBBox(c: { lat: number; lon: number }, radiusM: number, box: BBox): number {
  return shareInsideRegions(c, radiusM, [box]);
}

export function shareInsideRegions(c: { lat: number; lon: number }, radiusM: number, regions: readonly BBox[]): number {
  const N = 121;
  const mLat = 111_132.954, mLon = 111_319.49 * Math.cos((c.lat * Math.PI) / 180);
  let inCircle = 0, inBox = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = -radiusM + (2 * radiusM * (i + 0.5)) / N, y = -radiusM + (2 * radiusM * (j + 0.5)) / N;
    if (x * x + y * y > radiusM * radiusM) continue;
    inCircle++;
    const lon = c.lon + x / mLon, lat = c.lat + y / mLat;
    if (pointInScope({ lat, lon }, regions)) inBox++;
  }
  return inCircle ? inBox / inCircle : 0;
}

export interface AreaResult {
  spec: AreaSpec;
  areaKm2: number;
  cellIds: string[];
  records: number;
  coordinates: number;
  radios: Record<string, number>;
  operators: Record<string, number>;
  structures: number;
  structureScope?: ScopeStatus;
  structureKinds: Record<string, number>;
  scope: ScopeStatus | null;
  /** Fraction (0–1) of the circle inside the dataset's collection bbox. */
  scopeShare: number | null;
  /** Records per km² of the part of the circle inside the collection area. Descriptive only. */
  perKm2InScope: number | null;
  /** Records within 0.78 km of the circle edge, inside (could fall out) and outside (could fall in) under 0.01° rounding. */
  edgeSensitive: { inside: number; outside: number };
  /** Distance from the centre to the nearest reported coordinate (any), metres. */
  nearestM: number | null;
}

export function analyseArea(spec: AreaSpec, cells: readonly SignalRecord[], structures: readonly SignalRecord[], scopeBbox: BBox | null, operatorOf: (r: SignalRecord) => string, scopeRegions = scopeBbox ? [scopeBbox] : [], structureBounds?: BBox | null): AreaResult {
  const hits = recordsWithinRadius(cells, spec, spec.radiusM).map((h) => h.record);
  const sHits = recordsWithinRadius(structures, spec, spec.radiusM).map((h) => h.record);
  const areaKm2 = circleAreaKm2(spec.radiusM);
  const scopeShare = scopeRegions.length ? shareInsideRegions(spec, spec.radiusM, scopeRegions) : null;
  const inScopeKm2 = scopeShare !== null ? areaKm2 * scopeShare : null;
  let nearestM: number | null = null;
  const edge = { inside: 0, outside: 0 };
  for (const r of cells) {
    const d = distanceMeters(spec, r);
    nearestM = nearestM === null ? d : Math.min(nearestM, d);
    if (Math.abs(d - spec.radiusM) <= ROUNDING_UNCERTAINTY_M) edge[d <= spec.radiusM ? "inside" : "outside"]++;
  }
  return {
    spec, areaKm2,
    cellIds: hits.map((r) => r.id).sort(),
    records: hits.length,
    coordinates: new Set(hits.map((r) => coordKey(r.lat, r.lon))).size,
    radios: countBy(hits, (r) => r.radio),
    operators: countBy(hits, operatorOf),
    structures: sHits.length,
    ...(structureBounds ? { structureScope: scanRegionsStatus(spec, spec.radiusM, [structureBounds]) } : {}),
    structureKinds: countBy(sHits, (r) => r.infrastructureKind),
    scope: scopeRegions.length ? scanRegionsStatus(spec, spec.radiusM, scopeRegions) : null,
    scopeShare,
    perKm2InScope: inScopeKm2 && inScopeKm2 > 0.01 ? Math.round((hits.length / inScopeKm2) * 10) / 10 : null,
    edgeSensitive: edge,
    nearestM,
  };
}

export type Overlap = "separate" | "overlapping" | "contained" | "identical";
export interface LocationComparison {
  a: AreaResult;
  b: AreaResult;
  distanceM: number;
  overlap: Overlap;
  sharedKm2: number;
  equalRadii: boolean;
  /** Each record counted once per category: in both, only A, only B, and the union. */
  records: { both: number; onlyA: number; onlyB: number; union: number };
  coordinates: { both: number; onlyA: number; onlyB: number; union: number };
  /** One entry per reported coordinate in either area, for the map. */
  locations: { key: string; lat: number; lon: number; a: number; b: number; kind: "a" | "b" | "shared" }[];
}

export function compareLocations(a: AreaSpec, b: AreaSpec, cells: readonly SignalRecord[], structures: readonly SignalRecord[], scopeBbox: BBox | null, operatorOf: (r: SignalRecord) => string, scopeRegions?: BBox[], structureBounds?: BBox | null): LocationComparison {
  const A = analyseArea(a, cells, structures, scopeBbox, operatorOf, scopeRegions, structureBounds);
  const B = analyseArea(b, cells, structures, scopeBbox, operatorOf, scopeRegions, structureBounds);
  const d = distanceMeters(a, b);
  const sa = new Set(A.cellIds), sb = new Set(B.cellIds);
  const both = A.cellIds.filter((id) => sb.has(id)).length;
  const byId = new Map(cells.map((r) => [r.id, r]));
  const locs = new Map<string, { key: string; lat: number; lon: number; a: number; b: number; kind: "a" | "b" | "shared" }>();
  for (const [ids, side] of [[A.cellIds, "a"], [B.cellIds, "b"]] as const) for (const id of ids) {
    const r = byId.get(id)!;
    const key = coordKey(r.lat, r.lon);
    const l = locs.get(key) ?? { key, lat: r.lat, lon: r.lon, a: 0, b: 0, kind: "a" as const };
    l[side]++;
    locs.set(key, l);
  }
  const locations = [...locs.values()].map((l) => ({ ...l, kind: (l.a && l.b ? "shared" : l.a ? "a" : "b") as "a" | "b" | "shared" })).sort((x, y) => x.key.localeCompare(y.key));
  const ca = new Set(locations.filter((l) => l.a).map((l) => l.key)), cb = new Set(locations.filter((l) => l.b).map((l) => l.key));
  const cBoth = [...ca].filter((k) => cb.has(k)).length;
  const identical = d < 1 && Math.abs(a.radiusM - b.radiusM) < 1;
  return {
    a: A, b: B, distanceM: d,
    overlap: identical ? "identical" : d >= a.radiusM + b.radiusM ? "separate" : d <= Math.abs(a.radiusM - b.radiusM) ? "contained" : "overlapping",
    sharedKm2: lensAreaKm2(a.radiusM, b.radiusM, d),
    equalRadii: a.radiusM === b.radiusM,
    records: { both, onlyA: sa.size - both, onlyB: sb.size - both, union: sa.size + sb.size - both },
    coordinates: { both: cBoth, onlyA: ca.size - cBoth, onlyB: cb.size - cBoth, union: ca.size + cb.size - cBoth },
    locations,
  };
}

/* ---------- links: la=lat,lon,r · na=label ---------- */
const r5 = (n: number) => Number(n.toFixed(5));
export const serializeArea = (a: AreaSpec) => `${r5(a.lat)},${r5(a.lon)},${Math.round(a.radiusM)}`;
export function parseArea(v: string, label: string | null, fallback: string): AreaSpec | null {
  if (v.length > 40) return null;
  const p = v.split(",");
  if (p.length !== 3 || !/^-?\d{1,3}(\.\d{1,5})?$/.test(p[0]) || !/^-?\d{1,3}(\.\d{1,5})?$/.test(p[1]) || !/^\d{3,5}$/.test(p[2])) return null;
  const spec = { lat: Number(p[0]), lon: Number(p[1]), radiusM: Number(p[2]), label: label === null ? fallback : label };
  return validArea(spec) ? spec : null;
}
