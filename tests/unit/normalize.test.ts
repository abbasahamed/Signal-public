import { describe, expect, it } from "vitest";
import { dedupeRecords } from "@/lib/dedupe";
import { fromFeature, toFeature } from "@/lib/geojson";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import { classifyOsm, normaliseOsmElement } from "@/lib/normalize-osm";
import { resolveOperator } from "@/lib/operators";
import { OCID_VALID, OCID_VALID_NO_UNIT, OSM_LIGHTING, OSM_MAST_WAY, OSM_TOWER, SYNTH_ACQUIRED_AT as AT } from "../fixtures/synthetic";

const ctx = { acquiredAt: AT };

describe("OpenCelliD row normalisation", () => {
  it("normalises a valid row", () => {
    const r = normaliseOcidRow(OCID_VALID, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.record).toMatchObject({
      id: "ocid:LTE:1-1-100-123456", lat: 12.823, lon: 80.044, recordType: "estimated_cell",
      mcc: 1, mnc: 1, radio: "LTE", cellId: 123456, areaCode: 100, unit: 7, observationCount: 12,
      sourceRangeMeters: 1500, firstSeenAt: "2020-09-13T12:26:40.000Z", lastUpdatedAt: "2023-11-14T22:13:20.000Z",
      uncertainty: { kind: "source_range_estimate", meters: 1500 },
      provenance: { source: "opencellid", licence: "CC-BY-SA-4.0", acquiredAt: AT },
    });
  });
  it("keeps missing optional fields as null", () => {
    const r = normaliseOcidRow(OCID_VALID_NO_UNIT, ctx);
    expect(r.ok && r.record.unit).toBeNull();
    expect(r.ok && r.record.name).toBeNull();
    expect(r.ok && r.record.infrastructureKind).toBeNull();
  });
  it("leaves unknown operators unresolved rather than guessing", () => {
    const r = normaliseOcidRow(OCID_VALID, ctx);
    expect(r.ok && r.record.networkOperator).toBeNull();
    expect(resolveOperator(404, 999)).toBeNull();
    expect(resolveOperator(null, 1)).toBeNull();
    expect(resolveOperator(1, 1, { "1-1": { operator: "Test Net", serviceArea: null, citation: "test" } })).toBe("Test Net");
  });
  it.each([
    ["", "column_count_1"],
    ["LTE,404,1,1,1", "column_count_5"],
    ["WIFI,404,1,1,1,,80,12,1,1,1,1,1,0", "unknown_radio"],
    ["LTE,404,1,1,1,,abc,12,1,1,1,1,1,0", "non_numeric_coordinate"],
    ["LTE,404,1,1,1,,80,95,1,1,1,1,1,0", "invalid_coordinate"],
    ["LTE,404,1,1,1,,0,0,1,1,1,1,1,0", "invalid_coordinate"],
    ["LTE,40x,1,1,1,,80,12,1,1,1,1,1,0", "invalid_mcc"],
    ["LTE,1000,1,1,1,,80,12,1,1,1,1,1,0", "invalid_mcc"], ["LTE,0,1,1,1,,80,12,1,1,1,1,1,0", "invalid_mcc"],
    ["LTE,404,-1,1,1,,80,12,1,1,1,1,1,0", "invalid_mnc"],
    ["LTE,404,1,,1,,80,12,1,1,1,1,1,0", "invalid_area"],
    ["LTE,404,1,1,1.5,,80,12,1,1,1,1,1,0", "invalid_cell"],
    ["LTE,404,1,1,1,,80,12,-5,1,1,1,1,0", "invalid_range"],
  ])("rejects malformed row %j (%s)", (row, reason) => {
    const r = normaliseOcidRow(row, ctx);
    expect(r).toEqual({ ok: false, reason });
  });
});

