import { fromFeature, type SignalFeature } from "./geojson";
import { inBBox, isValidLatLon } from "./geo";
import { NATIONAL_MANIFEST_URL, isCount, isObject, parseNationalManifest, type NationalManifest, type SpatialDataset, type SpatialPartition } from "./national-manifest";
import { boundsScopeStatus, intersectsBounds, pointInScope, type ScopeStatus } from "./scope";
import { RADIOS, type BBox, type SignalRecord } from "./types";

export type DatasetState = "unavailable" | "outside" | "not-loaded" | "loading" | "failed" | "empty" | "available" | "partial";
type PartitionState = "not-loaded" | "loading" | "failed" | "available";
export interface SpatialRecord {
  record: SignalRecord;
  /** The exact JSON row from the analytical artifact, including source-specific fields. */
  original: Readonly<Record<string, unknown>>;
}
export interface SpatialResult {
  dataset: SpatialDataset;
  state: DatasetState;
  scope: ScopeStatus;
  /** Exact hit count only when all required data is present and the query is inside scope. */
  count: number | null;
  records: SpatialRecord[];
  partitions: { id: string; state: PartitionState }[];
}
type Entry = { rows: SpatialRecord[]; bytes: number };
const DEFAULT_BYTES = 16 * 1024 * 1024;
const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const OSM_KINDS = ["communication_tower", "communication_mast", "telecom_facility", "other_tagged", "telecom_cable_or_line"] as const;
const nullableText = (x: unknown) => x === null || (typeof x === "string" && x.length <= 8_192);
const nullableCount = (x: unknown) => x === null || isCount(x);

async function readBounded(stream: ReadableStream<Uint8Array>, limit: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Resource byte limit exceeded");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function fetchBytes(fetcher: typeof fetch, path: string, limit: number, signal?: AbortSignal, reload = false) {
  const res = await fetcher(path, { method: "GET", credentials: "same-origin", redirect: "error", signal, cache: reload ? "reload" : "default" });
  if (!res.body) throw new Error("Missing response body");
  if (!res.ok || Number(res.headers.get("content-length")) > limit) {
    await res.body.cancel();
    throw new Error("Data request failed or exceeded its declared size");
  }
  return readBounded(res.body, limit, signal);
}

