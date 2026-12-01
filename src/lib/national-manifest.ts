import type { Attribution, BBox, SourceId } from "./types";

export const NATIONAL_MANIFEST_URL = "/data/india/manifest.json";
export const HEX_SHA256 = /^[a-f0-9]{64}$/;
export const DATASET_TOKEN = /^[a-z0-9][a-z0-9_-]{0,79}$/;
export const COMPLETENESS = ["complete", "partial", "unavailable"] as const;
export type Completeness = typeof COMPLETENESS[number];
export const FORMATS = ["osm-points-gzip", "signal-geojson", "signal-geojson-gzip"] as const;
export type PartitionFormat = typeof FORMATS[number];

interface FileSpec { file: string; sha256: string; bytes: number }
export interface SpatialPartition extends FileSpec {
  id: string;
  region: string;
  bounds: BBox;
  dataBounds?: BBox;
  decodedBytes: number;
  recordCount: number;
  format: PartitionFormat;
}
export interface SpatialDataset {
  id: string;
  source: SourceId;
  version: string;
  coverage: BBox[];
  completeness: Completeness;
  recordCount: number | null;
  partitions: SpatialPartition[];
  /** Optional whole-dataset bundle for small extracts, independent of the partition catalog. */
  overview?: SpatialPartition;
  acquiredAt: string | null;
  sourceSnapshotAt: string | null;
  precisionDecimals: number | null;
  licence: string;
  attribution: Attribution;
  scopeDescription: string;
  visual?: FileSpec & { numTileEntries: number };
}
export interface NationalManifest {
  schemaVersion: 1;
  id: "signal-india";
  datasets: SpatialDataset[];
}

export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export const isToken = (v: unknown): v is string => typeof v === "string" && DATASET_TOKEN.test(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 512;
const instant = (v: unknown) => v === null || (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)));
const https = (v: unknown) => typeof v === "string" && /^https:\/\/[^/\s]+(?:\/[^\s]*)?$/.test(v);
const validBounds = (v: unknown): v is BBox => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) &&
  v[0] >= -180 && v[2] <= 180 && v[1] >= -90 && v[3] <= 90 && v[0] <= v[2] && v[1] <= v[3];
const isBBox = (v: unknown): v is BBox => validBounds(v) && v[0] < v[2] && v[1] < v[3];
// Paths are immutable manifest-owned resources under /data. Reject query, traversal and encoded paths.
const file = (v: unknown): v is FileSpec => isObject(v) && typeof v.file === "string" &&
  /^(?:[a-z0-9_-]+\/)+[a-z0-9_-]+(?:\.[a-z]+)+$/.test(v.file) &&
  typeof v.sha256 === "string" && HEX_SHA256.test(v.sha256) && isCount(v.bytes) && v.bytes > 0;
const partition = (v: unknown): v is SpatialPartition => isObject(v) && file(v) && isToken(v.id) && isToken(v.region) &&
  isBBox(v.bounds) && (v.dataBounds === undefined || (validBounds(v.dataBounds) &&
    v.dataBounds[0] >= v.bounds[0] && v.dataBounds[2] <= v.bounds[2] &&
    v.dataBounds[1] >= v.bounds[1] && v.dataBounds[3] <= v.bounds[3])) && isCount(v.recordCount) && isCount(v.decodedBytes) && v.decodedBytes > 0 &&
  FORMATS.includes(v.format as PartitionFormat);

function dataset(v: unknown): v is SpatialDataset {
  if (!isObject(v) || !isToken(v.id) || !isToken(v.version) ||
    (v.source !== "openstreetmap" && v.source !== "opencellid") || !COMPLETENESS.includes(v.completeness as Completeness) ||
    !Array.isArray(v.coverage) || !v.coverage.length || !v.coverage.every(isBBox) ||
    !Array.isArray(v.partitions) || v.partitions.length > 5_000 || !v.partitions.every(partition) ||
    !instant(v.acquiredAt) || !instant(v.sourceSnapshotAt) ||
    !(v.precisionDecimals === null || (isCount(v.precisionDecimals) && v.precisionDecimals <= 12)) ||
    !text(v.licence) || !text(v.scopeDescription) || !isObject(v.attribution) ||
    !text(v.attribution.text) || !https(v.attribution.url) || !https(v.attribution.licenceUrl) ||
    (v.visual !== undefined && (!isObject(v.visual) || !file(v.visual) || !v.visual.file.endsWith(".pmtiles") || !isCount(v.visual.numTileEntries)))) return false;
  if (v.overview !== undefined && (!partition(v.overview) || v.overview.recordCount !== v.recordCount || v.source !== "openstreetmap")) return false;
  if (new Set(v.partitions.map((p) => p.id)).size !== v.partitions.length ||
      new Set(v.partitions.map((p) => p.file)).size !== v.partitions.length ||
      (v.source === "opencellid" && v.partitions.some((p) => p.format === "osm-points-gzip"))) return false;
  if (v.completeness === "unavailable") return v.recordCount === null && v.partitions.length === 0 && v.visual === undefined && v.overview === undefined;
  if (v.acquiredAt === null) return false;
  if (v.completeness === "partial") return v.recordCount === null;
  return isCount(v.recordCount) && v.recordCount <= v.partitions.reduce((sum, p) => sum + p.recordCount, 0);
}

export function parseNationalManifest(v: unknown): NationalManifest {
  if (!isObject(v) || v.schemaVersion !== 1 || v.id !== "signal-india" || !Array.isArray(v.datasets) ||
      !v.datasets.length || v.datasets.length > 32 || !v.datasets.every(dataset) ||
      new Set(v.datasets.map((d) => d.id)).size !== v.datasets.length) throw new Error("Invalid national dataset manifest");
  return structuredClone(v) as unknown as NationalManifest;
}
