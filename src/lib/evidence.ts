/**
 * Data Confidence inspector (Phase 05.1): measurable source characteristics for a selection.
 * Deliberately no score, percentage of "confidence" or reliability rating: each fact is stated with its status.
 *   available  – the source provides it for this selection
 *   partial    – provided for part of the selection / some records
 *   outside    – the selection lies outside where the source collected data
 *   unknown    – not measured or not provided (including dataset completeness, which Signal cannot know)
 */
import { coordKey } from "./aggregate";
import { CODES, EVIDENCE_LABEL, identify, OPERATOR_DISCLOSURE } from "./operator-identity";
import { bboxAreaKm2, type ScopeStatus } from "./scope";
import type { DatasetManifest, ManifestLayer, SignalRecord } from "./types";

export type EvidenceStatus = "available" | "partial" | "outside" | "unknown";
export interface EvidenceItem { id: string; label: string; value: string; status: EvidenceStatus; note?: string }
export interface EvidenceSource {
  source: "opencellid" | "openstreetmap" | "operator-identity";
  name: string;
  licence: string;
  licenceUrl: string;
  attributionUrl: string;
  attribution: string;
  items: EvidenceItem[];
}
export interface Selection {
  label: string;
  /** How the selection relates to the cellular collection area; null = the whole dataset. */
  scope: ScopeStatus | null;
  /** 0–1 share of the selection inside the collection area, when measurable. */
  scopeShare: number | null;
  /** Whether the selection lies inside the region the OSM extract covers. */
  inRegion: boolean;
  cells: readonly SignalRecord[];
  structures: readonly SignalRecord[];
}
export interface EvidenceDossier { selection: string; sources: EvidenceSource[]; connection: EvidenceItem; generatedFor: string }

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const fmt = (n: number) => n.toLocaleString("en-IN");
const fraction = (n: number, total: number) => (total === 0 ? "none" : n === total ? `all ${fmt(total)}` : `${fmt(n)} of ${fmt(total)}`);
const statusOf = (n: number, total: number): EvidenceStatus => (total === 0 ? "unknown" : n === total ? "available" : n === 0 ? "unknown" : "partial");
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const daysBetween = (a: string, b: Date) => Math.max(0, Math.floor((b.getTime() - new Date(a).getTime()) / 86_400_000));

function cellSource(layer: ManifestLayer, sel: Selection): EvidenceSource {
  const c = sel.cells;
  const scopeKm2 = layer.scope?.bbox ? bboxAreaKm2(layer.scope.bbox) : null;
  const scopeStatus: EvidenceStatus = sel.scope === null ? "available" : sel.scope === "inside" ? "available" : sel.scope === "partial" ? "partial" : "outside";
  const ranges = c.map((r) => r.sourceRangeMeters).filter((x): x is number => x !== null);
  const resolved = c.filter((r) => r.networkOperator !== null).length;
  const stamped = c.filter((r) => r.lastUpdatedAt !== null).length;
  const observed = c.filter((r) => r.observationCount !== null).length;
  const missing = (["firstSeenAt", "lastUpdatedAt", "observationCount", "unit"] as const).filter((k) => c.length > 0 && c.every((r) => r[k] === null));
  const MISSING_LABEL = { firstSeenAt: "first-seen date", lastUpdatedAt: "last-updated date", observationCount: "measurement count", unit: "PSC/PCI" };
  const prec = layer.coordinatePrecisionDecimals ?? null;
  return {
    source: "opencellid", name: "OpenCelliD cell records", licence: layer.licence, licenceUrl: layer.attribution.licenceUrl,
    attributionUrl: layer.attribution.url, attribution: layer.attribution.text,
    items: [
      { id: "acquired", label: "Acquired", value: day(layer.acquiredAt) ?? "Unknown", status: layer.acquiredAt ? "available" : "unknown", note: "Pulled from the OpenCelliD API." },
      { id: "scope", label: "Collection area", value: layer.scope ? `${scopeKm2 ? `${Math.round(scopeKm2)} km² ` : ""}study area` : "Whole region", status: "available", note: layer.scope?.description },
      { id: "intersection", label: "This selection vs collection area",
        value: sel.scope === null ? "Whole dataset" : sel.scope === "inside" ? "Entirely inside" : sel.scope === "outside" ? "Outside" : `Partly inside${sel.scopeShare !== null ? ` (about ${Math.round(sel.scopeShare * 100)}% of the area)` : ""}`,
        status: scopeStatus, note: sel.scope === "outside" ? "No records were collected here. That is missing data, not missing coverage." : undefined },
      { id: "completeness", label: "Completeness", value: "Not measured", status: "unknown",
        note: "Being inside the collection area does not mean every cell or tower there has been recorded. Crowdsourced data has gaps Signal cannot measure." },
      { id: "records", label: "Cell records", value: fmt(c.length), status: sel.scope === "outside" ? "outside" : "available" },
      { id: "coordinates", label: "Distinct reported coordinates", value: fmt(new Set(c.map((r) => coordKey(r.lat, r.lon))).size), status: sel.scope === "outside" ? "outside" : "available" },
      { id: "precision", label: "Coordinate precision", value: prec !== null ? `${prec} decimal places (${(10 ** -prec).toFixed(prec)}°)` : "Not stated", status: prec !== null ? "available" : "unknown",
        note: prec !== null && prec <= 2 ? "A rounded position can be up to ~780 m from where it was reported." : undefined },
      { id: "uncertainty", label: "Source position estimate (range)", value: ranges.length ? `median ${fmt(median(ranges)!)} m, ${fraction(ranges.length, c.length)} records` : "Not provided", status: statusOf(ranges.length, c.length),
        note: "OpenCelliD's estimate of position spread. Not a coverage radius." },
      { id: "operators", label: "Network operators", value: `${fraction(resolved, c.length)} records have an ITU assignment (2018)`, status: statusOf(resolved, c.length),
        note: OPERATOR_DISCLOSURE },
      { id: "timestamps", label: "Record timestamps", value: stamped ? fraction(stamped, c.length) : "Not provided", status: statusOf(stamped, c.length) },
      { id: "observations", label: "Measurement counts", value: observed ? fraction(observed, c.length) : "Not provided", status: statusOf(observed, c.length) },
      { id: "missing", label: "Attributes not provided", value: missing.length ? missing.map((k) => MISSING_LABEL[k]).join(", ") : c.length ? "None of those checked" : "—", status: missing.length ? "unknown" : "available" },
      { id: "signal", label: "Signal strength, coverage, capacity", value: "Not in the source", status: "unknown" },
    ],
  };
}

