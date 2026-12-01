/**
 * Connectivity Passport (Phase 06): versioned, typed report contract built from immutable evidence snapshots.
 * Snapshots are deep copies taken when evidence is added, so later changes to filters, sessions or the map
 * never alter a draft or a saved report. See docs/REPORT_SCHEMA.md.
 */
import type { Finding } from "../diagnostics/doctor";
import type { ActivityAssessment, MeasurementResult, StabilitySession } from "../diagnostics/types";
import type { EvidenceDossier } from "../evidence";
import type { AreaResult, LocationComparison } from "../location-compare";
import type { RouteAnalysis, LatLon } from "../route";
import { describeSpatialResult } from "../spatial-evidence";
import type { SpatialResult } from "../spatial-loader";
import type { ScopeStatus } from "../scope";
import type { BBox, DatasetManifest } from "../types";
import { validEvidence, validPassportFields } from "./validation";

export const PASSPORT_SCHEMA = "signal.passport";
export const PASSPORT_VERSION = 1;
export const LIMITS = { maxEvidence: 30, maxTitle: 120, maxText: 1_000 } as const;

type Counts = Record<string, number>;
interface Base<K extends string> { id: string; kind: K; title: string; capturedAt: string; testData: boolean }
export type ThroughputSnap = Base<"throughput"> & { result: MeasurementResult; findings: Finding[] };
export type StabilitySnap = Base<"stability"> & { session: StabilitySession; findings: Finding[] };
export type ReadinessSnap = Base<"readiness"> & { assessments: ActivityAssessment[]; throughputAt: string | null; stabilityAt: string | null };
export type ScanSnap = Base<"scan"> & { centre: LatLon | null; radiusM: number; scope: ScopeStatus | null; structureScope?: ScopeStatus; records: number; coordinates: number; radios: Counts; operators: Counts; structures: number; filtersActive: boolean };
export type NetworkCompareSnap = Base<"network-compare"> & {
  a: { key: string; records: number; coordinates: number; radios: { radio: string; count: number; pct: number | null }[] };
  b: { key: string; records: number; coordinates: number; radios: { radio: string; count: number; pct: number | null }[] };
  shared: number; onlyA: number; onlyB: number;
  scope: { kind: "study" | "scan"; status: ScopeStatus | null; centre: LatLon | null; radiusM: number | null };
};
export type AreaSnap = Omit<AreaResult, "cellIds" | "spec"> & { spec: { label: string; lat: number | null; lon: number | null; radiusM: number } };
export type LocationCompareSnap = Base<"location-compare"> & Omit<LocationComparison, "a" | "b" | "locations"> & { a: AreaSnap; b: AreaSnap };
export type RouteSnap = Base<"route"> & {
  waypoints: LatLon[]; halfWidthM: number; lengthM: number; records: number; coordinates: number; radios: Counts; operators: Counts;
  structures: number; structureScope?: ScopeStatus; availability: RouteAnalysis["availability"]; insideM: number; nearestM: number | null;
  segments: { index: number; startM: number; endM: number; records: number; coordinates: number; availability: string; evidence: string; nearestM: number | null }[];
};
export type DensitySnap = Base<"density"> & {
  source?: "openstreetmap"; size: 1 | 2; filters: { radio: string; operator: string }; records: number; cellsWithRecords: number; emptyInScope: number;
  cells: { id: string; centre: LatLon; records: number; coordinates: number; coverage: string }[]; selected: string | null;
};
export type DossierSnap = Base<"dossier"> & { dossier: EvidenceDossier };
export type SpatialSnap = Base<"spatial-availability"> & { evidenceVersion: 1; datasets: ReturnType<typeof describeSpatialResult>[] };
export type EvidenceSnapshot = SpatialSnap | ThroughputSnap | StabilitySnap | ReadinessSnap | ScanSnap | NetworkCompareSnap | LocationCompareSnap | RouteSnap | DensitySnap | DossierSnap;
export type EvidenceKind = EvidenceSnapshot["kind"];
export const KINDS: EvidenceKind[] = ["throughput", "stability", "readiness", "scan", "network-compare", "location-compare", "route", "density", "dossier", "spatial-availability"];

