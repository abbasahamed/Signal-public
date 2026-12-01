import rows from "./national-operator-data.json";
import { identify, UNKNOWN_BRAND, type EvidenceClass } from "./operator-identity";
import type { SignalRecord } from "./types";

interface Assignment {
  mcc: number;
  mncRaw: string;
  label: string;
  evidence: Exclude<EvidenceClass, "unresolved">;
}
const all = rows.map(([mcc, mnc, label, evidence]) => ({
  mcc: Number(mcc), mncRaw: String(mnc), label: String(label), evidence: evidence as Assignment["evidence"],
}));
const index = new Map<string, Assignment[]>();
for (const row of all) {
  const key = row.mcc + "-" + Number(row.mncRaw);
  const list = index.get(key) ?? [];
  list.push(row);
  index.set(key, list);
}

/** Return the assignment evidence. Numeric collisions preserve all historic candidates unless raw MNC disambiguates them. */
export function resolveNationalOperator(mcc: number | null, mnc: number | null, rawMnc?: string) {
  const key = mcc === null || mnc === null ? null : mcc + "-" + mnc;
  const candidates = key ? index.get(key) ?? [] : [];
  const matches = rawMnc === undefined ? candidates : candidates.filter((row) => row.mncRaw === rawMnc);
  const matched = matches.length === 1 ? matches[0] : undefined;
  const legacy = identify({ mcc, mnc });
  const evidence: EvidenceClass = matched && legacy.evidence !== "unresolved" ? legacy.evidence : matched?.evidence ?? "unresolved";
  const label = matched && legacy.evidence !== "unresolved" ? legacy.key : matched?.label ?? (key ? UNKNOWN_BRAND + " (" + key + ")" : UNKNOWN_BRAND);
  return { mcc, mnc, rawMnc: rawMnc ?? null, label, evidence, candidates,
    limitation: "Assignment evidence cannot confirm current operation or physical tower ownership." };
}
export function nationalOperatorKey(record: Pick<SignalRecord, "mcc" | "mnc" | "mncRaw" | "radio">): string {
  // The export's net field is a SID for CDMA rather than an MNC.
  if (record.radio === "CDMA") return UNKNOWN_BRAND + " (CDMA SID " + (record.mncRaw ?? record.mnc ?? "unavailable") + ")";
  return resolveNationalOperator(record.mcc, record.mnc, record.mncRaw).label;
}
