/**
 * Local-first personal history (Phase 06). Stored only in this browser (localStorage), written only on an
 * explicit save. Corrupt, unknown-version or unparseable data is never silently discarded: writes are blocked
 * until the user resets, and a reset first keeps a backup copy.
 */
import type { DatasetManifest } from "../types";
import { parseEvidence, parsePassport, sourcesFrom, type EvidenceSnapshot, type Passport, type SourceMeta } from "./passport";
import { validSources } from "./validation";

export const HISTORY_KEY = "signal.history";
export const HISTORY_SCHEMA = "signal.history";
export const HISTORY_VERSION = 1;
export const HISTORY_LIMITS = { maxEntries: 100, maxBytes: 2_000_000 } as const;

export type EntryKind = "throughput" | "stability" | "analysis" | "passport";
export interface HistoryEntry {
  id: string;
  savedAt: string;
  kind: EntryKind;
  title: string;
  summary: string;
  testData: boolean;
  payload: EvidenceSnapshot | Passport;
  sources?: SourceMeta[];
}
export type LoadResult =
  | { status: "ok"; entries: HistoryEntry[]; invalid: unknown[] }
  | { status: "unavailable" }
  | { status: "corrupt"; raw: string }
  | { status: "unsupported"; version: unknown };
export type WriteResult = { ok: true; entries: HistoryEntry[] } | { ok: false; reason: "unavailable" | "blocked" | "limit_entries" | "limit_bytes" | "quota" };

/** Storage access that can throw (private mode, disabled storage) is funnelled through here. */
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export const browserStorage = (): KV | null => { try { const s = window.localStorage; s.getItem(HISTORY_KEY); return s; } catch { return null; } };

const parseEntry = (e: unknown): HistoryEntry | null => {
  if (!e || typeof e !== "object") return null;
  const x = e as Record<string, unknown>;
  if (typeof x.id !== "string" || x.id.length > 80 || typeof x.savedAt !== "string" || x.savedAt.length > 40 || Number.isNaN(Date.parse(x.savedAt))) return null;
  const passport = x.kind === "passport" ? parsePassport(x.payload) : null;
  const payload = passport ? (passport.ok ? passport.passport : null) : parseEvidence(x.payload);
  if (!payload || x.kind !== entryKind(payload) || (x.sources !== undefined && !validSources(x.sources))) return null;
  return { ...toEntry(payload, new Date(x.savedAt), x.id), ...(x.sources === undefined ? {} : { sources: x.sources as SourceMeta[] }) };
};
const byteLength = (value: string) => new TextEncoder().encode(value).length;

export function loadHistory(kv: KV | null): LoadResult {
  if (!kv) return { status: "unavailable" };
  let raw: string | null;
  try { raw = kv.getItem(HISTORY_KEY); } catch { return { status: "unavailable" }; }
  if (raw === null) return { status: "ok", entries: [], invalid: [] };
  if (byteLength(raw) > HISTORY_LIMITS.maxBytes) return { status: "corrupt", raw };
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return { status: "corrupt", raw }; }
  if (!data || typeof data !== "object" || (data as { schema?: unknown }).schema !== HISTORY_SCHEMA) return { status: "corrupt", raw };
  const version = (data as { version?: unknown }).version;
  if (typeof version !== "number" || !Number.isSafeInteger(version)) return { status: "corrupt", raw };
  if (version !== HISTORY_VERSION) return { status: "unsupported", version };
  const all = (data as { entries?: unknown }).entries;
  if (!Array.isArray(all) || all.length > HISTORY_LIMITS.maxEntries) return { status: "corrupt", raw };
  const entries: HistoryEntry[] = [], invalid: unknown[] = [];
  const ids = new Set<string>();
  for (const rawEntry of all) {
    const entry = parseEntry(rawEntry);
    if (!entry || ids.has(entry.id)) { invalid.push(rawEntry); continue; }
    ids.add(entry.id);
    entries.push(entry);
  }
  return { status: "ok", entries: entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt)), invalid };
}

function write(kv: KV | null, entries: HistoryEntry[], invalid: unknown[]): WriteResult {
  if (!kv) return { ok: false, reason: "unavailable" };
  // Entries that failed validation are written back untouched: nothing is discarded without the user's say.
  try {
    const text = JSON.stringify({ schema: HISTORY_SCHEMA, version: HISTORY_VERSION, entries: [...entries, ...invalid] });
    if (byteLength(text) > HISTORY_LIMITS.maxBytes) return { ok: false, reason: "limit_bytes" };
    kv.setItem(HISTORY_KEY, text);
  } catch (e) {
    return { ok: false, reason: (e as { name?: string })?.name === "QuotaExceededError" ? "quota" : "unavailable" };
  }
  return { ok: true, entries: [...entries].sort((a, b) => b.savedAt.localeCompare(a.savedAt)) };
}

