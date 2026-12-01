import type { SignalRecord } from "./types";

export interface DedupeStats {
  input: number;
  output: number;
  exactDuplicates: number;
  /** Same id, different attributes — kept the most recently updated, counted here. */
  conflictingDuplicates: number;
}

function fingerprint(r: SignalRecord): string {
  // acquiredAt is pipeline metadata, not source content.
  return JSON.stringify({ ...r, provenance: { ...r.provenance, acquiredAt: "" } });
}

/**
 * Removes records with an identical id AND identical content. Records sharing coordinates
 * but with different ids are kept: co-located cells are normal (sectors on one site).
 */
export function dedupeRecords(records: readonly SignalRecord[]): { records: SignalRecord[]; stats: DedupeStats } {
  const byId = new Map<string, SignalRecord>();
  let exact = 0, conflicting = 0;
  for (const r of records) {
    const prev = byId.get(r.id);
    if (!prev) { byId.set(r.id, r); continue; }
    if (fingerprint(prev) === fingerprint(r)) { exact++; continue; }
    conflicting++;
    if ((r.lastUpdatedAt ?? "") > (prev.lastUpdatedAt ?? "")) byId.set(r.id, r);
  }
  const out = [...byId.values()];
  return { records: out, stats: { input: records.length, output: out.length, exactDuplicates: exact, conflictingDuplicates: conflicting } };
}
