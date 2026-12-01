import { describe, expect, it } from "vitest";
import { groupByCoordinate, groupsToGeoJSON } from "@/lib/aggregate";
import { classifyGeolocationError } from "@/lib/device-location";
import { bboxAreaKm2, CELLULAR_MIN_ZOOM, isCellularStudyInView, scanScopeStatus } from "@/lib/scope";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import type { BBox } from "@/lib/types";
import { SYNTH_ACQUIRED_AT as AT } from "../fixtures/synthetic";

const cell = (cid: number, lat: number, lon: number) => {
  const r = normaliseOcidRow(`GSM,1,1,1,${cid},,${lon},${lat},1000,,1,,,0`, { acquiredAt: AT, coordinatePrecisionDecimals: 2 });
  if (!r.ok) throw new Error(r.reason);
  return r.record;
};

describe("groupByCoordinate (synthetic)", () => {
  const recs = [cell(1, 12.81, 80.03), cell(2, 12.81, 80.03), cell(3, 12.82, 80.03), cell(4, 12.81, 80.03)];
  const groups = groupByCoordinate(recs);
  it("groups only identical reported coordinates and preserves every record", () => {
    expect(groups.map((g) => [g.key, g.records.length])).toEqual([["12.81,80.03", 3], ["12.82,80.03", 1]]);
    expect(groups.flatMap((g) => g.records).map((r) => r.cellId).sort()).toEqual([1, 2, 3, 4]);
  });
  it("never moves a position", () => {
    for (const g of groups) for (const r of g.records) expect([r.lat, r.lon]).toEqual([g.lat, g.lon]);
  });
  it("emits one point per group with its record count", () => {
    const fc = groupsToGeoJSON(groups);
    expect(fc.features.map((f) => f.properties!.count)).toEqual([3, 1]);
    expect(fc.features[0].geometry.coordinates).toEqual([80.03, 12.81]);
  });
  it("handles empty input", () => expect(groupByCoordinate([])).toEqual([]));
});

describe("scanScopeStatus", () => {
  const box: BBox = [80.0, 12.8, 80.1, 12.9]; // ~10.8 × 11.1 km
  it("inside when the whole circle fits", () => expect(scanScopeStatus({ lat: 12.85, lon: 80.05 }, 2000, box)).toBe("inside"));
  it("partial when crossing an edge", () => expect(scanScopeStatus({ lat: 12.85, lon: 80.05 }, 6000, box)).toBe("partial"));
  it("partial when centre is outside but circle reaches in", () => expect(scanScopeStatus({ lat: 12.85, lon: 80.11 }, 2000, box)).toBe("partial"));
  it("outside when the circle never reaches the box", () => expect(scanScopeStatus({ lat: 13.08, lon: 80.27 }, 5000, box)).toBe("outside"));
  it("area of a 0.068° box near 12.8°N is ~55 km²", () => expect(bboxAreaKm2([80.006, 12.786, 80.074, 12.854])).toBeCloseTo(55.5, 0));
});

describe("isCellularStudyInView & classifyGeolocationError", () => {
  const studyBox: BBox = [80.006, 12.786, 80.074, 12.854];
  it("keeps regional route active and restricts national view to study zoom/area", () => {
    expect(isCellularStudyInView(false, null, studyBox, null)).toBe(true);
    expect(isCellularStudyInView(true, { lat: 23, lon: 82.75, zoom: 3.8 }, studyBox, null)).toBe(false);
    expect(isCellularStudyInView(true, { lat: 19.076, lon: 72.877, zoom: 12 }, studyBox, null)).toBe(false);
    expect(isCellularStudyInView(true, { lat: 13.0827, lon: 80.2707, zoom: 11 }, studyBox, null)).toBe(false);
    expect(isCellularStudyInView(true, { lat: 12.82, lon: 80.04, zoom: CELLULAR_MIN_ZOOM - 1 }, studyBox, null)).toBe(false);
    expect(isCellularStudyInView(true, { lat: 12.82, lon: 80.04, zoom: CELLULAR_MIN_ZOOM }, studyBox, null)).toBe(true);
    expect(isCellularStudyInView(true, { lat: 23, lon: 82.75, zoom: 4 }, studyBox, { centre: { lat: 12.82, lon: 80.04 }, radiusM: 2000 })).toBe(true);
  });

  it("never reports timeout while permission prompt remains pending", () => {
    expect(classifyGeolocationError(3, "prompt", 10_000)).toBe("pending");
    expect(classifyGeolocationError(3, "granted", 10_000)).toBe("timeout");
    expect(classifyGeolocationError(3, null, 10_000)).toBe("timeout");
    expect(classifyGeolocationError(1, "prompt", 5_000)).toBe("denied");
    expect(classifyGeolocationError(2, "granted", 2_000)).toBe("unavailable");
  });
});
