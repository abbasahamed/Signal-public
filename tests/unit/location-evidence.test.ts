import { describe, expect, it } from "vitest";
import { inspectEvidence, type Selection } from "@/lib/evidence";
import {
  analyseArea, circleAreaKm2, clampRadius, cleanLabel, compareLocations, lensAreaKm2, parseArea, serializeArea, shareInsideBBox, type AreaSpec,
} from "@/lib/location-compare";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import type { BBox, DatasetManifest, SignalRecord } from "@/lib/types";
import { parseUrlState, serializeUrlState } from "@/lib/url-state";
import { SYNTH_ACQUIRED_AT as AT } from "../fixtures/synthetic";

/** SYNTHETIC records only. */
const Rm = 6371008.8, rad = Math.PI / 180;
const hav = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * Rm * Math.asin(Math.sqrt(h));
};
let cid = 0;
const cell = (radio: string, mnc: number, lat: number, lon: number, extra = ""): SignalRecord => {
  const r = normaliseOcidRow(`${radio},1,${mnc},1,${++cid},,${lon},${lat},1000,${extra},1,,,0`, { acquiredAt: AT, coordinatePrecisionDecimals: 2 });
  if (!r.ok) throw new Error(r.reason);
  return r.record;
};
const op = (r: SignalRecord) => r.networkOperator ?? `Unresolved ${r.mcc}-${r.mnc}`;
const SCOPE: BBox = [80.006, 12.786, 80.074, 12.854];
const cells = [
  cell("LTE", 1, 12.82, 80.04), cell("GSM", 1, 12.82, 80.04), cell("UMTS", 2, 12.82, 80.05),
  cell("LTE", 2, 12.83, 80.06), cell("LTE", 3, 12.85, 80.07), cell("GSM", 3, 12.9, 80.2),
];
const area = (lat: number, lon: number, radiusM = 2000, label = "A"): AreaSpec => ({ lat, lon, radiusM, label });

describe("area geometry", () => {
  it("geodesic circle area matches πr² for small radii (< 0.01%)", () => {
    expect(circleAreaKm2(1000) / (Math.PI * 1)).toBeCloseTo(1, 4);
    expect(circleAreaKm2(5000)).toBeCloseTo(Math.PI * 25, 2);
  });
  it("lens area: separate, identical, contained, half-overlap", () => {
    expect(lensAreaKm2(1000, 1000, 2000)).toBe(0);
    expect(lensAreaKm2(1000, 1000, 0)).toBeCloseTo(circleAreaKm2(1000), 6);
    expect(lensAreaKm2(2000, 500, 100)).toBeCloseTo(circleAreaKm2(500), 6);
    // equal circles at d = r: 2r²(π/3 − √3/4)
    expect(lensAreaKm2(1000, 1000, 1000)).toBeCloseTo(2 * (Math.PI / 3 - Math.sqrt(3) / 4), 6);
  });
  it("share of a circle inside the collection bbox", () => {
    expect(shareInsideBBox({ lat: 12.82, lon: 80.04 }, 1000, SCOPE)).toBe(1);
    expect(shareInsideBBox({ lat: 12.95, lon: 80.3 }, 1000, SCOPE)).toBe(0);
    expect(shareInsideBBox({ lat: 12.82, lon: 80.074 }, 1000, SCOPE)).toBeCloseTo(0.5, 1); // centre on the east edge
  });
});

describe("area analysis", () => {
  it("counts records, coordinates and distributions against an independent haversine filter", () => {
    const a = analyseArea(area(12.82, 80.045, 1500), cells, [], SCOPE, op);
    const expected = cells.filter((c) => hav(c, { lat: 12.82, lon: 80.045 }) <= 1500);
    expect(a.records).toBe(expected.length);
    expect(a.coordinates).toBe(2);
    expect(a.radios).toEqual({ LTE: 1, GSM: 1, UMTS: 1 });
    expect(a.scope).toBe("inside");
    expect(a.scopeShare).toBe(1);
    expect(a.perKm2InScope).toBeCloseTo(3 / circleAreaKm2(1500), 1);
  });
  it("empty and outside areas", () => {
    const out = analyseArea(area(12.95, 80.3, 1000), cells, [], SCOPE, op);
    expect(out).toMatchObject({ records: 0, coordinates: 0, scope: "outside", scopeShare: 0, perKm2InScope: null });
    const empty = analyseArea(area(12.80, 80.06, 1000), cells, [], SCOPE, op);
    expect(empty.records).toBe(0);
    expect(empty.scope).toBe("inside");
  });
  it("edge-sensitive records sit within the rounding distance of the boundary", () => {
    const a = analyseArea(area(12.82, 80.04, 1000), cells, [], SCOPE, op); // 12.82,80.05 is ~1.08 km away
    expect(a.edgeSensitive).toEqual({ inside: 0, outside: 1 });
    const b = analyseArea(area(12.82, 80.045, 1000), cells, [], SCOPE, op); // both 12.82 coordinates ~0.54 km from centre
    expect(b.edgeSensitive.inside).toBe(3);
  });
});