function osmSource(layer: ManifestLayer, sel: Selection, now: Date): EvidenceSource {
  const s = sel.structures;
  const age = layer.sourceSnapshotAt ? daysBetween(layer.sourceSnapshotAt, now) : null;
  return {
    source: "openstreetmap", name: "OpenStreetMap structures", licence: layer.licence, licenceUrl: layer.attribution.licenceUrl,
    attributionUrl: layer.attribution.url, attribution: layer.attribution.text,
    items: [
      { id: "snapshot", label: "Snapshot", value: layer.sourceSnapshotAt ? `${day(layer.sourceSnapshotAt)} (${fmt(age!)} days old)` : "Unknown", status: layer.sourceSnapshotAt ? "available" : "unknown" },
      { id: "acquired", label: "Acquired", value: day(layer.acquiredAt) ?? "Unknown", status: layer.acquiredAt ? "available" : "unknown" },
      { id: "scope", label: "Extract area", value: "Whole region", status: sel.inRegion ? "available" : "outside" },
      { id: "records", label: "Mapped structures", value: fmt(s.length), status: sel.inRegion ? "available" : "outside" },
      { id: "completeness", label: "Completeness", value: "Not measured", status: "unknown", note: "Volunteer mapping: a missing structure does not mean none exists." },
      { id: "position", label: "Position accuracy", value: "Not stated by contributors", status: "unknown" },
    ],
  };
}

/** One row per operator identity in the selection: brand, verbatim assignee, codes, lineage and limits. */
function operatorSource(sel: Selection): EvidenceSource | null {
  if (!sel.cells.length) return null;
  const groups = new Map<string, { i: ReturnType<typeof identify>; codes: Set<string>; n: number }>();
  for (const r of sel.cells) {
    const i = identify(r);
    const g = groups.get(i.key) ?? { i, codes: new Set<string>(), n: 0 };
    if (i.code) g.codes.add(i.code);
    g.n++;
    groups.set(i.key, g);
  }
  const items: EvidenceItem[] = [...groups.values()].sort((a, b) => b.n - a.n || a.i.key.localeCompare(b.i.key)).map(({ i, codes, n }) => {
    const assignees = [...new Set(CODES.filter((c) => codes.has(`${c.mcc}-${c.mnc}`)).map((c) => c.assignee).filter(Boolean))].join("; ");
    const dir = i.evidence === "directory" ? CODES.filter((c) => codes.has(`${c.mcc}-${c.mnc}`)).flatMap((c) => c.directoryEntries) : [];
    return {
      id: `op-${i.id}`, label: `${i.key} · ${EVIDENCE_LABEL[i.evidence]}`,
      value: `${fmt(n)} records · MCC/MNC ${[...codes].join(", ") || "—"}${assignees ? ` · ITU assignee: ${assignees}` : ""}`,
      // Official assignments are available; directory matches and lineage are partial evidence; unresolved is unknown.
      status: i.evidence === "official" ? "available" : i.evidence === "unresolved" ? "unknown" : "partial",
      note: [
        i.evidence === "directory" ? `Not in the 2018 ITU list. Directory entries: ${dir.join("; ")}.` : "",
        i.identity?.successor ? i.identity.successor.note : "",
        i.identity?.limitation ?? "No assignment found; shown by code rather than guessed.",
      ].filter(Boolean).join(" "),
    };
  });
  return { source: "operator-identity", name: "Network operator identity", licence: "Signal documentation", licenceUrl: "https://www.itu.int/en/ITU-T/inr/forms/Pages/mnc.aspx",
    attributionUrl: "https://www.itu.int/dms_pub/itu-t/opb/sp/T-SP-E.212B-2018-PDF-E.pdf", attribution: "ITU-T E.212 MNC list (OB 1162, 2018), MCC/MNC directories (mcc-mnc.org, e164.com, Melissa) and documented corporate lineage; see docs/OPERATOR_IDENTITY.md.", items };
}

/** Builds the dossier for one selection. `now` is passed in so the output is deterministic. */
export function inspectEvidence(manifest: DatasetManifest | null, sel: Selection, now: Date): EvidenceDossier {
  const cells = manifest?.layers.find((l) => l.source === "opencellid");
  const osm = manifest?.layers.find((l) => l.source === "openstreetmap");
  return {
    selection: sel.label,
    generatedFor: now.toLocaleDateString("en-CA"),
    sources: [...(cells ? [cellSource(cells, sel)] : []), ...(cells ? [operatorSource(sel)].filter((x): x is EvidenceSource => !!x) : []), ...(osm ? [osmSource(osm, sel, now)] : [])],
    connection: { id: "connection", label: "Connection quality", value: "Not measured for this location", status: "unknown",
      note: "A Diagnose test measures this device’s current connection, wherever it is. It is never linked to a selected place." },
  };
}
