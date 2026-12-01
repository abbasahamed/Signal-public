/** Structured exports (Phase 06): JSON and CSV. Printing uses the browser's print dialog (see the print stylesheet). */
import type { HistoryEntry } from "./history";
import { forExport, type Passport } from "./passport";

/** Spreadsheet-safe cell: neutralises formula prefixes (= + - @ tab CR) in text and quotes when needed. */
export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (/^\s*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(s)) s = `'${s}`;
  return /[",\t\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header: string[], rows: (string | number | boolean | null | undefined)[][]) =>
  [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export interface CsvTable { id: string; name: string; csv: string }
/** One CSV per meaningful table in the report. */
export function csvTables(report: Passport, excludeLocation: boolean): CsvTable[] {
  const p = forExport(report, excludeLocation);
  const out: CsvTable[] = [];
  const tp = p.evidence.filter((e) => e.kind === "throughput");
  if (tp.length) out.push({ id: "measurements", name: "Measurement summary", csv: toCsv(
    ["title", "test_data", "started_at", "endpoint", "provider", "download_mbps", "upload_mbps", "idle_latency_ms", "idle_jitter_ms", "loaded_latency_down_ms", "loaded_latency_up_ms", "partial"],
    tp.map((e) => [e.title, e.testData, e.result.startedAt, e.result.endpoint, e.result.providerId, e.result.downloadMbps, e.result.uploadMbps, e.result.idleLatencyMs, e.result.idleJitterMs, e.result.downLoadedLatencyMs, e.result.upLoadedLatencyMs, e.result.partial])) });
  for (const e of p.evidence) {
    if (e.kind === "stability") out.push({ id: `stability-${e.id}`, name: `Stability samples: ${e.title}`, csv: toCsv(
      ["session_started_at", "endpoint", "test_data", "slot", "scheduled_at_ms", "outcome", "duration_ms", "http_status", "tab_hidden"],
      e.session.samples.map((s) => [e.session.startedAt, e.session.endpoint, e.testData, s.seq + 1, s.scheduledAtMs, s.outcome, s.durationMs, s.status, s.hidden])) });
    if (e.kind === "location-compare") out.push({ id: `location-${e.id}`, name: `Location comparison: ${e.title}`, csv: toCsv(
      ["area", "label", "lat", "lon", "radius_m", "area_km2", "records", "reported_coordinates", "records_per_km2_in_scope", "scope", "scope_share", "osm_structures"],
      ([["A", e.a], ["B", e.b]] as const).map(([k, a]) => [k, a.spec.label, a.spec.lat, a.spec.lon, a.spec.radiusM, Number(a.areaKm2.toFixed(3)), a.records, a.coordinates, a.perKm2InScope, a.scope, a.scopeShare, a.structures])) });
    if (e.kind === "route") out.push({ id: `route-${e.id}`, name: `Route segments: ${e.title}`, csv: toCsv(
      ["segment", "start_km", "end_km", "records", "reported_coordinates", "availability", "evidence", "nearest_coordinate_m"],
      e.segments.map((s) => [s.index + 1, Number((s.startM / 1000).toFixed(3)), Number((s.endM / 1000).toFixed(3)), s.records, s.coordinates, s.availability, s.evidence, s.nearestM === null ? null : Math.round(s.nearestM)])) });
    if (e.kind === "network-compare") out.push({ id: `network-${e.id}`, name: `Network comparison: ${e.title}`, csv: toCsv(
      ["side", "operator", "records", "reported_coordinates", ...e.a.radios.map((r) => `${r.radio}_records`)],
      ([["A", e.a], ["B", e.b]] as const).map(([k, s]) => [k, s.key, s.records, s.coordinates, ...s.radios.map((r) => r.count)])) });
  }
  return out;
}

export const passportJson = (p: Passport, excludeLocation: boolean) => `${JSON.stringify(forExport(p, excludeLocation), null, 2)}\n`;
export const historyJson = (entries: HistoryEntry[], now: Date) =>
  `${JSON.stringify({ schema: "signal.history.export", version: 1, exportedAt: now.toISOString(), entries }, null, 2)}\n`;

const stamp = (d: Date) => d.toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})(\d{4})$/, "$1-$2");
export const fileName = (kind: string, d: Date, ext: string) => `signal-${kind}-${stamp(d)}.${ext}`;

/** Triggers a client-side download. Nothing is sent anywhere. */
export function download(name: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
