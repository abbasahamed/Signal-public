/** Repackage the retained Phase 09.2 artifacts for browser use. No acquisition or external calls. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { parseNationalManifest, type SpatialDataset, type SpatialPartition } from "../src/lib/national-manifest";
import type { BBox, DatasetManifest } from "../src/lib/types";
import { PROCESSED, PUBLIC_DATA, ROOT } from "./common";

const prototype = join(ROOT, "data", "prototype");
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const index = json(join(PROCESSED, "india-osm-manifest.json")) as {
  schemaVersion: number;
  totalRecords: number;
  shards: { key: string; bbox: BBox; file: string; sha256: string; gzipBytes: number; rawBytes: number; recordCount: number }[];
  pmtiles: { file: string; bytes: number; sha256: string; numTileEntries: number };
};
const acquired = json(join(PROCESSED, "india-osm-acquire.json")) as {
  pbfMeta: { acquiredAt: string };
  pbfFileInfo: { data: { timestamp: { last: string } } };
};
const legacy = json(join(PUBLIC_DATA, "chennai-chengalpattu", "manifest.json")) as DatasetManifest;
const legacyCells = legacy.layers.find((layer) => layer.source === "opencellid");
if (index.schemaVersion !== 1 || !legacyCells?.scope) throw new Error("Unsupported local input manifests");
const envelope: BBox = [68, 6.5, 97.5, 37.5];
const sourceSnapshotAt = acquired.pbfFileInfo.data.timestamp.last;
const version = sha256(JSON.stringify({ index, sourceSnapshotAt })).slice(0, 16);
const versionDir = "india/osm/" + version;
const outputs = new Map<string, Uint8Array>();
function verify(file: string, expectedBytes: number, expectedDigest: string): string {
  if (!/^(?:shards-grid2\/g2_\d+_\d+\.json\.gz|india-osm-telecom\.pmtiles)$/.test(file)) throw new Error("Unexpected artifact path");
  const bytes = readFileSync(join(prototype, file));
  if (bytes.byteLength !== expectedBytes || sha256(bytes) !== expectedDigest) throw new Error("Artifact integrity check failed for " + file);
  const path = versionDir + "/" + file;
  outputs.set(path, bytes);
  return path;
}
const partitions = index.shards.map((shard): SpatialPartition => {
  const grid = /^g2_(\d+)_(\d+)$/.exec(shard.key);
  if (!grid) throw new Error("Unexpected grid key");
  const s = Number(grid[1]), w = Number(grid[2]);
  return { id: shard.key, region: shard.key, bounds: [w, s, w + 2, s + 2], dataBounds: shard.bbox,
    file: verify(shard.file, shard.gzipBytes, shard.sha256), sha256: shard.sha256, bytes: shard.gzipBytes,
    decodedBytes: shard.rawBytes, recordCount: shard.recordCount, format: "osm-points-gzip" };
});
const allOsm: unknown[] = partitions.flatMap((part) => {
  const value: unknown = JSON.parse(gunzipSync(outputs.get(part.file)!).toString("utf8"));
  if (!Array.isArray(value) || value.length !== part.recordCount) throw new Error("Invalid retained shard record count");
  return value;
});
if (allOsm.length !== index.totalRecords || new Set(allOsm.map((row) => (row as { id: string }).id)).size !== allOsm.length) {
  throw new Error("Overview does not preserve all unique OSM records");
}
const rawOverview = Buffer.from(JSON.stringify(allOsm));
const gzipOverview = gzipSync(rawOverview, { level: 6 });
const overviewFile = versionDir + "/india-osm-all.json.gz";
outputs.set(overviewFile, gzipOverview);
const overview: SpatialPartition = {
  id: "india-overview", region: "india", bounds: envelope, file: overviewFile,
  sha256: sha256(gzipOverview), bytes: gzipOverview.byteLength, decodedBytes: rawOverview.byteLength,
  recordCount: allOsm.length, format: "osm-points-gzip",
};
const legacyPath = "chennai-chengalpattu/" + legacyCells.file;
const legacyBytes = readFileSync(join(PUBLIC_DATA, legacyPath));
if (sha256(legacyBytes) !== legacyCells.sha256 || legacyBytes.byteLength !== legacyCells.bytes) throw new Error("Legacy cellular file integrity check failed");
const cellSource = { source: "opencellid", licence: legacyCells.licence, attribution: legacyCells.attribution } as const;
const datasets: SpatialDataset[] = [
  {
    id: "osm-india", source: "openstreetmap", version, coverage: [envelope], completeness: "complete",
    recordCount: index.totalRecords, partitions, overview, licence: "ODbL-1.0",
    attribution: { text: "© OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright", licenceUrl: "https://opendatacommons.org/licenses/odbl/1-0/" },
    acquiredAt: acquired.pbfMeta.acquiredAt, sourceSnapshotAt, precisionDecimals: null,
    scopeDescription: "Search envelope for the classified Geofabrik India extract. This rectangle is not a national boundary or survey footprint.",
    visual: { ...index.pmtiles, file: verify(index.pmtiles.file, index.pmtiles.bytes, index.pmtiles.sha256) },
  },
  {
    ...cellSource, id: "opencellid-kattankulathur", version: legacyCells.sha256.slice(0, 16),
    coverage: [legacyCells.scope.bbox], completeness: "complete", recordCount: legacyCells.recordCount,
    acquiredAt: legacyCells.acquiredAt, sourceSnapshotAt: legacyCells.sourceSnapshotAt,
    precisionDecimals: legacyCells.coordinatePrecisionDecimals ?? null, scopeDescription: legacyCells.scope.description,
    partitions: [{ id: "kattankulathur", region: "kattankulathur", bounds: legacyCells.scope.bbox,
      file: legacyPath, sha256: legacyCells.sha256, bytes: legacyCells.bytes, decodedBytes: legacyCells.bytes,
      recordCount: legacyCells.recordCount, format: "signal-geojson" }],
  },
  {
    ...cellSource, id: "opencellid-india", version: "pending", coverage: [envelope], completeness: "unavailable",
    recordCount: null, partitions: [], acquiredAt: null, sourceSnapshotAt: null, precisionDecimals: null,
    scopeDescription: "Nationwide OpenCelliD export pending after provider rate limit.",
  },
];
const manifest = parseNationalManifest({ schemaVersion: 1, id: "signal-india", datasets });
for (const [path, bytes] of outputs) {
  const output = join(PUBLIC_DATA, path);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, bytes);
}
writeFileSync(join(PUBLIC_DATA, "india", "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("Packaged " + partitions.length + " OSM shards and the separate visual PMTiles as " + version);
