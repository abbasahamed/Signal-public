import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import fixture from "../../public/data/india/manifest.json";
import { NATIONAL_CELLS, NATIONAL_OSM, REGIONAL_CELLS, nationalDensity, nationalLocationCompare, nationalNetworkCompare, nationalRoute, nationalScan } from "@/lib/national-analytics";
import { resolveNationalOperator } from "@/lib/national-operator";
import { parseNationalManifest, type NationalManifest, type SpatialPartition } from "@/lib/national-manifest";
import { boundsScopeStatus, scanRegionsStatus } from "@/lib/scope";
import { RegionalDataLoader, selectPartitions } from "@/lib/spatial-loader";
import { createPassport, forExport, parsePassport, snapScan, snapSpatialAvailability } from "@/lib/report/passport";
import { loadHistory, saveEntry, toEntry } from "@/lib/report/history";
import { distanceMeters } from "@/lib/geo";
import type { BBox } from "@/lib/types";

const source = () => parseNationalManifest(fixture);
const localFetch = vi.fn(async (url: string | URL | Request) =>
  new Response(new Uint8Array(readFileSync("public" + String(url)))));
const box: BBox = [68, 6.5, 97.5, 37.5];
const point = { lat: 12.82, lon: 80.04 };
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function sample() {
  const manifest = source();
  const osm = manifest.datasets[0];
  delete osm.overview;
  osm.coverage = [[79, 12, 80, 13], [80, 12, 81, 13]];
  osm.recordCount = 3;
  const row = (osmId: number, lon: number) => ({
    id: "osm:node/" + osmId, osmType: "node", osmId, lat: 12.8, lon, geometryType: "Point",
    kind: "communication_tower", operator: null, name: null, timestamp: null, version: null, changeset: null,
    mobilePhoneTag: null, manMadeTag: null, towerTypeTag: null, telecomTag: null,
  });
  const seam = row(2, 80);
  const data = new Map<string, Uint8Array<ArrayBuffer>>();
  osm.partitions = [[row(1, 79.997), seam], [seam, row(3, 80.003)]].map((rows, i) => {
    const raw = Buffer.from(JSON.stringify(rows)), bytes = gzipSync(raw);
    const file = "india/fixture/part-" + i + ".json.gz";
    data.set("/data/" + file, new Uint8Array(bytes));
    return { id: "part-" + i, region: "region-" + i, bounds: osm.coverage[i],
      format: "osm-points-gzip", bytes: bytes.length, decodedBytes: raw.length, recordCount: rows.length, sha256: hash(bytes), file } satisfies SpatialPartition;
  });
  return { manifest, data, fetcher: vi.fn(async (url: string | URL | Request, options?: RequestInit) => { void options; return new Response(data.get(String(url))); }) };
}