export function saveEntry(kv: KV | null, entry: HistoryEntry): WriteResult {
  const cur = loadHistory(kv);
  if (cur.status === "unavailable") return { ok: false, reason: "unavailable" };
  if (cur.status !== "ok") return { ok: false, reason: "blocked" };
  const parsed = parseEntry(entry);
  if (!parsed) return { ok: false, reason: "blocked" };
  const others = cur.entries.filter((e) => e.id !== parsed.id);
  if (others.length + cur.invalid.length >= HISTORY_LIMITS.maxEntries) return { ok: false, reason: "limit_entries" };
  return write(kv, [parsed, ...others], cur.invalid);
}
export function deleteEntry(kv: KV | null, id: string): WriteResult {
  const cur = loadHistory(kv);
  if (cur.status === "unavailable") return { ok: false, reason: "unavailable" };
  if (cur.status !== "ok") return { ok: false, reason: "blocked" };
  return write(kv, cur.entries.filter((e) => e.id !== id), cur.invalid);
}
/** Clears everything (after the UI's confirmation). Unreadable data is backed up first, never lost silently. */
export function clearHistory(kv: KV | null, now: Date): WriteResult {
  if (!kv) return { ok: false, reason: "unavailable" };
  const cur = loadHistory(kv);
  try {
    if (cur.status === "corrupt" || cur.status === "unsupported") kv.setItem(`${HISTORY_KEY}.backup-${now.toISOString()}`, kv.getItem(HISTORY_KEY) ?? "");
    kv.removeItem(HISTORY_KEY);
  } catch { return { ok: false, reason: "unavailable" }; }
  return { ok: true, entries: [] };
}

const fmt = (n: number | null, d = 0) => (n === null ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: d }));
/** One-line factual summary for the history list. */
export function summarise(p: EvidenceSnapshot | Passport): string {
  if ("schema" in p) return `${p.evidence.length} evidence ${p.evidence.length === 1 ? "item" : "items"}${p.options.excludeLocation ? ", location details excluded" : ""}`;
  switch (p.kind) {
    case "throughput": return `${fmt(p.result.downloadMbps, 1)} down / ${fmt(p.result.uploadMbps, 1)} up Mbps, ${fmt(p.result.idleLatencyMs)} ms idle · ${p.result.endpoint}`;
    case "stability": return `${p.session.metrics.ok} of ${p.session.samples.length} requests ok, median ${fmt(p.session.metrics.medianMs)} ms, ${p.session.metrics.spikeSeqs.length} spikes · ${p.session.status}`;
    case "readiness": return `${p.assessments.filter((a) => a.status === "suitable").length} suitable, ${p.assessments.filter((a) => a.status === "limitations").length} with limitations, ${p.assessments.filter((a) => a.status === "insufficient").length} insufficient`;
    case "scan": return `${fmt(p.records)} records at ${p.coordinates} coordinates within ${fmt(p.radiusM / 1000, 1)} km`;
    case "network-compare": return `${p.a.key}: ${fmt(p.a.records)} · ${p.b.key}: ${fmt(p.b.records)} records`;
    case "location-compare": return `${p.a.spec.label}: ${fmt(p.a.records)} · ${p.b.spec.label}: ${fmt(p.b.records)} records, ${p.records.both} in both`;
    case "route": return `${fmt(p.lengthM / 1000, 2)} km, ${fmt(p.records)} records in a ${fmt(p.halfWidthM / 1000, 1)} km corridor, ${p.segments.length} segments`;
    case "density": return `${fmt(p.records)} records in ${p.cellsWithRecords} cells (${p.size === 1 ? "0.01°" : "0.02°"})`;
    case "spatial-availability": return `${p.datasets.length} datasets checked · India spatial data`;
    case "dossier": return `${p.dossier.sources.length} sources described for ${p.dossier.selection}`;
  }
}
export const entryKind = (p: EvidenceSnapshot | Passport): EntryKind => ("schema" in p ? "passport" : p.kind === "throughput" ? "throughput" : p.kind === "stability" ? "stability" : "analysis");
export const toEntry = (p: EvidenceSnapshot | Passport, now: Date, id: string, manifest?: DatasetManifest | null): HistoryEntry => ({
  id, savedAt: now.toISOString(), kind: entryKind(p), title: p.title, summary: summarise(p), testData: "schema" in p ? p.evidence.some((e) => e.testData) : p.testData, payload: p,
  ...(!("schema" in p) && manifest ? { sources: sourcesFrom(manifest) } : {}),
});