export interface SourceMeta {
  source: string; name: string; licence: string; licenceUrl: string; attribution: string; attributionUrl: string;
  acquiredAt: string | null; snapshotAt: string | null; recordCount: number; scopeBbox: BBox | null; scopeDescription: string | null; precisionDecimals: number | null;
}
export interface Passport {
  schema: typeof PASSPORT_SCHEMA;
  version: typeof PASSPORT_VERSION;
  id: string;
  createdAt: string;
  title: string;
  summary: string | null;
  /** Free text the user typed, e.g. where measurements were taken. Shown as user-declared, never verified. */
  declaredContext: string | null;
  options: { excludeLocation: boolean; sections: { summary: boolean; findings: boolean; limitations: boolean; methodology: boolean } };
  evidence: EvidenceSnapshot[];
  sources: SourceMeta[];
  methodology: string[];
  limitations: string[];
}

/* ---------- helpers ---------- */
export const cleanText = (s: string | null | undefined, max: number = LIMITS.maxText): string | null => {
  if (s === null || s === undefined) return null;
  const t = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
  return t ? t : null;
};
export const cleanTitle = (s: string, fallback = "Connectivity Passport") => cleanText(s, LIMITS.maxTitle)?.replace(/\s+/g, " ") ?? fallback;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export function deepFreeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x as object)) deepFreeze(v); }
  return x;
}
export const newId = (rand: () => string = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2))) => rand();
export const hasLocation = (e: EvidenceSnapshot): boolean =>
  (e.kind === "scan" && e.centre !== null) || (e.kind === "route" && e.waypoints.length > 0) || (e.kind === "density" && e.selected !== null) ||
  (e.kind === "location-compare" && (e.a.spec.lat !== null || e.b.spec.lat !== null)) || (e.kind === "network-compare" && e.scope.centre !== null);
/** User-defined labels that a shared file would reveal. */
export const hasLabels = (e: EvidenceSnapshot) => e.kind === "location-compare" && (e.a.spec.label !== "A" || e.b.spec.label !== "B");

/* ---------- snapshot builders (deep copies; no live references) ---------- */
type Meta = { now: Date; id?: string; title?: string };
const base = <K extends string>(kind: K, title: string, m: Meta, testData = false) => ({ id: m.id ?? newId(), kind, title: cleanTitle(m.title ?? title), capturedAt: m.now.toISOString(), testData });
const isFixture = (providerId: string) => providerId === "mock";

export const snapThroughput = (result: MeasurementResult, findings: Finding[], m: Meta): ThroughputSnap =>
  deepFreeze({ ...base("throughput", "Connection test", m, isFixture(result.providerId)), result: clone(result), findings: clone(findings) });
export const snapStability = (session: StabilitySession, findings: Finding[], m: Meta): StabilitySnap =>
  deepFreeze({ ...base("stability", "Stability session", m, isFixture(session.providerId)), session: clone(session), findings: clone(findings) });
export const snapReadiness = (assessments: ActivityAssessment[], src: { throughput: MeasurementResult | null; stability: StabilitySession | null }, m: Meta): ReadinessSnap =>
  deepFreeze({ ...base("readiness", "Activity readiness", m, (src.throughput ? isFixture(src.throughput.providerId) : false) || (src.stability ? isFixture(src.stability.providerId) : false)),
    assessments: clone(assessments), throughputAt: src.throughput?.startedAt ?? null, stabilityAt: src.stability?.startedAt ?? null });
