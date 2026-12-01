import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toFeatureCollection } from "@/lib/geojson";
import { sha256, validateLayer } from "@/lib/manifest";
import { normaliseOsmElement } from "@/lib/normalize-osm";
import type { DatasetManifest, ManifestLayer } from "@/lib/types";
import { OSM_TOWER, SYNTH_ACQUIRED_AT } from "../fixtures/synthetic";

const r = normaliseOsmElement(OSM_TOWER, SYNTH_ACQUIRED_AT);
if (!r.ok) throw new Error("fixture");
const text = JSON.stringify(toFeatureCollection([r.record]));
const layer: ManifestLayer = {
  id: "osm", file: "osm.geojson", source: "openstreetmap", recordType: "mapped_infrastructure", licence: "ODbL-1.0",
  attribution: { text: "t", url: "u", licenceUrl: "l" }, acquiredAt: SYNTH_ACQUIRED_AT, sourceSnapshotAt: null,
  recordCount: 1, dataBbox: null, sha256: sha256(text), bytes: Buffer.byteLength(text),
};
const manifest: DatasetManifest = { schemaVersion: 1, region: { id: "t", name: "t", bbox: [79.85, 12.55, 80.4, 13.35] }, generatedAt: "", layers: [layer], blocked: [] };

describe("manifest consistency (synthetic)", () => {
  it("passes for a consistent layer", () => expect(validateLayer(manifest, layer, text)).toEqual([]));
  it("detects count, hash and region mismatches", () => {
    expect(validateLayer(manifest, { ...layer, recordCount: 2 }, text).join()).toMatch(/recordCount/);
    expect(validateLayer(manifest, layer, text.replace("Synthetic", "Synthetik")).join()).toMatch(/sha256/);
    const outside = { ...manifest, region: { ...manifest.region, bbox: [0, 0, 1, 1] as [number, number, number, number] } };
    expect(validateLayer(outside, layer, text).join()).toMatch(/outside region/);
  });
});

// Validates the real generated dataset when present (skipped, and reported as skipped, otherwise).
const dir = join(import.meta.dirname, "../../public/data/chennai-chengalpattu");
const real = existsSync(join(dir, "manifest.json"));
describe.skipIf(!real)("generated regional dataset", () => {
  it("every layer matches its manifest entry", () => {
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as DatasetManifest;
    expect(m.schemaVersion).toBe(1);
    expect(m.layers.length + m.blocked.length).toBeGreaterThan(0);
    for (const l of m.layers) expect(validateLayer(m, l, readFileSync(join(dir, l.file), "utf8"))).toEqual([]);
  });
});
