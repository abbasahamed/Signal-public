import { DATA_STATES } from "../spatial-evidence";

/** The complete v1 storage contract. Unknown fields are rejected before cloning or rendering. */
type Check = (value: unknown) => boolean;

const text = (max = 10_000): Check => (v) => typeof v === "string" && v.length <= max;
const str = text();
const id = text(80);
const title = text(120);
const date: Check = (v) => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));
const nonnegative: Check = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const count: Check = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const positive: Check = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const boolean: Check = (v) => typeof v === "boolean";
const oneOf = (...values: (string | number | null)[]): Check => (v) => values.some((value) => value === v);
const nullable = (check: Check): Check => (v) => v === null || check(v);
const arr = (check: Check, max: number): Check => (v) => Array.isArray(v) && v.length <= max && Array.from(v).every(check);
const optional = (check: Check): Check => (v) => v === undefined || check(v);
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const shape = (fields: Record<string, Check>): Check => {
  const entries = Object.entries(fields);
  return (v) => obj(v) && Object.keys(v).every((k) => Object.hasOwn(fields, k))
    && entries.every(([k, check]) => check(Object.hasOwn(v, k) ? v[k] : undefined));
};

const counts: Check = (v) => obj(v) && Object.keys(v).length <= 256 && Object.entries(v).every(([k, val]) =>
  k.length <= 120 && !["__proto__", "prototype", "constructor"].includes(k) && count(val));
const scope = oneOf("inside", "partial", "outside");
const coordinate = (max: number): Check => (v) => typeof v === "number" && Math.abs(v) <= max;
const lat = coordinate(90), lon = coordinate(180);
const point = shape({ lat, lon });
const endpoint = text(200);
const detail = shape({ label: str, value: str });
const failure = nullable(shape({ kind: oneOf("offline", "provider", "timeout", "unsupported", "internal"), message: str }));
const finding = shape({
  id, severity: oneOf("significant", "notice", "insufficient", "clear"), observation: str,
  evidence: arr(detail, 40), explanation: str, action: str, limitation: str,
});

const rateSample = shape({ bytes: nonnegative, mbps: nonnegative, durationMs: nonnegative, transferBytes: nullable(nonnegative) });
const latencyFields = {
  idleLatencyMs: nullable(positive), downLoadedLatencyMs: nullable(positive), upLoadedLatencyMs: nullable(positive),
};
const throughput = shape({
  providerId: id, endpoint, startedAt: date, completedAt: nullable(date), durationMs: nullable(nonnegative),
  downloadMbps: nullable(nonnegative), uploadMbps: nullable(nonnegative), ...latencyFields,
  idleJitterMs: nullable(nonnegative), downLoadedJitterMs: nullable(nonnegative), upLoadedJitterMs: nullable(nonnegative),
  packetLoss: oneOf(null), samples: shape({
    download: arr(rateSample, 100), upload: arr(rateSample, 100),
    idleLatencyMs: arr(positive, 10_000), downLoadedLatencyMs: arr(positive, 10_000), upLoadedLatencyMs: arr(positive, 10_000),
  }),
  transferredBytes: shape({ download: nonnegative, upload: nonnegative }), partial: boolean, endedEarlyReason: nullable(str),
});
const session = shape({
  id, providerId: id, endpoint, startedAt: date, plannedDurationMs: positive, intervalMs: positive,
  timeoutMs: positive, elapsedMs: nonnegative, status: oneOf("running", "completed", "cancelled", "failed"), failure,
  samples: arr(shape({
    seq: count, scheduledAtMs: nonnegative, startedAtMs: nullable(nonnegative), durationMs: nullable(nonnegative),
    outcome: oneOf("ok", "timeout", "network", "http", "skipped"), status: nullable(count), hidden: boolean,
  }), 120),
  metrics: shape({
    slots: count, ok: count, failed: count, skipped: count, minMs: nullable(positive), medianMs: nullable(positive),
    p95Ms: nullable(positive), maxMs: nullable(positive), jitterMs: nullable(nonnegative), spikeThresholdMs: nullable(positive),
    spikeSeqs: arr(count, 120), failureRate: nullable(nonnegative),
  }),
  reliability: shape({ hiddenSlots: count, lateSlots: count, unreliable: boolean }),
});
const assessment = shape({
  id, activity: str, status: oneOf("suitable", "limitations", "insufficient"),
  evidence: arr(shape({ label: str, value: str, from: oneOf("connection test", "stability monitor") }), 40),
  requirements: arr(shape({ text: str, kind: oneOf("published", "heuristic"), source: nullable(shape({ name: str, url: str })) }), 40),
  limitations: arr(str, 40), recommendation: str,
});
const comparisonSide = shape({
  key: str, records: count, coordinates: count,
  radios: arr(shape({ radio: str, count, pct: nullable(nonnegative) }), 30),
});
const area = shape({
  spec: shape({ label: title, lat: nullable(lat), lon: nullable(lon), radiusM: positive }),
  areaKm2: nonnegative, records: count, coordinates: count, radios: counts, operators: counts, structures: count, structureScope: optional(scope), structureKinds: counts,
  scope: nullable(scope), scopeShare: nullable(nonnegative), perKm2InScope: nullable(nonnegative),
  edgeSensitive: shape({ inside: count, outside: count }), nearestM: nullable(nonnegative),
});
const intersection = shape({ both: count, onlyA: count, onlyB: count, union: count });
const evidenceItem = shape({ id, label: str, value: str, status: oneOf("available", "partial", "outside", "unknown"), note: optional(str) });
const attribution = { source: oneOf("opencellid", "openstreetmap"), name: str, licence: str, licenceUrl: str, attributionUrl: str, attribution: str };
const sourceMeta = shape({
  ...attribution, acquiredAt: nullable(date), snapshotAt: nullable(date), recordCount: count,
  scopeBbox: nullable((v) => Array.isArray(v) && v.length === 4 && lon(v[0]) && lat(v[1]) && lon(v[2]) && lat(v[3])),
  scopeDescription: nullable(str), precisionDecimals: nullable(count),
});
export const validSources = arr(sourceMeta, 12);