export function snapScan(s: { centre: LatLon | null; effectiveM: number; scope: ScopeStatus | null; structureScope?: ScopeStatus | null; cells: { record: { lat: number; lon: number; radio: string | null } }[]; cellLocations: number; structures: unknown[]; filtersActive: boolean }, operators: Counts, m: Meta): ScanSnap {
  const radios: Counts = {};
  for (const h of s.cells) { const k = h.record.radio ?? "unknown"; radios[k] = (radios[k] ?? 0) + 1; }
  return deepFreeze({ ...base("scan", `Area Scan, ${s.effectiveM / 1000} km`, m), centre: s.centre ? { ...s.centre } : null, radiusM: s.effectiveM, scope: s.scope, ...(s.structureScope ? { structureScope: s.structureScope } : {}), records: s.cells.length, coordinates: s.cellLocations,
    radios, operators: { ...operators }, structures: s.structures.length, filtersActive: s.filtersActive });
}
export function snapNetworkCompare(c: { a: NetworkCompareSnap["a"] & object; b: NetworkCompareSnap["b"] & object; shared: number; onlyA: number; onlyB: number; scope: NetworkCompareSnap["scope"] }, m: Meta): NetworkCompareSnap {
  const side = (x: NetworkCompareSnap["a"]) => ({ key: x.key, records: x.records, coordinates: x.coordinates, radios: clone(x.radios) });
  return deepFreeze({ ...base("network-compare", `${c.a.key} vs ${c.b.key}`, m), a: side(c.a), b: side(c.b), shared: c.shared, onlyA: c.onlyA, onlyB: c.onlyB,
    scope: { kind: c.scope.kind, status: c.scope.status, centre: c.scope.centre ? { ...c.scope.centre } : null, radiusM: c.scope.radiusM } });
}
export function snapLocationCompare(c: LocationComparison, m: Meta): LocationCompareSnap {
  const area = (r: AreaResult): AreaSnap => { const { cellIds: _ids, spec, ...rest } = clone(r); void _ids; return { ...rest, spec: { label: spec.label, lat: spec.lat, lon: spec.lon, radiusM: spec.radiusM } }; };
  const { locations: _l, a, b, ...rest } = clone(c); void _l;
  return deepFreeze({ ...base("location-compare", `${c.a.spec.label} vs ${c.b.spec.label}`, m), ...rest, a: area(a), b: area(b) });
}
export const snapRoute = (waypoints: LatLon[], a: RouteAnalysis, m: Meta): RouteSnap => deepFreeze({
  ...base("route", `Route, ${(a.lengthM / 1000).toFixed(2)} km`, m), waypoints: clone(waypoints), halfWidthM: a.halfWidthM, lengthM: a.lengthM, records: a.records, coordinates: a.coordinates,
  radios: { ...a.radios }, operators: { ...a.operators }, structures: a.structures.length, ...(a.structureScope ? { structureScope: a.structureScope } : {}), availability: a.availability, insideM: a.insideM, nearestM: a.nearestM,
  segments: a.segments.map((s) => ({ index: s.index, startM: s.startM, endM: s.endM, records: s.records, coordinates: s.coordinates, availability: s.availability, evidence: s.evidence, nearestM: s.nearestM })),
});
export const snapDensity = (d: Omit<DensitySnap, keyof Base<"density">>, m: Meta): DensitySnap => deepFreeze({ ...base("density", d.source === "openstreetmap" ? "Mapped telecom density" : `Recorded-cell density, ${d.size === 1 ? "0.01°" : "0.02°"} grid`, m), ...clone(d) });
export const snapDossier = (d: EvidenceDossier, m: Meta): DossierSnap => deepFreeze({ ...base("dossier", `Data confidence: ${d.selection}`, m), dossier: clone(d) });

/** Snapshot only exact counts, source metadata and availability. Query geometry and partition identifiers stay local. */
export const snapSpatialAvailability = (results: readonly SpatialResult[], m: Meta): SpatialSnap =>
  deepFreeze({ ...base("spatial-availability", "India spatial data", m), evidenceVersion: 1, datasets: results.map(describeSpatialResult) });

/* ---------- passport ---------- */
export const METHODOLOGY = [
  "Connection tests: Cloudflare’s open-source engine against the configured endpoint; throughput is the 90th percentile of qualifying requests; latency is HTTP time to first byte, not ICMP ping. Packet loss is not measured.",
  "Stability Monitor: one empty HTTP request per second on a monotonic clock, 2 s timeout, no overlapping requests. Failed requests are not packet loss.",
  "Geography: great-circle distances (R = 6,371,008.8 m); inclusive radius and corridor tests; records counted once per area or segment.",
  "Records are crowdsourced OpenCelliD cells at 0.01°-rounded positions and OpenStreetMap structures, counted separately.",
];
export const LIMITATIONS = [
  "Cell records are logical cells, not towers, and show where measurements were reported — not coverage, signal strength or quality.",
  "Positions are rounded to 0.01° (up to ~780 m off). Records were collected only inside the study area; elsewhere the data is missing, not the network.",
  "Completeness is unknown: being inside the study area does not mean every cell or tower is recorded.",
  "Operator brands carry an evidence class (official assignment, directory match or historical lineage); none confirms who operates a recorded cell today.",
  "A connection measurement describes this device’s connection at that time and endpoint. It is never linked to a selected place unless the user declares it, and such a declaration is not verified.",
];

export function sourcesFrom(manifest: DatasetManifest | null): SourceMeta[] {
  return (manifest?.layers ?? []).map((l) => ({
    source: l.source, name: l.source === "opencellid" ? "OpenCelliD" : "OpenStreetMap", licence: l.licence, licenceUrl: l.attribution.licenceUrl,
    attribution: l.attribution.text, attributionUrl: l.attribution.url, acquiredAt: l.acquiredAt || null, snapshotAt: l.sourceSnapshotAt ?? null,
    recordCount: l.recordCount, scopeBbox: l.scope?.bbox ?? null, scopeDescription: l.scope?.description ?? null, precisionDecimals: l.coordinatePrecisionDecimals ?? null,
  }));
}