export async function loadNationalManifest(fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<NationalManifest> {
  const bytes = await fetchBytes(fetcher, NATIONAL_MANIFEST_URL, MAX_MANIFEST_BYTES, signal);
  return parseNationalManifest(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}

function parseOsm(row: unknown, dataset: SpatialDataset): SpatialRecord {
  if (!isObject(row) || (row.osmType !== "node" && row.osmType !== "way" && row.osmType !== "relation") ||
      !isCount(row.osmId) || row.osmId === 0 || row.id !== "osm:" + row.osmType + "/" + row.osmId ||
      typeof row.lat !== "number" || typeof row.lon !== "number" ||
      !OSM_KINDS.includes(row.kind as typeof OSM_KINDS[number]) || !nullableText(row.operator) ||
      !nullableText(row.name) || !nullableText(row.timestamp) || !nullableText(row.mobilePhoneTag) ||
      !nullableText(row.manMadeTag) || !nullableText(row.towerTypeTag) || !nullableText(row.telecomTag) ||
      !nullableCount(row.version) || !nullableCount(row.changeset) ||
      !["Point", "LineString", "Polygon", "MultiPolygon", "MultiLineString", "GeometryCollection"].includes(String(row.geometryType))) throw new Error("Invalid OSM analytical record");
  const record: SignalRecord = {
    id: String(row.id), lat: row.lat, lon: row.lon, recordType: "mapped_infrastructure",
    mcc: null, mnc: null, networkOperator: null, infrastructureOperator: row.operator as string | null,
    infrastructureKind: row.kind as SignalRecord["infrastructureKind"],
    mobilePhoneTagged: row.mobilePhoneTag === null ? null : row.mobilePhoneTag === "yes",
    radio: null, cellId: null, areaCode: null, unit: null, observationCount: null, sourceRangeMeters: null,
    firstSeenAt: null, lastUpdatedAt: row.timestamp as string | null, name: row.name as string | null,
    uncertainty: { kind: row.geometryType === "Point" ? "mapped_position" : "geometry_representative_point", meters: null, coordinatePrecisionDecimals: dataset.precisionDecimals },
    provenance: { source: dataset.source, sourceRef: "https://www.openstreetmap.org/" + row.osmType + "/" + row.osmId,
      licence: dataset.licence, acquiredAt: dataset.acquiredAt! },
  };
  return { record, original: row };
}

function parseSignal(row: unknown, dataset: SpatialDataset): SpatialRecord {
  if (!isObject(row) || row.type !== "Feature" || !isObject(row.geometry) || row.geometry.type !== "Point" ||
      !Array.isArray(row.geometry.coordinates) || row.geometry.coordinates.length !== 2 || !isObject(row.properties)) throw new Error("Invalid analytical feature");
  const p = row.properties;
  const cellular = dataset.source === "opencellid";
  const rawMnc = p.mncRaw;
  if (typeof p.id !== "string" || !p.id || p.id.length > 128 || p.source !== dataset.source || p.licence !== dataset.licence ||
      p.recordType !== (cellular ? "estimated_cell" : "mapped_infrastructure") ||
      !nullableText(p.networkOperator) || !nullableText(p.infrastructureOperator) || !nullableText(p.name) ||
      !nullableText(p.firstSeenAt) || !nullableText(p.lastUpdatedAt) ||
      ![p.mcc, p.mnc, p.areaCode, p.cellId, p.unit, p.observationCount, p.sourceRangeMeters, p.uncertaintyMeters, p.coordinatePrecisionDecimals].every(nullableCount) ||
      !(p.mobilePhoneTagged === null || typeof p.mobilePhoneTagged === "boolean") ||
      !(p.infrastructureKind === null || OSM_KINDS.includes(p.infrastructureKind as typeof OSM_KINDS[number])) ||
      !(rawMnc === undefined || (typeof rawMnc === "string" && /^\d{1,6}$/.test(rawMnc) && Number(rawMnc) === p.mnc)) ||
      !(p.radio === null || RADIOS.includes(p.radio as SignalRecord["radio"] & string)) ||
      !["source_range_estimate", "mapped_position", "geometry_representative_point", "polygon_centroid"].includes(String(p.uncertaintyKind)) ||
      (cellular && (p.radio === null || p.mcc === null || p.mnc === null || p.areaCode === null || p.cellId === null)) ||
      typeof p.sourceRef !== "string" || !p.sourceRef || typeof p.acquiredAt !== "string" || !Number.isFinite(Date.parse(p.acquiredAt))) {
    throw new Error("Invalid analytical provenance or record");
  }
  return { record: fromFeature(row as unknown as SignalFeature), original: row };
}

async function decode(bytes: Uint8Array<ArrayBuffer>, partition: SpatialPartition, dataset: SpatialDataset, signal: AbortSignal): Promise<Entry> {
  if (bytes.byteLength !== partition.bytes) throw new Error("Partition byte count mismatch");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("") !== partition.sha256) throw new Error("Partition checksum mismatch");
  const raw = partition.format.endsWith("-gzip")
    ? await readBounded(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), partition.decodedBytes, signal)
    : bytes;
  if (raw.byteLength !== partition.decodedBytes) throw new Error("Decoded byte count mismatch");
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  const osm = partition.format === "osm-points-gzip";
  const rows = osm ? value : isObject(value) && value.type === "FeatureCollection" ? value.features : null;
  if (!Array.isArray(rows) || rows.length !== partition.recordCount) throw new Error("Partition record count mismatch");
  const seen = new Set<string>();
  const records = rows.map((row: unknown) => {
    const item = osm ? parseOsm(row, dataset) : parseSignal(row, dataset);
    const { id, lat, lon } = item.record;
    if (!isValidLatLon(lat, lon) || !inBBox(lat, lon, partition.dataBounds ?? partition.bounds) || !pointInScope(item.record, dataset.coverage) || seen.has(id)) {
      throw new Error("Duplicate or out-of-scope partition record");
    }
    seen.add(id);
    return item;
  });
  return { rows: records, bytes: raw.byteLength };
}

/** Load one manifest-owned analytical asset with the same limits and provenance checks as the cache. */
export async function loadSpatialPartition(dataset: SpatialDataset, partition: SpatialPartition,
  signal: AbortSignal, fetcher: typeof fetch = fetch, maxDecodedBytes = DEFAULT_BYTES, reload = false) {
  if (partition.decodedBytes > maxDecodedBytes || partition.bytes > MAX_COMPRESSED_BYTES) throw new Error("Partition exceeds memory budget");
  const bytes = await fetchBytes(fetcher, "/data/" + partition.file, partition.bytes, signal, reload);
  const entry = await decode(bytes, partition, dataset, signal);
  signal.throwIfAborted();
  return entry;
}

export function selectPartitions(dataset: SpatialDataset, boxes: readonly BBox[]): SpatialPartition[] {
  return dataset.partitions.filter((part) => boxes.some((box) => intersectsBounds(part.dataBounds ?? part.bounds, box)));
}

export class RegionalDataLoader {
  private manifest: NationalManifest;
  private readonly cache = new Map<string, Entry>();
  private readonly failed = new Set<string>();
  private readonly pending = new Set<string>();
  private operation: AbortController | null = null;
  private cachedBytes = 0;

