/**
 * Route Intelligence (Phase 05): a MANUALLY DRAWN geographic path (not road navigation) and the recorded
 * OpenCelliD coordinates within a corridor around it. Pure, deterministic functions; no rendering.
 * Distances are great-circle on a sphere of radius 6,371,008.8 m (the mean radius Turf uses).
 */
import type { LocationGroup } from "./aggregate";
import { countBy, distanceMeters, isValidLatLon } from "./geo";
import { pointInScope, scanRegionsStatus, scanScopeStatus } from "./scope";
import type { BBox, SignalRecord } from "./types";

export type LatLon = { lat: number; lon: number };

export const ROUTE_LIMITS = {
  maxWaypoints: 25,
  maxLengthM: 100_000,
  minHalfWidthM: 250,
  maxHalfWidthM: 5_000,
  /** Positions rounded to 0.01° can sit ~0.78 km from the true point: narrower corridors overstate precision. */
  minHalfWidthRoundedM: 1_000,
  segmentLengthM: 1_000,
  maxSegments: 100,
  /** Spacing of the points used to test dataset availability along each segment. */
  sampleStepM: 50,
} as const;
export const CORRIDOR_PRESETS = [1_000, 1_500, 2_000, 3_000] as const;
export const DEFAULT_HALF_WIDTH_M = 1_000;
/** Largest distance between a true position and its 0.01°-rounded report at this latitude band (half-diagonal of a 0.01° cell). */
export const ROUNDING_UNCERTAINTY_M = 780;

const R = 6_371_008.8;
const rad = Math.PI / 180;

/* ---------- validation ---------- */
export type RouteError = "too_few" | "too_many" | "invalid_coordinate" | "too_long" | "zero_length";
export function validateRoute(pts: readonly LatLon[]): { ok: boolean; errors: RouteError[] } {
  const errors: RouteError[] = [];
  if (pts.length < 2) errors.push("too_few");
  if (pts.length > ROUTE_LIMITS.maxWaypoints) errors.push("too_many");
  if (pts.some((p) => !isValidLatLon(p?.lat, p?.lon))) errors.push("invalid_coordinate");
  if (!errors.length) {
    const length = pathLengthM(pts);
    if (length <= 1e-6) errors.push("zero_length");
    else if (length > ROUTE_LIMITS.maxLengthM) errors.push("too_long");
  }
  return { ok: errors.length === 0, errors };
}
export const clampHalfWidth = (m: number, rounded: boolean) =>
  Math.min(ROUTE_LIMITS.maxHalfWidthM, Math.max(rounded ? ROUTE_LIMITS.minHalfWidthRoundedM : ROUTE_LIMITS.minHalfWidthM, Number.isFinite(m) ? m : DEFAULT_HALF_WIDTH_M));

/* ---------- spherical geometry ---------- */
export function pathLengthM(pts: readonly LatLon[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += distanceMeters(pts[i - 1], pts[i]);
  return d;
}
function bearing(a: LatLon, b: LatLon) {
  const φ1 = a.lat * rad, φ2 = b.lat * rad, Δλ = (b.lon - a.lon) * rad;
  return Math.atan2(Math.sin(Δλ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ));
}
/** Point a fraction f of the way along the great circle a→b. */
export function interpolate(a: LatLon, b: LatLon, f: number): LatLon {
  const δ = distanceMeters(a, b) / R;
  if (δ === 0) return { lat: a.lat, lon: a.lon };
  const A = Math.sin((1 - f) * δ) / Math.sin(δ), B = Math.sin(f * δ) / Math.sin(δ);
  const φ1 = a.lat * rad, λ1 = a.lon * rad, φ2 = b.lat * rad, λ2 = b.lon * rad;
  const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
  const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
  const z = A * Math.sin(φ1) + B * Math.sin(φ2);
  return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lon: Math.atan2(y, x) / rad };
}
/** Shortest distance from p to the great-circle segment a–b, and how far along a→b the closest point lies. */
export function pointToSegment(p: LatLon, a: LatLon, b: LatLon): { distanceM: number; alongM: number } {
  const d12 = distanceMeters(a, b);
  const d13 = distanceMeters(a, p);
  if (d12 === 0) return { distanceM: d13, alongM: 0 };
  const δ13 = d13 / R;
  const dθ = bearing(a, p) - bearing(a, b);
  const xt = Math.asin(Math.max(-1, Math.min(1, Math.sin(δ13) * Math.sin(dθ))));
  const at = Math.atan2(Math.sin(δ13) * Math.cos(dθ), Math.cos(δ13)) * R;
  if (at <= 0) return { distanceM: d13, alongM: 0 };
  if (at >= d12) return { distanceM: distanceMeters(b, p), alongM: d12 };
  return { distanceM: Math.abs(xt) * R, alongM: at };
}
/** Closest point on the whole path. Ties go to the earliest leg, so assignment is deterministic. */
export function pointToPath(p: LatLon, pts: readonly LatLon[]): { distanceM: number; alongM: number } {
  let best = { distanceM: Infinity, alongM: 0 };
  let offset = 0;
  for (let i = 1; i < pts.length; i++) {
    const s = pointToSegment(p, pts[i - 1], pts[i]);
    if (s.distanceM < best.distanceM - 1e-6) best = { distanceM: s.distanceM, alongM: offset + s.alongM };
    offset += distanceMeters(pts[i - 1], pts[i]);
  }
  return best;
}
/** Point at distance m along the path (clamped). */
export function pointAlong(pts: readonly LatLon[], m: number): LatLon {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = distanceMeters(pts[i - 1], pts[i]);
    if (acc + d >= m && d > 0) return interpolate(pts[i - 1], pts[i], (m - acc) / d);
    acc += d;
  }
  return pts[pts.length - 1];
}
/** The sub-path between two along-distances, including the waypoints in between. */
export function slicePath(pts: readonly LatLon[], fromM: number, toM: number): LatLon[] {
  const out: LatLon[] = [pointAlong(pts, fromM)];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    acc += distanceMeters(pts[i - 1], pts[i]);
    if (acc > fromM + 1e-6 && acc < toM - 1e-6) out.push(pts[i]);
  }
  out.push(pointAlong(pts, toM));
  return out;
}