describe("OSM element normalisation", () => {
  it("normalises a tagged tower node", () => {
    const r = normaliseOsmElement(OSM_TOWER, AT);
    expect(r.ok && r.record).toMatchObject({
      id: "osm:node/1", recordType: "mapped_infrastructure", infrastructureKind: "communication_tower",
      mobilePhoneTagged: true, infrastructureOperator: "Synthetic Towers", radio: null, mcc: null, networkOperator: null,
      lastUpdatedAt: "2025-05-01T10:00:00.000Z",
      provenance: { sourceRef: "https://www.openstreetmap.org/node/1", licence: "ODbL-1.0" },
    });
  });
  it("uses way centre and marks centroid uncertainty; missing fields are null", () => {
    const r = normaliseOsmElement(OSM_MAST_WAY, AT);
    expect(r.ok && r.record.uncertainty.kind).toBe("polygon_centroid");
    expect(r.ok && r.record.infrastructureKind).toBe("communication_mast");
    expect(r.ok && r.record.mobilePhoneTagged).toBeNull();
    expect(r.ok && r.record.lastUpdatedAt).toBeNull();
    expect(r.ok && r.record.infrastructureOperator).toBeNull();
  });
  it("rejects non-telecom and malformed elements", () => {
    expect(normaliseOsmElement(OSM_LIGHTING, AT)).toEqual({ ok: false, reason: "not_telecom" });
    expect(normaliseOsmElement({ ...OSM_TOWER, lat: undefined }, AT)).toEqual({ ok: false, reason: "invalid_coordinate" });
    expect(normaliseOsmElement({ type: "area" as never, id: 1 }, AT)).toEqual({ ok: false, reason: "malformed_element" });
    expect(normaliseOsmElement(null as never, AT)).toEqual({ ok: false, reason: "malformed_element" });
  });
  it("classifies telecom facilities separately from radio structures", () => {
    expect(classifyOsm({ telecom: "exchange" })).toBe("telecom_facility");
    expect(classifyOsm({ "communication:mobile_phone": "yes" })).toBe("other_tagged");
    expect(classifyOsm({ man_made: "mast" })).toBeNull();
  });
});

describe("dedupe", () => {
  const a = normaliseOcidRow(OCID_VALID, ctx);
  const b = normaliseOcidRow(OCID_VALID_NO_UNIT, ctx);
  if (!a.ok || !b.ok) throw new Error("fixture");
  it("drops exact duplicates (ignoring acquisition time)", () => {
    const again = { ...a.record, provenance: { ...a.record.provenance, acquiredAt: "2026-02-02T00:00:00.000Z" } };
    const { records, stats } = dedupeRecords([a.record, b.record, again]);
    expect(records).toHaveLength(2);
    expect(stats).toEqual({ input: 3, output: 2, exactDuplicates: 1, conflictingDuplicates: 0 });
  });
  it("keeps co-located records with different ids (cells sharing a site)", () => {
    const sibling = { ...a.record, id: "ocid:LTE:1-1-100-123457", cellId: 123457 };
    expect(dedupeRecords([a.record, sibling]).records).toHaveLength(2);
  });
  it("resolves same-id conflicts to the most recently updated record", () => {
    const newer = { ...a.record, lastUpdatedAt: "2025-01-01T00:00:00.000Z", observationCount: 99 };
    const { records, stats } = dedupeRecords([a.record, newer]);
    expect(records[0].observationCount).toBe(99);
    expect(stats.conflictingDuplicates).toBe(1);
  });
});

describe("GeoJSON round trip", () => {
  it("is lossless", () => {
    const r = normaliseOsmElement(OSM_TOWER, AT);
    if (!r.ok) throw new Error();
    expect(fromFeature(toFeature(r.record))).toEqual(r.record);
  });
});

describe("OpenCelliD API cell adapter", () => {
  const base = { radio: "LTE", mcc: 1, mnc: 1, lac: 9, tac: 77, cellid: 5, lat: 12.81, lon: 80.03, range: 1000, samples: 1 };
  it("uses TAC for LTE, nulls placeholder samples and missing timestamps, keeps precision", async () => {
    const { normaliseOcidApiCell } = await import("@/lib/normalize-ocid");
    const r = normaliseOcidApiCell(base, { acquiredAt: AT, coordinatePrecisionDecimals: 2 });
    expect(r.ok && r.record).toMatchObject({ id: "ocid:LTE:1-1-77-5", areaCode: 77, observationCount: null, firstSeenAt: null, lastUpdatedAt: null, sourceRangeMeters: 1000,
      uncertainty: { coordinatePrecisionDecimals: 2 } });
    const g = normaliseOcidApiCell({ ...base, radio: "GSM", samples: 4 }, { acquiredAt: AT });
    expect(g.ok && g.record.areaCode).toBe(9);
    expect(g.ok && g.record.observationCount).toBe(4);
    expect(normaliseOcidApiCell(null as never, { acquiredAt: AT })).toEqual({ ok: false, reason: "malformed_element" });
  });
  it("resolves ITU-listed codes and leaves unlisted 405-869 unresolved", () => {
    expect(resolveOperator(404, 64)).toBe("BSNL");
    expect(resolveOperator(405, 20)).toBe("Reliance Communications Ltd/GSM");
    expect(resolveOperator(405, 869)).toBeNull();
  });
});
