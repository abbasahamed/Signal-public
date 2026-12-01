import { normalise } from "./normalize";
import { LIMITS } from "./profile";
import type { FailureKind, MeasurementKind, MeasurementProvider, ProviderHandle, RawSnapshot, SessionPhase, SessionState } from "./types";

const TERMINAL: SessionPhase[] = ["completed", "cancelled", "failed", "unsupported"];
const ACTIVE: SessionPhase[] = ["preparing", "latency", "download", "upload", "analysing"];

export interface SessionEnv {
  now(): Date;
  online(): boolean;
  /** Feature check for what the engine needs (fetch + resource timing). */
  supported(): boolean;
  addOfflineListener(fn: () => void): () => void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
}

export const browserEnv = (): SessionEnv => ({
  now: () => new Date(),
  online: () => typeof navigator === "undefined" || navigator.onLine !== false,
  supported: () => typeof window !== "undefined" && typeof fetch === "function" && typeof performance !== "undefined" && typeof performance.getEntriesByType === "function",
  addOfflineListener: (fn) => { window.addEventListener("offline", fn); return () => window.removeEventListener("offline", fn); },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
});

/**
 * Measurement lifecycle. One test at a time; every provider callback is bound to a run id, so callbacks
 * from a cancelled, failed or superseded run can never change state. Framework-agnostic (unit-tested).
 */
export class MeasurementSession {
  private state: SessionState = { phase: "ready", step: 0, steps: 0, result: null, failure: null, runId: 0 };
  private listeners = new Set<(s: SessionState) => void>();
  private handle: ProviderHandle | null = null;
  private controller: AbortController | null = null;
  private stopOffline: (() => void) | null = null;
  private watchdog: unknown = null;
  private startedAt = "";
  private errors = 0;
  private last: RawSnapshot = {};

  constructor(private provider: MeasurementProvider, private env: SessionEnv) {
    if (!env.supported()) this.set({ phase: "unsupported", failure: { kind: "unsupported", message: "This browser can’t run the measurement (needs fetch and Resource Timing)." } });
  }

  get snapshot(): SessionState { return this.state; }
  get running(): boolean { return ACTIVE.includes(this.state.phase); }

  subscribe(fn: (s: SessionState) => void): () => void {
    this.listeners.add(fn); fn(this.state);
    return () => { this.listeners.delete(fn); };
  }

  /** Starts a run. Returns false (and does nothing) if a run is active or measuring is unsupported. */
  start(): boolean {
    if (this.running || this.state.phase === "unsupported") return false;
    if (!this.env.online()) { this.set({ phase: "failed", failure: { kind: "offline", message: "You appear to be offline. Reconnect, then run the test." }, result: null }); return false; }
    const runId = this.state.runId + 1;
    this.errors = 0; this.last = {};
    this.startedAt = this.env.now().toISOString();
    this.set({ phase: "preparing", step: 0, steps: this.provider.steps, result: null, failure: null, runId });
    this.stopOffline = this.env.addOfflineListener(() => this.fail(runId, "offline", "The connection dropped during the test. Results so far are shown where valid."));
    this.arm(runId);
    const controller = new AbortController();
    this.controller = controller;
    const live = () => !controller.signal.aborted && this.state.runId === runId && this.running;
    this.provider.start({
      onPhase: ({ index, kind }) => { if (!live()) return; this.arm(runId); this.set({ phase: phaseFor(kind, this.state.phase), step: index + 1 }); },
      onResults: (raw) => { if (!live()) return; this.arm(runId); this.last = raw; this.set({ result: this.result(raw, null, null) }); },
      onError: (message, status) => {
        if (!live()) return;
        if (!this.env.online()) return this.fail(runId, "offline", "The connection dropped during the test.");
        if (++this.errors >= LIMITS.maxErrors) this.fail(runId, "provider", `The measurement endpoint returned errors${status ? ` (HTTP ${status})` : ""}: ${message}`);
      },
      onFinish: (raw, info) => {
        if (!live()) return;
        this.set({ phase: "analysing" });
        const result = this.result(raw, this.env.now().toISOString(), info.endedEarlyReason);
        this.cleanup();
        this.set({ phase: "completed", result, step: this.state.steps });
      },
    }, controller.signal).then((h) => {
      if (live()) this.handle = h; else h.cancel(); // cancelled while the engine was loading
    }).catch((e: Error) => { if (live()) this.fail(runId, "provider", `The measurement engine couldn’t start: ${e.message}`); });
    return true;
  }

  cancel(): void {
    if (!this.running) return;
    const partial = this.state.result;
    this.cleanup();
    this.set({ phase: "cancelled", result: partial ? { ...partial, partial: true, completedAt: null, endedEarlyReason: "cancelled" } : null });
  }

  dispose(): void { this.cleanup(); this.listeners.clear(); }

  private result(raw: RawSnapshot, completedAt: string | null, endedEarlyReason: string | null) {
    return normalise(raw, { providerId: this.provider.id, endpoint: this.provider.endpoint, startedAt: this.startedAt, completedAt, endedEarlyReason });
  }

  private fail(runId: number, kind: FailureKind, message: string) {
    if (this.state.runId !== runId || !this.running) return;
    const partial = Object.keys(this.last).length ? this.result(this.last, null, kind) : null;
    this.cleanup();
    this.set({ phase: "failed", failure: { kind, message }, result: partial ? { ...partial, partial: true } : null });
  }

  /** Inactivity watchdog: an engine that stops reporting for too long is treated as timed out. */
  private arm(runId: number) {
    if (this.watchdog !== null) this.env.clearTimer(this.watchdog);
    this.watchdog = this.env.setTimer(() => this.fail(runId, "timeout", "The measurement stopped responding."), LIMITS.inactivityTimeoutMs);
  }

  private cleanup() {
    this.controller?.abort(); this.controller = null;
    this.handle?.cancel(); this.handle = null;
    this.stopOffline?.(); this.stopOffline = null;
    if (this.watchdog !== null) { this.env.clearTimer(this.watchdog); this.watchdog = null; }
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }
}

function phaseFor(kind: MeasurementKind, current: SessionPhase): SessionPhase {
  return kind === "latency" ? "latency" : kind === "download" ? "download" : kind === "upload" ? "upload" : current;
}

export const isTerminal = (p: SessionPhase) => TERMINAL.includes(p);
