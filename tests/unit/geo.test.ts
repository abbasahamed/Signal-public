import { describe, expect, it } from "vitest";
import { distanceMeters, inBBox, isValidLatLon, radiusBBox, recordsWithinRadius } from "@/lib/geo";
import { normaliseOsmElement } from "@/lib/normalize-osm";
import type { SignalRecord } from "@/lib/types";
import { SYNTH_ACQUIRED_AT } from "../fixtures/synthetic";

/** Independent haversine (R = 6371008.8 m, the mean radius Turf uses) to cross-check Turf. */
function haversine(a: [number, number], b: [number, number]) {
  const R = 6371008.8, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function pt(id: number, lat: number, lon: number): SignalRecord {
  const r = normaliseOsmElement({ type: "node", id, lat, lon, tags: { man_made: "tower", "tower:type": "communication" } }, SYNTH_ACQUIRED_AT);
  if (!r.ok) throw new Error(r.reason);
  return r.record;
}

describe("coordinate validation", () => {
  it.each([
    [12.8, 80.0, true], [90, 180, true], [-90, -180, true],
    [90.0001, 0, false], [0, 180.1, false], [NaN, 1, false], [1, Infinity, false], [0, 0, false],
  ])("lat %s lon %s -> %s", (lat, lon, ok) => expect(isValidLatLon(lat, lon)).toBe(ok));
  it("rejects non-numbers", () => {
    expect(isValidLatLon("12.8", 80)).toBe(false);
    expect(isValidLatLon(null, undefined)).toBe(false);
  });
});

describe("bbox filtering", () => {
  const box: [number, number, number, number] = [79.85, 12.55, 80.4, 13.35];
  it("includes edges and interior, excludes outside", () => {
    expect(inBBox(12.55, 79.85, box)).toBe(true);
    expect(inBBox(13.35, 80.4, box)).toBe(true);
    expect(inBBox(13.0, 80.2, box)).toBe(true);
    expect(inBBox(13.3501, 80.2, box)).toBe(false);
    expect(inBBox(13.0, 79.8499, box)).toBe(false);
  });
});

describe("distance", () => {
  it("matches an independent haversine within 1 mm", () => {
    const a = { lat: 13.0827, lon: 80.2707 }, b = { lat: 12.823, lon: 80.044 };
    expect(Math.abs(distanceMeters(a, b) - haversine([a.lon, a.lat], [b.lon, b.lat]))).toBeLessThan(0.001);
  });
  it("one degree of latitude is ~111.2 km", () => {
    expect(distanceMeters({ lat: 12, lon: 80 }, { lat: 13, lon: 80 })).toBeCloseTo(111_195, -1);
  });
  it("is zero for identical points and symmetric", () => {
    const a = { lat: 12.9, lon: 80.1 }, b = { lat: 12.95, lon: 80.18 };
    expect(distanceMeters(a, a)).toBe(0);
    expect(distanceMeters(a, b)).toBeCloseTo(distanceMeters(b, a), 6);
  });
  it("prefilter box always contains the circle", () => {
    const c = { lat: 12.9, lon: 80.1 };
    const [w, s, e, n] = radiusBBox(c, 5000);
    for (const [lat, lon] of [[s, c.lon], [n, c.lon], [c.lat, w], [c.lat, e]]) {
      expect(distanceMeters(c, { lat, lon })).toBeGreaterThan(5000);
    }
  });
});

describe("radius selection", () => {
  const centre = { lat: 12.9, lon: 80.1 };
  // 0.009 deg latitude ≈ 1000.75 m
  const near = pt(10, 12.909, 80.1);
  const far = pt(11, 12.92, 80.1);
  const same = pt(12, 12.9, 80.1);
  it("counts only records within the radius, nearest first", () => {
    const hits = recordsWithinRadius([far, near, same], centre, 1500);
    expect(hits.map((h) => h.record.id)).toEqual([same.id, near.id]);
    expect(hits[1].distanceM).toBeCloseTo(haversine([80.1, 12.9], [80.1, 12.909]), 3);
  });
  it("boundary is inclusive: exactly-at-radius record is counted, 1 cm less is not", () => {
    const d = distanceMeters(centre, near);
    expect(recordsWithinRadius([near], centre, d)).toHaveLength(1);
    expect(recordsWithinRadius([near], centre, d - 0.01)).toHaveLength(0);
  });
  it("radius 0 returns only co-located records", () => {
    expect(recordsWithinRadius([near, same], centre, 0).map((h) => h.record.id)).toEqual([same.id]);
  });
  it("empty input yields empty result", () => {
    expect(recordsWithinRadius([], centre, 10_000)).toEqual([]);
  });
  it("rejects invalid centre and negative radius", () => {
    expect(() => recordsWithinRadius([near], { lat: 100, lon: 0 }, 10)).toThrow();
    expect(() => recordsWithinRadius([near], centre, -1)).toThrow();
    expect(() => recordsWithinRadius([near], centre, NaN)).toThrow();
  });
});