describe("India national spatial engine", () => {
  it("loads every real analytical shard exactly once and preserves 3,659 IDs and raw provenance", async () => {
    const manifest = source();
    const fetcher = vi.fn(localFetch.getMockImplementation()!);
    const loader = new RegionalDataLoader(manifest, fetcher);
    const dataset = manifest.datasets[0];
    expect(dataset.partitions).toHaveLength(97);
    const visual = dataset.visual!;
    expect(visual.bytes).toBe(1_223_289);
    expect(hash(readFileSync("public/data/" + visual.file))).toBe(visual.sha256);
    expect(loader.query(NATIONAL_OSM, [box], () => true).count).toBeNull();
    for (const region of loader.regions().filter((id) => id.startsWith("g2_"))) await loader.downloadRegion(region, NATIONAL_OSM);
    const full = loader.query(NATIONAL_OSM, [box], () => true);
    expect(full).toMatchObject({ state: "available", count: 3659 });
    expect(new Set(full.records.map((item) => item.record.id)).size).toBe(3659);
    expect(full.records.filter(({ record }) => record.infrastructureKind === "telecom_cable_or_line")).toHaveLength(5);
    expect(full.records.every(({ record, original }) => record.provenance.source === "openstreetmap" && record.id === original.id)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(97);
    await loader.downloadRegion(dataset.partitions[0].region);
    expect(fetcher).toHaveBeenCalledTimes(97);
    expect(loader.query(NATIONAL_CELLS, [box], () => true)).toMatchObject({ state: "unavailable", count: null });
  });

  it("selects a real bounded search footprint and independently checks legacy scope and records", async () => {
    const manifest = source();
    const loader = new RegionalDataLoader(manifest, localFetch);
    const osm = manifest.datasets[0];
    expect(selectPartitions(osm, [[80.01, 12.7, 80.1, 12.9]]).map((p) => p.id)).toEqual(["g2_12_80"]);
    expect(loader.query(NATIONAL_OSM, [[90.01, 7, 90.02, 7.01]], () => true)).toMatchObject({ state: "empty", count: 0 });
    expect(loader.query(NATIONAL_OSM, [[2, 3, 4, 5]], () => true)).toMatchObject({ state: "outside", count: null });
    expect(nationalScan(loader, point, 1_000, REGIONAL_CELLS).cells.state).toBe("not-loaded");
    await loader.downloadRegion("kattankulathur", REGIONAL_CELLS);
    const regional = manifest.datasets[1];
    expect(loader.query(REGIONAL_CELLS, regional.coverage, () => true)).toMatchObject({ state: "available", count: 1021 });
    expect(nationalScan(loader, point, 1_000, REGIONAL_CELLS).cells.count).toBeGreaterThan(0);
    expect(nationalNetworkCompare(loader, point, 1_000, "Airtel", "Jio", REGIONAL_CELLS).analysis).not.toBeNull();
    expect(nationalDensity(loader, regional.coverage[0], 1, REGIONAL_CELLS).grid).not.toBeNull();
    expect(nationalDensity(loader, regional.coverage[0], 1).grid).toBeNull();
  });

  it("accepts future national cellular GeoJSON gzip shards using original regional observations", async () => {
    const manifest = source();
    const cells = manifest.datasets[2];
    const original = JSON.parse(readFileSync("public/data/chennai-chengalpattu/ocid.geojson", "utf8")) as {
      features: { geometry: { coordinates: [number, number] } }[];
    };
    const underTest = new Map<string, Uint8Array<ArrayBuffer>>();
    cells.coverage = [[80.006, 12.786, 80.04, 12.854], [80.04, 12.786, 80.074, 12.854]];
    cells.completeness = "complete";
    cells.version = "local-verification";
    cells.recordCount = original.features.length;
    cells.acquiredAt = manifest.datasets[1].acquiredAt;
    cells.partitions = cells.coverage.map((bounds, i) => {
      const features = original.features.filter(({ geometry }) => i === 0 ? geometry.coordinates[0] < 80.04 : geometry.coordinates[0] >= 80.04);
      const raw = Buffer.from(JSON.stringify({ type: "FeatureCollection", features }));
      const gz = gzipSync(raw);
      const file = "india/test/cells-" + i + ".json.gz";
      underTest.set("/data/" + file, new Uint8Array(gz));
      return { id: "cells-" + i, region: "cells-" + i, bounds, file, sha256: hash(gz), bytes: gz.length,
        decodedBytes: raw.length, recordCount: features.length, format: "signal-geojson-gzip" };
    });
    const loader = new RegionalDataLoader(manifest, async (url) => new Response(underTest.get(String(url))));
    await loader.downloadRegion("cells-0");
    expect(nationalScan(loader, point, 1_000).cells.count).toBeNull();
    await loader.downloadRegion("cells-1");
    const expected = original.features.filter(({ geometry: { coordinates: [lon, lat] } }) =>
      distanceMeters(point, { lon, lat }) <= 1_000).length;
    expect(nationalScan(loader, point, 1_000).cells).toMatchObject({ state: "available", count: expected, scope: "inside" });
    expect(loader.query(NATIONAL_CELLS, cells.coverage, () => true).count).toBe(1021);
  });

  it("counts across a seam once, returns partial records without an exact count, and keeps source states independent", async () => {
    const { manifest, fetcher } = sample();
    const loader = new RegionalDataLoader(manifest, fetcher);
    const centre = { lat: 12.8, lon: 80 };
    expect(nationalScan(loader, centre, 500).structures.state).toBe("not-loaded");
    expect(fetcher).not.toHaveBeenCalled();
    await loader.downloadRegion("region-0");
    expect(nationalScan(loader, centre, 500).structures).toMatchObject({ state: "partial", count: null, records: expect.any(Array) });
    await loader.downloadRegion("region-1");
    const scan = nationalScan(loader, centre, 500);
    expect(scan.structures).toMatchObject({ state: "available", count: 3, scope: "inside" });
    expect(scan.cells).toMatchObject({ state: "unavailable", count: null });
    const path = [{ lat: 12.8, lon: 79.99 }, { lat: 12.8, lon: 80.01 }];
    expect(nationalRoute(loader, path, 400)).toMatchObject({ structures: { count: 3 }, cells: { count: null }, analysis: null });
    expect(nationalNetworkCompare(loader, centre, 500, "Jio", "Vi").analysis).toBeNull();
    expect(nationalLocationCompare(loader, { ...centre, radiusM: 500, label: "A" }, { ...centre, radiusM: 500, label: "B" }))
      .toMatchObject({ A: { structures: { count: 3 } }, analysis: null });
    for (const [url, options] of fetcher.mock.calls as unknown as [string, RequestInit][]) {
      expect(url).toMatch(/^\/data\/india\/fixture\/part-[01]\.json\.gz$/);
      expect(options).toMatchObject({ method: "GET", credentials: "same-origin", redirect: "error" });
      expect(options.headers).toBeUndefined();
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("distinguishes holes from shared edges for circles and rectangles", () => {
    const centre = { lat: 12.8, lon: 80 };
    const adjacent: BBox[] = [[79, 12, 80, 13], [80, 12, 81, 13]];
    expect(scanRegionsStatus(centre, 500, adjacent)).toBe("inside");
    expect(boundsScopeStatus([79.99, 12.7, 80.01, 12.9], adjacent)).toBe("inside");
    const separated: BBox[] = [adjacent[0], [80.001, 12, 81, 13]];
    expect(scanRegionsStatus(centre, 500, separated)).toBe("partial");
    expect(boundsScopeStatus([79.99, 12.7, 80.01, 12.9], separated)).toBe("partial");
  });

  it("rejects corrupted bytes and retries, evicts old data, and invalidates cache on dataset-version change", async () => {
    const { manifest, fetcher } = sample();
    const loader = new RegionalDataLoader(manifest, fetcher, 10_000, 1);
    fetcher.mockResolvedValueOnce(new Response("broken"));
    const west: BBox = [79.99, 12.7, 79.999, 12.9];
    await loader.downloadRegion("region-0");
    expect(loader.query(NATIONAL_OSM, [west], () => true)).toMatchObject({ state: "failed", count: null });
    await loader.downloadRegion("region-0");
    expect(loader.query(NATIONAL_OSM, [west], () => true).state).toBe("available");
    expect(fetcher.mock.calls[1][1]).toMatchObject({ cache: "reload" });
    await loader.downloadRegion("region-1");
    expect(loader.query(NATIONAL_OSM, [west], () => true).state).toBe("not-loaded");
    const next: NationalManifest = structuredClone(manifest);
    next.datasets[0].version = "v2";
    next.datasets[0].partitions[0].sha256 = "a".repeat(64);
    loader.replaceManifest(next);
    await loader.downloadRegion("region-0");
    expect(loader.query(NATIONAL_OSM, [west], () => true)).toMatchObject({ dataset: { version: "v2" }, state: "failed", count: null });
    expect(() => loader.replaceManifest({ ...manifest, schemaVersion: 2 })).toThrow(/Invalid national/);
  });

  it("discards an obsolete in-flight shard even if the response arrives after cancellation", async () => {
    const { manifest, data } = sample();
    let complete!: (response: Response) => void;
    const spy = vi.fn((...request: Parameters<typeof fetch>) => new Promise<Response>((resolve) => {
      expect(String(request[0])).toContain("/data/india/");
      complete = resolve;
    }));
    const loader = new RegionalDataLoader(manifest, spy);
    const task = loader.downloadRegion("region-0");
    const west: BBox = [79.99, 12.7, 79.999, 12.9];
    expect(loader.query(NATIONAL_OSM, [west], () => true).state).toBe("loading");
    loader.cancel();
    expect(spy.mock.calls[0][1]?.signal?.aborted).toBe(true);
    complete(new Response(data.get(String(spy.mock.calls[0][0]))));
    await task;
    expect(loader.query(NATIONAL_OSM, [west], () => true).state).toBe("not-loaded");
  });

  it("never reports an exact zero for a partial source and preserves old plus new evidence in Passport and History", () => {
    const { manifest, fetcher } = sample();
    manifest.datasets[0].completeness = "partial";
    manifest.datasets[0].recordCount = null;
    const loader = new RegionalDataLoader(manifest, fetcher);
    const analysis = nationalScan(loader, point, 1_000);
    expect(loader.query(NATIONAL_OSM, [[79.1, 12.1, 79.2, 12.2]], () => true).count).toBeNull();
    const now = new Date("2026-12-01T00:00:00Z");
    const legacy = snapScan({ centre: point, effectiveM: 1_000, scope: "inside", cells: [], structures: [], cellLocations: 0, filtersActive: false }, {}, { now, id: "legacy" });
    const national = snapSpatialAvailability([analysis.cells, analysis.structures], { now, id: "national" });
    const passport = createPassport({ title: "Study", evidence: [legacy, national], manifest: null, now, id: "passport" });
    expect(parsePassport(passport).ok).toBe(true);
    const json = JSON.stringify(forExport(passport, true));
    expect(json).not.toMatch(/80\.04|12\.82|part-1/);
    expect(json).toContain('"count":null');
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    expect(saveEntry(storage, toEntry(passport, now, "saved")).ok).toBe(true);
    expect(loadHistory(storage)).toMatchObject({ status: "ok", entries: [{ payload: { evidence: [legacy, national] } }] });
  });

  it("preserves observed brands, national directory evidence and ambiguous raw MNC assignments", () => {
    expect(resolveNationalOperator(405, 869)).toMatchObject({ label: "Jio", evidence: "directory" });
    expect(resolveNationalOperator(404, 84)).toMatchObject({ label: "Vodafone (Vi lineage)", evidence: "historical" });
    expect(resolveNationalOperator(405, 20)).toMatchObject({ label: "Reliance Communications (legacy)", evidence: "historical" });
    expect(resolveNationalOperator(405, 870)).toMatchObject({ label: "Jio", evidence: "directory" });
    expect(resolveNationalOperator(406, 99)).toMatchObject({ evidence: "unresolved", mcc: 406, mnc: 99 });
    expect(resolveNationalOperator(405, 12)).toMatchObject({ evidence: "unresolved", candidates: expect.arrayContaining([expect.objectContaining({ mncRaw: "012" }), expect.objectContaining({ mncRaw: "12" })]) });
    expect(resolveNationalOperator(405, 12, "012")).toMatchObject({ evidence: "historical", rawMnc: "012" });
  });
});