export function createPassport(input: {
  title: string; summary?: string | null; declaredContext?: string | null; evidence: EvidenceSnapshot[]; manifest: DatasetManifest | null;
  excludeLocation?: boolean; sections?: Partial<Passport["options"]["sections"]>; now: Date; id?: string;
}): Passport {
  if (input.evidence.length > LIMITS.maxEvidence) throw new Error(`A report holds at most ${LIMITS.maxEvidence} evidence items`);
  const p: Passport = {
    schema: PASSPORT_SCHEMA, version: PASSPORT_VERSION, id: input.id ?? newId(), createdAt: input.now.toISOString(), title: cleanTitle(input.title),
    summary: cleanText(input.summary), declaredContext: cleanText(input.declaredContext, 300),
    options: { excludeLocation: !!input.excludeLocation, sections: { summary: true, findings: true, limitations: true, methodology: true, ...input.sections } },
    evidence: clone(input.evidence), sources: sourcesFrom(input.manifest), methodology: [...METHODOLOGY], limitations: [...LIMITATIONS],
  };
  return deepFreeze(input.excludeLocation ? withoutLocation(p) : p);
}

/* ---------- privacy ---------- */
const SENSITIVE = /^(ip|ipaddress|clientip|cf-?meta.*|token|apikey|api_key|secret|password|credential.*|authorization|cookie|devicelocation|me)$/i;
/** Recursively drops keys that could carry credentials, IPs or provider location metadata. */
export function stripSensitive<T>(x: T): T {
  if (Array.isArray(x)) return x.map(stripSensitive) as T;
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).filter(([k]) => !SENSITIVE.test(k)).map(([k, v]) => [k, stripSensitive(v)])) as T;
  return x;
}
/** Removes user-selected coordinates and location labels. Dataset positions (public, rounded) are kept. */
export function withoutLocation(p: Passport): Passport {
  const ev = clone(p.evidence).map((e): EvidenceSnapshot => {
    switch (e.kind) {
      case "throughput": return { ...e, title: "Connection test" };
      case "stability": return { ...e, title: "Stability session" };
      case "readiness": return { ...e, title: "Activity readiness" };
      case "scan": return { ...e, centre: null, title: "Area Scan" };
      case "route": return { ...e, title: "Route analysis", waypoints: [] };
      case "density": return { ...e, title: e.source === "openstreetmap" ? "Mapped telecom density" : "Recorded-cell density", selected: null };
      case "network-compare": return { ...e, title: "Network comparison", scope: { ...e.scope, centre: null } };
      case "location-compare": return { ...e, title: "Area A vs Area B", a: { ...e.a, spec: { ...e.a.spec, lat: null, lon: null, label: "A" } }, b: { ...e.b, spec: { ...e.b.spec, lat: null, lon: null, label: "B" } } };
      case "spatial-availability": return { ...e, title: "India spatial data" };
      case "dossier": return { ...e, title: "Data confidence", dossier: { ...e.dossier, selection: "Selected area" } };
    }
  });
  return { ...p, title: "Connectivity Passport", summary: null, declaredContext: null, evidence: ev, options: { ...p.options, excludeLocation: true } };
}

export const forExport = (p: Passport, excludeLocation: boolean): Passport =>
  stripSensitive(excludeLocation || p.options.excludeLocation ? withoutLocation(p) : clone(p));

/* ---------- validation (stored or imported reports) ---------- */
export type ParseResult = { ok: true; passport: Passport } | { ok: false; error: "not_object" | "wrong_schema" | "unsupported_version" | "invalid_fields" | "invalid_evidence" };
export function parsePassport(x: unknown): ParseResult {
  if (!x || typeof x !== "object" || Array.isArray(x)) return { ok: false, error: "not_object" };
  const raw = x as Record<string, unknown>;
  if (raw.schema !== PASSPORT_SCHEMA) return { ok: false, error: "wrong_schema" };
  if (raw.version !== PASSPORT_VERSION) return { ok: false, error: "unsupported_version" };
  if (!validPassportFields(raw)) return { ok: false, error: "invalid_fields" };
  if (!Array.isArray(raw.evidence) || raw.evidence.length > LIMITS.maxEvidence || !Array.from(raw.evidence).every(validEvidence)) return { ok: false, error: "invalid_evidence" };
  const p = raw as unknown as Passport;
  return { ok: true, passport: deepFreeze(forExport(p, false)) };
}
export const parseEvidence = (x: unknown): EvidenceSnapshot | null =>
  validEvidence(x) ? deepFreeze(stripSensitive(clone(x as EvidenceSnapshot))) : null;
