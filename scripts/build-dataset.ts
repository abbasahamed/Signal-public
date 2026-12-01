/**
 * Normalise → validate → dedupe → region-filter → emit GeoJSON + manifest + validation report.
 * Inputs: newest raw files under data/raw/. Outputs: public/data/<region>/ and data/processed/.
 */
import { createReadStream, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { dedupeRecords, type DedupeStats } from "../src/lib/dedupe";
import { boundsOf, countBy, inBBox } from "../src/lib/geo";
import { toFeatureCollection } from "../src/lib/geojson";
import { sha256, validateLayer } from "../src/lib/manifest";
import { normaliseOcidApiCell, normaliseOcidRow, type OcidApiCell } from "../src/lib/normalize-ocid";
import { normaliseOsmElement, type OverpassElement } from "../src/lib/normalize-osm";
import { CHENNAI_CHENGALPATTU as R } from "../src/lib/regions";
import type { BlockedLayer, DatasetManifest, ManifestLayer, SignalRecord } from "../src/lib/types";
import { PROCESSED, PUBLIC_DATA, RAW, ensureDir } from "./common";

const OSM_ATTR = { text: "© OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright", licenceUrl: "https://opendatacommons.org/licenses/odbl/1-0/" };
const OCID_ATTR = { text: "Cell data from OpenCelliD, licensed under CC BY-SA 4.0. Changes: filtered to region, normalised to Signal schema v1, ITU E.212 assignee names added.", url: "https://opencellid.org", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };

interface LayerReport {
  rawFile: string;
  rawRows: number;
  rejected: Record<string, number>;
  normalised: number;
  outsideRegion: number;
  dedupe: DedupeStats;
  final: number;
  stats: Record<string, unknown>;
}

function missingCounts(records: SignalRecord[]): Record<string, number> {
  const fields = ["mcc", "mnc", "networkOperator", "infrastructureOperator", "infrastructureKind", "mobilePhoneTagged", "radio", "cellId", "areaCode", "unit", "observationCount", "sourceRangeMeters", "firstSeenAt", "lastUpdatedAt", "name"] as const;
  return Object.fromEntries(fields.map((f) => [f, records.filter((r) => r[f] === null).length]));
}

function finish(records: SignalRecord[], rejected: Record<string, number>, rawRows: number, rawFile: string, extraStats: (r: SignalRecord[]) => Record<string, unknown>): { records: SignalRecord[]; report: LayerReport } {
  const inRegion = records.filter((r) => inBBox(r.lat, r.lon, R.bbox));
  const { records: out, stats } = dedupeRecords(inRegion);
  out.sort((a, b) => a.id.localeCompare(b.id));
  const times = out.map((r) => r.lastUpdatedAt).filter((t): t is string => !!t).sort();
  return {
    records: out,
    report: {
      rawFile: rawFile.replace(RAW, "data/raw"),
      rawRows, rejected, normalised: records.length, outsideRegion: records.length - inRegion.length, dedupe: stats, final: out.length,
      stats: {
        dataBbox: boundsOf(out),
        uniqueIds: new Set(out.map((r) => r.id)).size,
        uniqueCoordinates: new Set(out.map((r) => `${r.lat},${r.lon}`)).size,
        lastUpdated: { min: times[0] ?? null, max: times.at(-1) ?? null },
        missing: missingCounts(out),
        ...extraStats(out),
      },
    },
  };
}

function buildOsm(): { records: SignalRecord[]; report: LayerReport; acquiredAt: string; snapshot: string | null } | null {
  const dataFile = readdirSync(join(RAW, "osm")).filter((f) => f.startsWith(R.id) && f.endsWith(".json") && !f.endsWith(".meta.json")).sort().at(-1);
  if (!dataFile) return null;
  const path = join(RAW, "osm", dataFile);
  const meta = JSON.parse(readFileSync(path.replace(/\.json$/, ".meta.json"), "utf8"));
  const body = JSON.parse(readFileSync(path, "utf8")) as { elements: OverpassElement[] };
  const rejected: Record<string, number> = {};
  const recs: SignalRecord[] = [];
  for (const el of body.elements) {
    const r = normaliseOsmElement(el, meta.acquiredAt);
    if (r.ok) recs.push(r.record); else rejected[r.reason] = (rejected[r.reason] ?? 0) + 1;
  }
  const res = finish(recs, rejected, body.elements.length, path, (rs) => ({
    infrastructureKind: countBy(rs, (r) => r.infrastructureKind),
    elementType: countBy(rs, (r) => r.provenance.sourceRef.split("/").at(-2) ?? null),
    mobilePhoneTagged: countBy(rs, (r) => (r.mobilePhoneTagged === null ? null : String(r.mobilePhoneTagged))),
    infrastructureOperator: countBy(rs, (r) => r.infrastructureOperator),
  }));
  return { ...res, acquiredAt: meta.acquiredAt, snapshot: meta.osmBase };
}

const ocidStats = (rs: SignalRecord[]) => {
  const obs = rs.map((r) => r.observationCount).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const q = (p: number) => obs[Math.min(obs.length - 1, Math.floor(p * obs.length))] ?? null;
  return {
    radio: countBy(rs, (r) => r.radio),
    mccMnc: countBy(rs, (r) => `${r.mcc}-${r.mnc}`),
    networkOperator: countBy(rs, (r) => r.networkOperator),
    networkOperatorResolved: rs.filter((r) => r.networkOperator).length,
    uniqueSites: "not derivable: cells ≠ towers",
    rangeMeters: countBy(rs, (r) => (r.sourceRangeMeters === null ? null : String(r.sourceRangeMeters))),
    observationCount: { known: obs.length, min: obs[0] ?? null, p50: q(0.5), p90: q(0.9), max: obs.at(-1) ?? null },
    coordinateDecimals: countBy(rs, (r) => String(Math.max(...[r.lat, r.lon].map((v) => (String(v).split(".")[1] ?? "").length)))),
  };
};

type OcidBuild = { records: SignalRecord[]; report: LayerReport; acquiredAt: string; scope: ManifestLayer["scope"]; precision: number | null };

/** API study-area acquisitions (data/raw/opencellid-api). */
function buildOcidApi(): OcidBuild | null {
  const dir = join(RAW, "opencellid-api");
  if (!existsSync(dir)) return null;
  const f = readdirSync(dir).filter((x) => x.startsWith("study-") && x.endsWith(".json")).sort().at(-1);
  if (!f) return null;
  const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as { summary: { acquiredAt: string; incompleteBoxes: number; studyArea: { lat0: number; lat1: number; lon0: number; lon1: number; half: number } }; cells: OcidApiCell[] };
  if (raw.summary.incompleteBoxes) throw new Error(`${f}: ${raw.summary.incompleteBoxes} incomplete boxes — re-acquire`);
  const rejected: Record<string, number> = {};
  const recs: SignalRecord[] = [];
  for (const c of raw.cells) {
    const r = normaliseOcidApiCell(c, { acquiredAt: raw.summary.acquiredAt, coordinatePrecisionDecimals: 2 });
    if (r.ok) recs.push(r.record); else rejected[r.reason] = (rejected[r.reason] ?? 0) + 1;
  }
  const a = raw.summary.studyArea;
  const bbox: [number, number, number, number] = [a.lon0 - a.half, a.lat0 - a.half, a.lon1 + a.half, a.lat1 + a.half];
  return { ...finish(recs, rejected, raw.cells.length, join(dir, f), ocidStats), acquiredAt: raw.summary.acquiredAt, precision: 2,
    scope: { description: "OpenCelliD API study area around Kattankulathur (complete per-box against getInAreaSize). Not region-wide.", bbox } };
}

async function buildOcid(): Promise<OcidBuild | null> {
  const dir = join(RAW, "opencellid");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".csv.gz")) : [];
  if (!files.length) return buildOcidApi();
  // newest file per MCC
  const newest = new Map<string, string>();
  for (const f of files.sort()) newest.set(f.split("-")[1], f);
  const rejected: Record<string, number> = {};
  const recs: SignalRecord[] = [];
  let rawRows = 0, acquiredAt = "";
  for (const f of newest.values()) {
    const meta = JSON.parse(readFileSync(join(dir, `${f}.meta.json`), "utf8"));
    acquiredAt = meta.acquiredAt > acquiredAt ? meta.acquiredAt : acquiredAt;
    const rl = createInterface({ input: createReadStream(join(dir, f)).pipe(createGunzip()) });
    for await (const line of rl) {
      if (!line.trim() || line.startsWith("radio,")) continue; // header line, if present
      rawRows++;
      const r = normaliseOcidRow(line, { acquiredAt: meta.acquiredAt, coordinatePrecisionDecimals: null });
      if (r.ok) recs.push(r.record); else rejected[r.reason] = (rejected[r.reason] ?? 0) + 1;
    }
  }
  const res = finish(recs, rejected, rawRows, join(dir, [...newest.values()].join("+")), ocidStats);
  return { ...res, acquiredAt, scope: null, precision: null };
}