/* ---------- segments ---------- */
export interface Segment { index: number; startM: number; endM: number; lengthM: number; coords: LatLon[] }
/** Fixed-length analysis segments measured from the start (the last one holds the remainder): reproducible for the same path. */
export function buildSegments(pts: readonly LatLon[], segmentLengthM: number = ROUTE_LIMITS.segmentLengthM): Segment[] {
  const total = pathLengthM(pts);
  if (total === 0) return [];
  const len = Math.max(segmentLengthM, Math.ceil(total / ROUTE_LIMITS.maxSegments / 100) * 100);
  const n = Math.max(1, Math.ceil(total / len - 1e-9));
  return Array.from({ length: n }, (_, i) => {
    const startM = i * len, endM = Math.min(total, (i + 1) * len);
    return { index: i, startM, endM, lengthM: endM - startM, coords: slicePath(pts, startM, endM) };
  });
}

/* ---------- analysis ---------- */
export type Availability = "inside" | "partial" | "outside";
export type Evidence = "records" | "none" | "partial" | "outside";
export const EVIDENCE_LABEL: Record<Evidence, string> = {
  records: "Records found",
  none: "No matching records in available data",
  partial: "Partial dataset intersection",
  outside: "Outside available dataset",
};

export interface CorridorHit { group: LocationGroup; distanceM: number; alongM: number; segment: number }
export interface SegmentResult extends Segment {
  records: number;
  coordinates: number;
  hits: CorridorHit[];
  /** Nearest reported coordinate (any, in or out of the corridor) to this segment, metres. */
  nearestM: number | null;
  availability: Availability;
  /** Length of this segment's centreline inside the dataset bbox. */
  insideM: number;
  evidence: Evidence;
}
export interface RouteAnalysis {
  lengthM: number;
  halfWidthM: number;
  segments: SegmentResult[];
  hits: CorridorHit[];
  records: number;
  coordinates: number;
  radios: Record<string, number>;
  operators: Record<string, number>;
  structures: { record: SignalRecord; distanceM: number }[];
  nearestM: number | null;
  insideM: number;
  availability: Availability;
  structureScope?: Availability;
  evidenceCounts: Record<Evidence, number>;
}

function availabilityOf(samples: Availability[]): Availability {
  if (samples.every((s) => s === "inside")) return "inside";
  if (samples.every((s) => s === "outside")) return "outside";
  return "partial";
}
const evidenceOf = (records: number, a: Availability): Evidence =>
  a === "outside" ? "outside" : a === "partial" ? "partial" : records > 0 ? "records" : "none";

/**
 * Counts each reported coordinate once: it belongs to the corridor if its distance to the path is ≤ halfWidthM,
 * and to the one segment containing its closest point on the path (so nothing is double-counted at bends).
 */