describe("location comparison", () => {
  it("identical areas share every record; nothing is double counted", () => {
    const c = compareLocations(area(12.82, 80.045, 1500), area(12.82, 80.045, 1500, "B"), cells, [], SCOPE, op);
    expect(c.overlap).toBe("identical");
    expect(c.records).toEqual({ both: 3, onlyA: 0, onlyB: 0, union: 3 });
    expect(c.locations.every((l) => l.kind === "shared")).toBe(true);
  });
  it("overlapping areas: shared and exclusive records and coordinates", () => {
    const c = compareLocations(area(12.82, 80.04, 1000), area(12.825, 80.055, 1500, "B"), cells, [], SCOPE, op);
    expect(c.overlap).toBe("overlapping");
    expect(c.equalRadii).toBe(false);
    const inA = cells.filter((r) => hav(r, { lat: 12.82, lon: 80.04 }) <= 1000).map((r) => r.id);
    const inB = cells.filter((r) => hav(r, { lat: 12.825, lon: 80.055 }) <= 1500).map((r) => r.id);
    const both = inA.filter((x) => inB.includes(x)).length;
    expect(c.records).toEqual({ both, onlyA: inA.length - both, onlyB: inB.length - both, union: inA.length + inB.length - both });
    expect(c.sharedKm2).toBeGreaterThan(0);
  });
  it("separate equal-radius areas", () => {
    const c = compareLocations(area(12.82, 80.04, 1000), area(12.85, 80.07, 1000, "B"), cells, [], SCOPE, op);
    expect(c).toMatchObject({ overlap: "separate", sharedKm2: 0, equalRadii: true });
    expect(c.records.both).toBe(0);
  });
  it("partial dataset area", () => {
    const c = compareLocations(area(12.82, 80.04, 1000), area(12.82, 80.074, 1000, "B"), cells, [], SCOPE, op);
    expect(c.b.scope).toBe("partial");
    expect(c.b.scopeShare!).toBeGreaterThan(0.4);
    expect(c.b.scopeShare!).toBeLessThan(0.6);
  });
});

describe("validation and links", () => {
  it("radius clamp and label cleaning", () => {
    expect(clampRadius(300, true)).toBe(1000);
    expect(clampRadius(300, false)).toBe(300);
    expect(clampRadius(1e6, false)).toBe(10_000);
    expect(cleanLabel("  Home   office ", "A")).toBe("Home office");
    expect(cleanLabel("<script>", "A")).toBe("A");
    expect(cleanLabel("x".repeat(80), "A")).toHaveLength(40);
  });
  it("round-trips Location Compare state and rejects hostile or out-of-range input", () => {
    const a = { lat: 12.82, lon: 80.04, radiusM: 2000, label: "Campus" }, b = { lat: 12.84, lon: 80.06, radiusM: 2000, label: "B" };
    const q = serializeUrlState({ workspace: "compare", cm: "loc", la: a, lb: b });
    expect(q).not.toContain("nb=");
    expect(parseUrlState(q).state).toMatchObject({ workspace: "compare", cm: "loc", la: a, lb: b });
    expect(parseArea(serializeArea(a), "Campus", "A")).toEqual(a);
    for (const bad of ["12.8,80", "91,80,2000", "12.8,80,50", "12.8,80,99999", "12.8,80.123456,2000", "12.8,80,2000,1", "0,0,2000"]) expect(parseArea(bad, null, "A")).toBeNull();
    const r = parseUrlState("?w=compare&cm=x&la=12.8,80,50&na=%3Cb%3E&lb=12.8,80.05,2000");
    expect(r.rejected.sort()).toEqual(["cm", "la", "na"]);
    expect(r.state.lb).toMatchObject({ label: "B" });
  });
  it("a Location Compare link carries only the two chosen areas, never a view or device location", () => {
    const q = serializeUrlState({ workspace: "compare", cm: "loc", la: { lat: 12.82, lon: 80.04, radiusM: 2000, label: "A" } });
    expect(q).not.toMatch(/at=|scan=/);
  });
});

