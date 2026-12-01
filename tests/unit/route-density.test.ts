import { describe, expect, it } from "vitest";
import { groupByCoordinate } from "@/lib/aggregate";
import { binOf, densityGrid, densitySummary } from "@/lib/density";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import {
  analyseRoute, buildSegments, clampHalfWidth, interpolate, parseRoute, pathLengthM, pointToPath, pointToSegment, ROUTE_LIMITS,
  serializeRoute, validateRoute, type LatLon,
} from "@/lib/route";
import type { BBox, SignalRecord } from "@/lib/types";
import { parseUrlState, serializeUrlState } from "@/lib/url-state";
import { SYNTH_ACQUIRED_AT as AT } from "../fixtures/synthetic";

/** SYNTHETIC records and paths only. */
const R = 6371008.8, rad = Math.PI / 180;
const hav = (a: LatLon, b: LatLon) => {
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
/** Independent check: brute-force minimum distance over 20,000 points along the segment. */
const bruteToSegment = (p: LatLon, a: LatLon, b: LatLon) => {
  let m = Infinity;
  for (let i = 0; i <= 20000; i++) m = Math.min(m, hav(p, interpolate(a, b, i / 20000)));
  return m;
};
let cid = 0;
const cell = (radio: string, mnc: number, lat: number, lon: number): SignalRecord => {
  const r = normaliseOcidRow(`${radio},1,${mnc},1,${++cid},,${lon},${lat},1000,,1,,,0`, { acquiredAt: AT, coordinatePrecisionDecimals: 2 });
  if (!r.ok) throw new Error(r.reason);
  return r.record;
};
const op = (r: SignalRecord) => r.networkOperator ?? `Unresolved ${r.mcc}-${r.mnc}`;
const SCOPE: BBox = [80.006, 12.786, 80.074, 12.854];

describe("path geometry", () => {
  const path = [{ lat: 12.79, lon: 80.04 }, { lat: 12.83, lon: 80.04 }, { lat: 12.83, lon: 80.07 }];
  it("length equals the sum of independent haversine legs", () => {
    expect(pathLengthM(path)).toBeCloseTo(hav(path[0], path[1]) + hav(path[1], path[2]), 3);
    expect(pathLengthM(path)).toBeGreaterThan(7700); // ~4.45 km + ~3.25 km
  });
  it("point-to-segment distance matches a brute-force geodesic check (< 0.5 m)", () => {
    for (const p of [{ lat: 12.81, lon: 80.05 }, { lat: 12.78, lon: 80.035 }, { lat: 12.84, lon: 80.041 }]) {
      expect(Math.abs(pointToSegment(p, path[0], path[1]).distanceM - bruteToSegment(p, path[0], path[1]))).toBeLessThan(0.5);
    }
  });
  it("segments are fixed 1 km pieces from the start; last holds the remainder", () => {
    const s = buildSegments(path);
    expect(s).toHaveLength(Math.ceil(pathLengthM(path) / 1000));
    expect(s.slice(0, -1).every((x) => Math.abs(x.lengthM - 1000) < 1e-6)).toBe(true);
    expect(s.reduce((a, x) => a + x.lengthM, 0)).toBeCloseTo(pathLengthM(path), 6);
    expect(buildSegments(path)).toEqual(s); // reproducible
    // the segment that spans the bend includes the corner waypoint
    const bend = s.find((x) => x.startM < hav(path[0], path[1]) && x.endM > hav(path[0], path[1]))!;
    expect(bend.coords).toContainEqual(path[1]);
  });
});

describe("corridor analysis", () => {
  const path = [{ lat: 12.79, lon: 80.04 }, { lat: 12.83, lon: 80.04 }, { lat: 12.83, lon: 80.07 }];
  const recs = [
    cell("LTE", 1, 12.81, 80.04), cell("GSM", 1, 12.81, 80.04), // on the path
    cell("LTE", 2, 12.82, 80.05), // ~1.08 km east of the first leg, ~1.1 km south of the second
    cell("UMTS", 2, 12.84, 80.05), // ~1.1 km north of second leg
    cell("LTE", 3, 12.79, 80.07), // far
  ];
  const groups = groupByCoordinate(recs);
  const run = (hw: number, g = groups) => analyseRoute({ waypoints: path, halfWidthM: hw, groups: g, scopeBbox: SCOPE, operatorOf: op });

  it("includes coordinates within the corridor (inclusive boundary) and counts records and coordinates separately", () => {
    const a = run(1000);
    expect(a.coordinates).toBe(1);
    expect(a.records).toBe(2);
    const d = pointToPath({ lat: 12.82, lon: 80.05 }, path).distanceM;
    expect(run(d).hits.map((h) => h.group.key)).toContain("12.82,80.05");
    expect(run(d - 0.01).hits.map((h) => h.group.key)).not.toContain("12.82,80.05");
  });
  it("a coordinate near the bend is counted once, never once per leg", () => {
    const a = run(1500);
    const keys = a.hits.map((h) => h.group.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(a.segments.reduce((s, x) => s + x.coordinates, 0)).toBe(a.coordinates);
    expect(a.segments.reduce((s, x) => s + x.records, 0)).toBe(a.records);
  });
  it("assigns each coordinate to the segment containing its closest point", () => {
    const a = run(1000);
    const h = a.hits[0];
    expect(h.segment).toBe(Math.floor(h.alongM / 1000));
    expect(h.alongM).toBeCloseTo(hav(path[0], { lat: 12.81, lon: 80.04 }), 0);
  });
  it("technology and assignment distributions come only from corridor records", () => {
    const a = run(1500);
    expect(a.radios).toEqual({ LTE: 2, GSM: 1, UMTS: 1 });
    expect(Object.values(a.operators).reduce((s, n) => s + n, 0)).toBe(a.records);
  });
  it("filtered analysis uses only the filtered records", () => {
    const lte = groupByCoordinate(recs.filter((r) => r.radio === "LTE"));
    const a = run(1500, lte);
    expect(a.radios).toEqual({ LTE: 2 });
  });
  it("nearest recorded coordinate is reported even when nothing is in the corridor", () => {
    const far = groupByCoordinate([cell("LTE", 1, 12.85, 80.01)]);
    const a = run(1000, far);
    expect(a.records).toBe(0);
    expect(a.nearestM).toBeCloseTo(pointToPath({ lat: 12.85, lon: 80.01 }, path).distanceM, 6);
  });
  it("partial and outside dataset intersections", () => {
    const inside = analyseRoute({ waypoints: [{ lat: 12.81, lon: 80.03 }, { lat: 12.83, lon: 80.04 }], halfWidthM: 1000, groups, scopeBbox: SCOPE, operatorOf: op });
    expect(inside.availability).toBe("inside");
    expect(inside.segments.every((s) => s.evidence === "records" || s.evidence === "none")).toBe(true);
    const outside = analyseRoute({ waypoints: [{ lat: 12.9, lon: 80.1 }, { lat: 12.95, lon: 80.12 }], halfWidthM: 1000, groups, scopeBbox: SCOPE, operatorOf: op });
    expect(outside.availability).toBe("outside");
    expect(outside.segments.every((s) => s.evidence === "outside")).toBe(true);
    expect(outside.insideM).toBe(0);
    const crossing = analyseRoute({ waypoints: [{ lat: 12.82, lon: 80.04 }, { lat: 12.82, lon: 80.12 }], halfWidthM: 1000, groups, scopeBbox: SCOPE, operatorOf: op });
    expect(crossing.availability).toBe("partial");
    expect(crossing.segments.some((s) => s.evidence === "outside")).toBe(true);
    expect(crossing.segments.some((s) => s.evidence === "partial")).toBe(true);
    expect(crossing.insideM).toBeGreaterThan(2500);
    expect(crossing.insideM).toBeLessThan(crossing.lengthM);
  });
  it("OSM structures are counted separately from cell records", () => {
    const osm = { ...cell("LTE", 1, 12.8, 80.04), id: "osm:node/1", recordType: "mapped_infrastructure" as const, radio: null };
    const a = analyseRoute({ waypoints: path, halfWidthM: 1000, groups, structures: [osm], scopeBbox: SCOPE, operatorOf: op });
    expect(a.structures).toHaveLength(1);
    expect(a.records).toBe(2);
  });
});

describe("validation and limits", () => {
  it("rejects too few, too many, invalid and oversized routes", () => {
    expect(validateRoute([{ lat: 12.8, lon: 80 }]).errors).toContain("too_few");
    expect(validateRoute(Array.from({ length: 26 }, (_, i) => ({ lat: 12.8 + i * 1e-3, lon: 80 }))).errors).toContain("too_many");
    expect(validateRoute([{ lat: 95, lon: 80 }, { lat: 12, lon: 80 }]).errors).toContain("invalid_coordinate");
    expect(validateRoute([{ lat: 0, lon: 0 }, { lat: 12, lon: 80 }]).errors).toContain("invalid_coordinate");
    expect(validateRoute([{ lat: 12.8, lon: 80 }, { lat: 13.9, lon: 80 }]).errors).toContain("too_long"); // ~122 km
    expect(() => analyseRoute({ waypoints: [{ lat: 12.8, lon: 80 }], halfWidthM: 1000, groups: [], scopeBbox: null, operatorOf: op })).toThrow();
  });
  it("corridor width is clamped; rounded data enforces at least 1 km", () => {
    expect(clampHalfWidth(300, true)).toBe(1000);
    expect(clampHalfWidth(300, false)).toBe(300);
    expect(clampHalfWidth(99_999, false)).toBe(ROUTE_LIMITS.maxHalfWidthM);
    expect(clampHalfWidth(NaN, true)).toBe(1000);
  });
  it("segment count is capped for long paths", () => {
    expect(buildSegments([{ lat: 12.0, lon: 80 }, { lat: 12.85, lon: 80 }]).length).toBeLessThanOrEqual(ROUTE_LIMITS.maxSegments);
  });
});

describe("route links", () => {
  const pts = [{ lat: 12.81234, lon: 80.04321 }, { lat: 12.83, lon: 80.05 }];
  it("round-trips at 5 decimals", () => {
    expect(parseRoute(serializeRoute(pts))).toEqual(pts);
    const q = serializeUrlState({ workspace: "insights", route: pts, cw: 1500 });
    expect(parseUrlState(q).state).toMatchObject({ workspace: "insights", route: pts, cw: 1500 });
  });
  it("rejects malformed, oversized and hostile route parameters entirely", () => {
    for (const bad of ["12.8,80.0", "12.8,80.0;abc,80", "12.8,80.0;12.9,80.1,5", "12.8,80.0;91,80", "12.8,80.0;12.9,80.123456",
      Array.from({ length: 26 }, (_, i) => `12.${80 + i},80.04`).join(";"), "12.8,80.0;javascript:alert(1)", "12.8,80;13.9,80"]) {
      expect(parseRoute(bad)).toBeNull();
    }
    expect(parseUrlState("?w=insights&route=12.8,80;x&cw=50&grid=3&im=heat").rejected.sort()).toEqual(["cw", "grid", "im", "route"]);
  });
  it("a shared Insights link carries only the drawn route — no view or scan unless given", () => {
    const q = serializeUrlState({ workspace: "insights", route: pts });
    expect(q).not.toMatch(/at=|scan=/);
  });
});

describe("density grid", () => {
  const recs = [
    cell("LTE", 1, 12.82, 80.04), cell("LTE", 2, 12.82, 80.04), cell("GSM", 1, 12.82, 80.05), cell("UMTS", 1, 12.83, 80.05),
    cell("LTE", 1, 12.9, 80.2), // outside the collection area
  ];
  it("0.01° cells: one reported coordinate per cell; counts are real records", () => {
    const g = densityGrid(recs, { size: 1, scopeBbox: SCOPE, operatorOf: op });
    const c = g.find((x) => x.records === 2)!;
    expect(c.coordinates).toBe(1);
    expect(c.bounds.map((v) => Number(v.toFixed(4)))).toEqual([80.035, 12.815, 80.045, 12.825]);
    expect(c.radios).toEqual({ LTE: 2 });
    expect(g.reduce((a, x) => a + x.records, 0)).toBe(recs.length);
    expect(g.every((x) => x.coordinates <= 1)).toBe(true);
  });
  it("0.02° cells aggregate up to four coordinates; records and coordinates differ", () => {
    const g = densityGrid(recs, { size: 2, scopeBbox: SCOPE, operatorOf: op });
    const c = g.find((x) => x.records === 4)!;
    expect(c.coordinates).toBe(3);
    expect(c.radios).toEqual({ LTE: 2, GSM: 1, UMTS: 1 });
  });
  it("covers the collection area with empty cells; marks partial and outside cells", () => {
    const g = densityGrid(recs, { size: 1, scopeBbox: SCOPE, operatorOf: op });
    const s = densitySummary(g);
    expect(s.emptyInScope).toBeGreaterThan(0);
    expect(g.find((x) => x.records === 1 && x.centre.lat > 12.89)!.coverage).toBe("outside");
    expect(s.outsideRecords).toBe(1);
    expect(g.some((x) => x.coverage === "partial")).toBe(true);
    expect(g.filter((x) => x.coverage !== "outside").length).toBe(7 * 7); // 80.006–80.074 and 12.786–12.854 touch lattice points .01–.07 / .79–.85
  });
  it("record-count classes", () => {
    expect([0, 1, 9, 10, 49, 50, 99, 100, 233].map(binOf)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
  it("is deterministic and independent of input order", () => {
    const a = densityGrid(recs, { size: 2, scopeBbox: SCOPE, operatorOf: op });
    expect(densityGrid([...recs].reverse(), { size: 2, scopeBbox: SCOPE, operatorOf: op })).toEqual(a);
  });
});