  constructor(manifest: unknown, private readonly fetcher: typeof fetch = fetch,
    private readonly maxDecodedBytes = DEFAULT_BYTES, private readonly maxPartitions = 128) {
    if (!Number.isSafeInteger(maxDecodedBytes) || maxDecodedBytes <= 0 || !Number.isSafeInteger(maxPartitions) || maxPartitions <= 0) {
      throw new Error("Invalid partition cache limits");
    }
    this.manifest = parseNationalManifest(manifest);
  }

  datasets(): readonly SpatialDataset[] { return this.manifest.datasets; }
  regions(): string[] { return [...new Set(this.manifest.datasets.flatMap((d) => d.partitions.map((p) => p.region)))].sort(); }
  cancel(): void {
    this.operation?.abort();
    this.operation = null;
    this.pending.clear();
  }

  replaceManifest(manifest: unknown): void {
    const next = parseNationalManifest(manifest);
    this.cancel();
    this.cache.clear();
    this.failed.clear();
    this.cachedBytes = 0;
    this.manifest = next;
  }

  /** Explicit UI entry point. The caller supplies a named region, never GPS, a viewport or range headers. */
  async downloadRegion(region: string, datasetId?: string): Promise<void> {
    const work = this.manifest.datasets.filter((d) => !datasetId || d.id === datasetId)
      .flatMap((dataset) => dataset.partitions.filter((p) => p.region === region).map((partition) => ({ dataset, partition })));
    if (!work.length) throw new Error("Unknown download region");
    this.cancel();
    const operation = new AbortController();
    this.operation = operation;
    for (const { dataset, partition } of work) {
      const key = this.key(dataset, partition);
      if (this.take(key)) continue;
      const retry = this.failed.delete(key);
      this.pending.add(key);
      try {
        const signal = AbortSignal.any([operation.signal, AbortSignal.timeout(30_000)]);
        const entry = await loadSpatialPartition(dataset, partition, signal, this.fetcher, this.maxDecodedBytes, retry);
        operation.signal.throwIfAborted();
        this.cache.set(key, entry);
        this.cachedBytes += entry.bytes;
        while (this.cache.size > this.maxPartitions || this.cachedBytes > this.maxDecodedBytes) {
          const oldest = this.cache.keys().next().value!;
          this.cachedBytes -= this.cache.get(oldest)!.bytes;
          this.cache.delete(oldest);
        }
      } catch {
        if (!operation.signal.aborted) this.failed.add(key);
      } finally {
        if (this.operation === operation) this.pending.delete(key);
      }
      if (operation.signal.aborted) return;
    }
    if (this.operation === operation) this.operation = null;
  }

  /** A synchronous cache-only query. Use the exact spatial predicate after coarse partition selection. */
  query(datasetId: string, boxes: readonly BBox[], accept: (record: SignalRecord) => boolean, scopeOverride?: ScopeStatus): SpatialResult {
    const dataset = this.manifest.datasets.find((d) => d.id === datasetId);
    if (!dataset) throw new Error("Unknown dataset");
    const statuses = boxes.map((box) => boundsScopeStatus(box, dataset.coverage));
    const scope = scopeOverride ?? (!statuses.length || statuses.every((s) => s === "outside") ? "outside" :
      statuses.every((s) => s === "inside") ? "inside" : "partial");
    const result: SpatialResult = { dataset, state: "unavailable", scope, count: null, records: [], partitions: [] };
    if (scope === "outside") return { ...result, state: "outside" };
    if (dataset.completeness === "unavailable") return result;
    const found = new Map<string, SpatialRecord>();
    let conflict = false;
    for (const partition of selectPartitions(dataset, boxes)) {
      const key = this.key(dataset, partition);
      const entry = this.take(key);
      const state = entry ? "available" : this.pending.has(key) ? "loading" : this.failed.has(key) ? "failed" : "not-loaded";
      result.partitions.push({ id: partition.id, state });
      for (const row of entry?.rows ?? []) {
        const current = found.get(row.record.id);
        if (!current) found.set(row.record.id, row);
        else if (JSON.stringify(current.original) !== JSON.stringify(row.original)) conflict = true;
      }
    }
    result.records = [...found.values()].filter((row) => accept(row.record)).sort((a, b) => a.record.id.localeCompare(b.record.id));
    const missing = new Set(result.partitions.filter((p) => p.state !== "available").map((p) => p.state));
    if (missing.size && !result.partitions.some((p) => p.state === "available")) {
      result.state = missing.has("failed") ? "failed" : missing.has("loading") ? "loading" : "not-loaded";
    } else if (conflict || missing.size || scope === "partial" || dataset.completeness === "partial") result.state = "partial";
    else { result.count = result.records.length; result.state = result.count ? "available" : "empty"; }
    return result;
  }

  private key(dataset: SpatialDataset, partition: SpatialPartition) { return dataset.id + "/" + dataset.version + "/" + partition.sha256 + "/" + partition.id; }
  private take(key: string): Entry | undefined {
    const item = this.cache.get(key);
    if (item) { this.cache.delete(key); this.cache.set(key, item); }
    return item;
  }
}