const outDir = ensureDir(join(PUBLIC_DATA, R.id));
ensureDir(PROCESSED);
const layers: ManifestLayer[] = [];
const blocked: BlockedLayer[] = [];
const reports: Record<string, LayerReport> = {};

function emit(id: string, source: ManifestLayer["source"], recordType: ManifestLayer["recordType"], licence: string, attribution: ManifestLayer["attribution"], records: SignalRecord[], acquiredAt: string, snapshot: string | null, extra: Pick<ManifestLayer, "scope" | "coordinatePrecisionDecimals"> = {}) {
  const text = JSON.stringify(toFeatureCollection(records));
  writeFileSync(join(outDir, `${id}.geojson`), text);
  layers.push({ id, file: `${id}.geojson`, source, recordType, licence, attribution, acquiredAt, sourceSnapshotAt: snapshot, recordCount: records.length, dataBbox: boundsOf(records), sha256: sha256(text), bytes: Buffer.byteLength(text), ...extra });
}

const ocid = await buildOcid();
if (ocid) {
  emit("ocid", "opencellid", "estimated_cell", "CC-BY-SA-4.0", OCID_ATTR, ocid.records, ocid.acquiredAt, null, { scope: ocid.scope, coordinatePrecisionDecimals: ocid.precision });
  reports.ocid = ocid.report;
} else {
  if (existsSync(join(outDir, "ocid.geojson"))) rmSync(join(outDir, "ocid.geojson"));
  blocked.push({ source: "opencellid", reason: "No OpenCelliD export acquired: OPENCELLID_API_KEY not configured, and the public CC BY-SA mirror (Source Cooperative, 2024-06-15) contains 0 cells in this region.", unblock: "Set OPENCELLID_API_KEY in .env.local, then run `npm run data:acquire:ocid && npm run data:build`." });
}
const osm = buildOsm();
if (osm) {
  emit("osm", "openstreetmap", "mapped_infrastructure", "ODbL-1.0", OSM_ATTR, osm.records, osm.acquiredAt, osm.snapshot);
  reports.osm = osm.report;
} else {
  blocked.push({ source: "openstreetmap", reason: "No Overpass extract present in data/raw/osm.", unblock: "Run `npm run data:acquire:osm`." });
}

const manifest: DatasetManifest = { schemaVersion: 1, region: { id: R.id, name: R.name, bbox: R.bbox }, generatedAt: new Date().toISOString(), layers, blocked };
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

const problems = layers.flatMap((l) => validateLayer(manifest, l, readFileSync(join(outDir, l.file), "utf8")));
writeFileSync(join(PROCESSED, `${R.id}.validation.json`), JSON.stringify({ generatedAt: manifest.generatedAt, region: manifest.region, layers: reports, blocked, manifestProblems: problems }, null, 2));
console.log(JSON.stringify({ layers: layers.map((l) => ({ id: l.id, records: l.recordCount, bytes: l.bytes })), blocked: blocked.map((b) => b.source), manifestProblems: problems.length }));
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
