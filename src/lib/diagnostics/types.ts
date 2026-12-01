/**
 * Typed contract for connection measurements (Phase 04). Provider-agnostic: a provider adapter produces
 * `RawSnapshot`s; `normalise()` turns them into a `MeasurementResult`. Later phases (Stability Monitor,
 * history, Connectivity Passport) consume `MeasurementResult` only.
 */
export type MeasurementKind = "latency" | "download" | "upload" | "other";

export interface BandwidthSample { bytes: number; mbps: number; durationMs: number; transferBytes: number | null }

/** What a provider reports, in provider units (bits per second, milliseconds). Anything may be missing. */
export interface RawSnapshot {
  downloadBps?: number; uploadBps?: number;
  latencyMs?: number; jitterMs?: number | null;
  downLoadedLatencyMs?: number; downLoadedJitterMs?: number | null;
  upLoadedLatencyMs?: number; upLoadedJitterMs?: number | null;
  downloadPoints?: { bytes: number; bps: number; duration: number; transferSize?: number }[];
  uploadPoints?: { bytes: number; bps: number; duration: number; transferSize?: number }[];
  latencyPoints?: number[]; downLoadedLatencyPoints?: number[]; upLoadedLatencyPoints?: number[];
  totalDurationMs?: number;
}

export interface MeasurementResult {
  providerId: string;
  endpoint: string;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  /** Throughput at the engine's documented percentile (90th of qualifying requests). */
  downloadMbps: number | null;
  uploadMbps: number | null;
  /** HTTP time-to-first-byte latency (not ICMP ping), median. */
  idleLatencyMs: number | null;
  idleJitterMs: number | null;
  downLoadedLatencyMs: number | null;
  downLoadedJitterMs: number | null;
  upLoadedLatencyMs: number | null;
  upLoadedJitterMs: number | null;
  /** Not measured: needs a TURN server Signal does not operate. Always null with a reason. */
  packetLoss: null;
  samples: {
    download: BandwidthSample[];
    upload: BandwidthSample[];
    idleLatencyMs: number[];
    downLoadedLatencyMs: number[];
    upLoadedLatencyMs: number[];
  };
  /** Bytes actually transferred, from resource timing where reported; else payload bytes. */
  transferredBytes: { download: number; upload: number };
  /** True when any primary measurement is missing (e.g. cancelled mid-way or ended by the time limit). */
  partial: boolean;
  endedEarlyReason: string | null;
}

export type SessionPhase =
  | "ready" | "preparing" | "latency" | "download" | "upload" | "analysing"
  | "completed" | "cancelled" | "failed" | "unsupported";

export type FailureKind = "offline" | "provider" | "timeout" | "unsupported" | "internal";

export interface SessionState {
  phase: SessionPhase;
  /** Position in the configured measurement plan (genuine engine progress, not a percentage estimate). */
  step: number; steps: number;
  /** Results so far; legitimate partial values while measuring, final values when completed. */
  result: MeasurementResult | null;
  failure: { kind: FailureKind; message: string } | null;
  runId: number;
}

export interface ProviderCallbacks {
  onPhase(p: { index: number; kind: MeasurementKind; bytes: number | null }): void;
  onResults(s: RawSnapshot): void;
  onFinish(s: RawSnapshot, info: { endedEarlyReason: string | null }): void;
  onError(message: string, status?: number): void;
}
export interface ProviderHandle { cancel(): void }
export interface MeasurementProvider {
  id: string;
  name: string;
  /** Host shown to the user, e.g. "speed.cloudflare.com". */
  endpoint: string;
  /** Number of steps in the measurement plan. */
  steps: number;
  /** Enforced upper bound of payload bytes this plan can transfer. */
  maxBytes: { download: number; upload: number };
  start(cb: ProviderCallbacks, signal?: AbortSignal): Promise<ProviderHandle>;
}

/* ---------- Stability Monitor (Phase 04.1) ---------- */
/** One scheduled sampling slot. `skipped` = previous request still in flight (no overlap allowed). */
export type SampleOutcome = "ok" | "timeout" | "network" | "http" | "skipped";
export interface StabilitySample {
  seq: number;
  /** Monotonic ms since session start (performance.now based) when the slot was due. */
  scheduledAtMs: number;
  /** Monotonic ms when the request actually started (null for skipped slots). */
  startedAtMs: number | null;
  /** HTTP request duration as seen by the page, ms (only for "ok"). Not ICMP ping. */
  durationMs: number | null;
  outcome: SampleOutcome;
  status: number | null;
  /** The tab was hidden while this slot ran (browsers throttle timers in background tabs). */
  hidden: boolean;
}
export interface StabilityMetrics {
  slots: number; ok: number; failed: number; skipped: number;
  minMs: number | null; medianMs: number | null; p95Ms: number | null; maxMs: number | null;
  /** Mean absolute difference between consecutive successful samples (same definition as the connection test). */
  jitterMs: number | null;
  spikeThresholdMs: number | null;
  spikeSeqs: number[];
  failureRate: number | null;
}
export type StabilityStatus = "running" | "completed" | "cancelled" | "failed";
export interface StabilitySession {
  id: string;
  providerId: string;
  endpoint: string;
  /** Wall-clock start (ISO) for display; durations use the monotonic clock. */
  startedAt: string;
  plannedDurationMs: number;
  intervalMs: number;
  timeoutMs: number;
  elapsedMs: number;
  status: StabilityStatus;
  failure: { kind: FailureKind; message: string } | null;
  samples: StabilitySample[];
  metrics: StabilityMetrics;
  /** Reasons the timing may be unreliable (background tab, late timers). Empty when clean. */
  reliability: { hiddenSlots: number; lateSlots: number; unreliable: boolean };
}

/* ---------- Activity Readiness (Phase 04.1) ---------- */
export type ReadinessStatus = "suitable" | "limitations" | "insufficient";
export interface Requirement { text: string; kind: "published" | "heuristic"; source: { name: string; url: string } | null }
export interface ActivityAssessment {
  id: "video-conferencing" | "4k-streaming" | "competitive-gaming" | "cloud-gaming" | "large-downloads";
  activity: string;
  status: ReadinessStatus;
  evidence: { label: string; value: string; from: "connection test" | "stability monitor" }[];
  requirements: Requirement[];
  limitations: string[];
  recommendation: string;
}