describe("evidence inspector", () => {
  const manifest: DatasetManifest = {
    schemaVersion: 1, region: { id: "r", name: "R", bbox: [79.85, 12.55, 80.4, 13.35] }, generatedAt: AT, blocked: [],
    layers: [
      { id: "ocid", file: "o", source: "opencellid", recordType: "estimated_cell", licence: "CC-BY-SA-4.0", attribution: { text: "OCID", url: "https://opencellid.org", licenceUrl: "https://cc" },
        acquiredAt: "2026-11-30T16:48:33Z", sourceSnapshotAt: null, recordCount: 6, dataBbox: null, sha256: "", bytes: 0, scope: { description: "Study", bbox: SCOPE }, coordinatePrecisionDecimals: 2 },
      { id: "osm", file: "s", source: "openstreetmap", recordType: "mapped_infrastructure", licence: "ODbL-1.0", attribution: { text: "OSM", url: "https://osm", licenceUrl: "https://odbl" },
        acquiredAt: "2026-11-30T16:29:23Z", sourceSnapshotAt: "2026-07-24T11:04:51Z", recordCount: 0, dataBbox: null, sha256: "", bytes: 0 },
    ],
  };
  const sel = (p: Partial<Selection>): Selection => ({ label: "A", scope: "inside", scopeShare: 1, inRegion: true, cells: cells.slice(0, 3), structures: [], ...p });
  const SRC = ["opencellid", "openstreetmap"] as const;
  const item = (d: ReturnType<typeof inspectEvidence>, src: number, id: string) => d.sources.find((s) => s.source === SRC[src])!.items.find((i) => i.id === id)!;
  const NOW = new Date("2026-12-01T00:00:00Z");

  it("reports measurable facts with statuses and never a score", () => {
    const d = inspectEvidence(manifest, sel({}), NOW);
    expect(item(d, 0, "records").value).toBe("3");
    expect(item(d, 0, "coordinates").value).toBe("2");
    expect(item(d, 0, "intersection")).toMatchObject({ value: "Entirely inside", status: "available" });
    expect(item(d, 0, "completeness")).toMatchObject({ status: "unknown", value: "Not measured" });
    expect(item(d, 0, "precision").value).toContain("0.01°");
    expect(item(d, 0, "timestamps")).toMatchObject({ value: "Not provided", status: "unknown" });
    expect(item(d, 0, "operators").status).toBe("unknown"); // synthetic MCC 001 never resolves
    expect(item(d, 1, "snapshot").value).toBe("2026-07-24 (129 days old)");
    expect(d.connection).toMatchObject({ status: "unknown", value: "Not measured for this location" });
    expect(JSON.stringify(d)).not.toMatch(/\d+\s*%\s*(confiden|reliab)|score|rating/i);
  });
  it("partial and outside selections", () => {
    expect(item(inspectEvidence(manifest, sel({ scope: "partial", scopeShare: 0.42 }), NOW), 0, "intersection")).toMatchObject({ status: "partial", value: "Partly inside (about 42% of the area)" });
    const out = inspectEvidence(manifest, sel({ scope: "outside", scopeShare: 0, cells: [], inRegion: false }), NOW);
    expect(item(out, 0, "intersection").status).toBe("outside");
    expect(item(out, 0, "records").status).toBe("outside");
    expect(item(out, 1, "scope").status).toBe("outside");
  });
  it("missing source metadata degrades to unknown, not to an invented value", () => {
    const bare: DatasetManifest = { ...manifest, layers: [{ ...manifest.layers[0], acquiredAt: "", coordinatePrecisionDecimals: null, scope: null }] };
    const d = inspectEvidence(bare, sel({ scope: null, scopeShare: null }), NOW);
    expect(d.sources.map((x) => x.source)).toEqual(["opencellid", "operator-identity"]); // no OSM layer in this manifest
    expect(item(d, 0, "acquired").status).toBe("unknown");
    expect(item(d, 0, "precision")).toMatchObject({ status: "unknown", value: "Not stated" });
    expect(inspectEvidence(null, sel({}), NOW).sources).toEqual([]);
  });
  it("partially available attributes are reported as partial", () => {
    const mixed = [cell("LTE", 1, 12.82, 80.04, "5"), cell("LTE", 1, 12.82, 80.04)]; // one has a measurement count
    const d = inspectEvidence(manifest, sel({ cells: mixed }), NOW);
    expect(item(d, 0, "observations")).toMatchObject({ status: "partial", value: "1 of 2" });
  });
});