export function analyseRoute(input: {
  waypoints: readonly LatLon[];
  halfWidthM: number;
  groups: readonly LocationGroup[];
  structures?: readonly SignalRecord[];
  structureScope?: BBox | null;
  scopeBbox: BBox | null;
  scopeRegions?: readonly BBox[];
  operatorOf: (r: SignalRecord) => string;
  segmentLengthM?: number;
}): RouteAnalysis {
  const { waypoints: pts, halfWidthM, groups, scopeBbox } = input;
  const regions = input.scopeRegions ?? (scopeBbox ? [scopeBbox] : []);
  if (!validateRoute(pts).ok) throw new Error("Invalid route");
  if (!Number.isFinite(halfWidthM) || halfWidthM <= 0) throw new Error("Invalid route corridor width");
  const segs = buildSegments(pts, input.segmentLengthM);
  const lengthM = pathLengthM(pts);
  const hits: CorridorHit[] = [];
  const segOf = (along: number) => {
    const i = segs.findIndex((s) => along < s.endM - 1e-6);
    return i === -1 ? segs.length - 1 : i;
  };
  let nearestM: number | null = null;
  for (const g of groups) {
    const { distanceM, alongM } = pointToPath(g, pts);
    nearestM = nearestM === null ? distanceM : Math.min(nearestM, distanceM);
    if (distanceM <= halfWidthM + 1e-6) hits.push({ group: g, distanceM, alongM, segment: segOf(alongM) });
  }
  hits.sort((a, b) => a.alongM - b.alongM || a.group.key.localeCompare(b.group.key));

  const structureAvailability: Availability[] = [];
  const segments: SegmentResult[] = segs.map((s) => {
    const sh = hits.filter((h) => h.segment === s.index);
    const samples: LatLon[] = [];
    const n = Math.max(1, Math.ceil(s.lengthM / ROUTE_LIMITS.sampleStepM));
    for (let k = 0; k <= n; k++) samples.push(pointAlong(pts, s.startM + (s.lengthM * k) / n));
    if (input.structureScope) structureAvailability.push(availabilityOf(samples.map((p) => scanScopeStatus(p, halfWidthM, input.structureScope!))));
    const avail = availabilityOf(samples.map((p) => scanRegionsStatus(p, halfWidthM, regions)));
    const insideM = (s.lengthM * samples.filter((p) => pointInScope(p, regions)).length) / samples.length;
    const segNearest = groups.length ? Math.min(...groups.map((g) => pointToPath(g, s.coords).distanceM)) : null;
    const records = sh.reduce((a, h) => a + h.group.records.length, 0);
    return { ...s, hits: sh, records, coordinates: sh.length, nearestM: segNearest, availability: avail, insideM, evidence: evidenceOf(records, avail) };
  });

  const recs = hits.flatMap((h) => h.group.records);
  const structures = (input.structures ?? [])
    .map((r) => ({ record: r, distanceM: pointToPath(r, pts).distanceM }))
    .filter((x) => x.distanceM <= halfWidthM + 1e-6)
    .sort((a, b) => a.distanceM - b.distanceM || a.record.id.localeCompare(b.record.id));
  const evidenceCounts: Record<Evidence, number> = { records: 0, none: 0, partial: 0, outside: 0 };
  for (const s of segments) evidenceCounts[s.evidence]++;
  return {
    lengthM, halfWidthM, segments, hits, records: recs.length, coordinates: hits.length,
    radios: countBy(recs, (r) => r.radio), operators: countBy(recs, input.operatorOf), structures, nearestM,
    insideM: segments.reduce((a, s) => a + s.insideM, 0),
    availability: availabilityOf(segments.map((s) => s.availability)),
    ...(input.structureScope ? { structureScope: availabilityOf(structureAvailability) } : {}),
    evidenceCounts,
  };
}

/* ---------- serialisation (links) ---------- */
const r5 = (n: number) => Number(n.toFixed(5));
export const serializeRoute = (pts: readonly LatLon[]) => pts.map((p) => `${r5(p.lat)},${r5(p.lon)}`).join(";");
/** Strict: any malformed, out-of-range or excess waypoint rejects the whole route. */
export function parseRoute(v: string): LatLon[] | null {
  if (v.length > 25 * 24) return null;
  const parts = v.split(";");
  if (parts.length < 2 || parts.length > ROUTE_LIMITS.maxWaypoints) return null;
  const num = /^-?\d{1,3}(\.\d{1,5})?$/;
  const pts: LatLon[] = [];
  for (const p of parts) {
    const [a, b, ...rest] = p.split(",");
    if (rest.length || !num.test(a ?? "") || !num.test(b ?? "")) return null;
    const pt = { lat: Number(a), lon: Number(b) };
    if (!isValidLatLon(pt.lat, pt.lon)) return null;
    pts.push(pt);
  }
  return validateRoute(pts).ok ? pts : null;
}