const base = { id, title, capturedAt: date, testData: boolean };
const evidenceShape = (kind: string, fields: Record<string, Check>) => shape({ ...base, kind: oneOf(kind), ...fields });
const checks: Record<string, Check> = {
  throughput: evidenceShape("throughput", { result: throughput, findings: arr(finding, 100) }),
  stability: evidenceShape("stability", { session, findings: arr(finding, 100) }),
  readiness: evidenceShape("readiness", { assessments: arr(assessment, 30), throughputAt: nullable(date), stabilityAt: nullable(date) }),
  scan: evidenceShape("scan", { centre: nullable(point), radiusM: positive, scope: nullable(scope), structureScope: optional(scope), records: count, coordinates: count, radios: counts, operators: counts, structures: count, filtersActive: boolean }),
  "network-compare": evidenceShape("network-compare", {
    a: comparisonSide, b: comparisonSide, shared: count, onlyA: count, onlyB: count,
    scope: shape({ kind: oneOf("study", "scan"), status: nullable(scope), centre: nullable(point), radiusM: nullable(positive) }),
  }),
  "location-compare": evidenceShape("location-compare", {
    a: area, b: area, distanceM: nonnegative, overlap: oneOf("separate", "overlapping", "contained", "identical"),
    sharedKm2: nonnegative, equalRadii: boolean, records: intersection, coordinates: intersection,
  }),
  route: evidenceShape("route", {
    waypoints: arr(point, 25), halfWidthM: positive, lengthM: nonnegative, records: count, coordinates: count, radios: counts, operators: counts,
    structures: count, structureScope: optional(scope), availability: scope, insideM: nonnegative, nearestM: nullable(nonnegative),
    segments: arr(shape({ index: count, startM: nonnegative, endM: nonnegative, records: count, coordinates: count,
      availability: scope, evidence: oneOf("records", "none", "partial", "outside"), nearestM: nullable(nonnegative) }), 100),
  }),
  density: evidenceShape("density", {
    source: optional(oneOf("openstreetmap")), size: oneOf(1, 2), filters: shape({ radio: str, operator: str }), records: count, cellsWithRecords: count, emptyInScope: count,
    cells: arr(shape({ id, centre: point, records: count, coordinates: count, coverage: scope }), 10_000), selected: nullable(id),
  }),
  "spatial-availability": evidenceShape("spatial-availability", {
    evidenceVersion: oneOf(1),
    datasets: arr((v) => shape({
      dataset: id, version: id, source: oneOf("openstreetmap", "opencellid"), licence: text(80),
      attribution: text(512), snapshotAt: nullable(date), precisionDecimals: nullable(count),
      state: oneOf(...DATA_STATES), count: nullable(count),
    })(v) && obj(v) && (v.state === "empty" ? v.count === 0 : v.state === "available" ? positive(v.count) : v.count === null), 32),
  }),
  dossier: evidenceShape("dossier", { dossier: shape({
    selection: str, sources: arr(shape({ ...attribution, items: arr(evidenceItem, 80) }), 12), connection: evidenceItem, generatedFor: str,
  }) }),
};

export const validEvidence: Check = (v) => obj(v) && typeof v.kind === "string" && Object.hasOwn(checks, v.kind) && checks[v.kind](v);
export const validPassportFields = shape({
  schema: oneOf("signal.passport"), version: oneOf(1), id, createdAt: date, title, summary: nullable(text(1_000)),
  declaredContext: nullable(text(300)), options: shape({
    excludeLocation: boolean, sections: shape({ summary: boolean, findings: boolean, limitations: boolean, methodology: boolean }),
  }),
  evidence: Array.isArray, sources: validSources, methodology: arr(str, 100), limitations: arr(str, 100),
});
