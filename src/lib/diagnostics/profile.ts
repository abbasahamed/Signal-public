/**
 * Bounded measurement plan for @cloudflare/speedtest. The engine ramps request sizes up per direction and
 * stops a direction once requests take ≥ bandwidthFinishRequestDuration (1 s), so real usage is usually
 * far below the cap. The cap itself is enforced: the plan never requests more than these payloads.
 */
export type PlanStep =
  | { type: "latency"; numPackets: number }
  | { type: "download" | "upload"; bytes: number; count: number; bypassMinDuration?: boolean };

export const STANDARD_PLAN: PlanStep[] = [
  { type: "latency", numPackets: 1 },
  { type: "download", bytes: 1e5, count: 1, bypassMinDuration: true },
  { type: "latency", numPackets: 20 },
  { type: "download", bytes: 1e5, count: 8 },
  { type: "download", bytes: 1e6, count: 6 },
  { type: "upload", bytes: 1e5, count: 6 },
  { type: "upload", bytes: 1e6, count: 4 },
  { type: "download", bytes: 1e7, count: 4 },
  { type: "upload", bytes: 1e7, count: 2 },
];

/** Hard limits passed to the engine. */
export const LIMITS = { abortTestDurationMs: 45_000, abortRequestDurationMs: 15_000, inactivityTimeoutMs: 25_000, maxErrors: 4 } as const;

export function maxPayloadBytes(plan: readonly PlanStep[]): { download: number; upload: number } {
  let download = 0, upload = 0;
  for (const s of plan) {
    if (s.type === "download") download += s.bytes * s.count;
    if (s.type === "upload") upload += s.bytes * s.count;
  }
  return { download, upload };
}

export const formatMB = (bytes: number) => `${(bytes / 1e6).toLocaleString("en-IN", { maximumFractionDigits: bytes >= 1e7 ? 0 : 1 })} MB`;
