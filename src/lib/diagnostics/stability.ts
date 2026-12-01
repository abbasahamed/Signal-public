import { stabilityMetrics } from "./stats";
import type { FailureKind, SampleOutcome, StabilitySample, StabilitySession } from "./types";

export const STABILITY_DEFAULTS = { intervalMs: 1000, timeoutMs: 2000, lateToleranceMs: 500 } as const;
export const DURATIONS = [30_000, 60_000] as const;

/** Slot i is due at i × interval (start-to-start). A 30 s session has 30 slots: 0 s … 29 s. */
export function schedule(durationMs: number, intervalMs: number): number[] {
  const n = Math.max(0, Math.floor(durationMs / intervalMs));
  return Array.from({ length: n }, (_, i) => i * intervalMs);
}

export interface MonitorEnv {
  /** Monotonic clock, ms (performance.now). */
  now(): number;
  wallClock(): Date;
  online(): boolean;
  hidden(): boolean;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
  /** One probe; must honour the signal. Resolves with HTTP status or rejects. */
  probe(url: string, signal: AbortSignal): Promise<number>;
  onOffline(fn: () => void): () => void;
  randomId(): string;
}

export const browserMonitorEnv = (): MonitorEnv => ({
  now: () => performance.now(),
  wallClock: () => new Date(),
  online: () => navigator.onLine !== false,
  hidden: () => document.visibilityState === "hidden",
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  probe: async (url, signal) => {
    // Protected previews need their session cookie. Cross-origin probes still omit credentials.
    const res = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "error", signal });
    await res.body?.cancel();
    return res.status;
  },
  onOffline: (fn) => { window.addEventListener("offline", fn); return () => window.removeEventListener("offline", fn); },
  randomId: () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)),
});

/**
 * Stability Monitor: one tiny HTTP request per interval, never overlapping (a slot whose predecessor is
 * still in flight is recorded as "skipped"), each aborted after timeoutMs. Uses the monotonic clock.
 * One warm-up request (not recorded) opens the connection first so the TLS handshake isn't sample 1.
 */
export class StabilityMonitor {
  private session: StabilitySession | null = null;
  private listeners = new Set<(s: StabilitySession | null) => void>();
  private timers = new Set<unknown>();
  private controllers = new Set<AbortController>();
  private inFlight = false;
  private stopOffline: (() => void) | null = null;
  private runId = 0;
  private t0 = 0;

  constructor(private url: string | null, private meta: { providerId: string; endpoint: string }, private env: MonitorEnv,
    private opts: { intervalMs: number; timeoutMs: number; lateToleranceMs: number } = STABILITY_DEFAULTS) {}

  get state(): StabilitySession | null { return this.session; }
  get running(): boolean { return this.session?.status === "running"; }
  subscribe(fn: (s: StabilitySession | null) => void) { this.listeners.add(fn); fn(this.session); return () => { this.listeners.delete(fn); }; }

  start(durationMs: number): boolean {
    if (this.running || !this.url) return false;
    const runId = ++this.runId;
    this.t0 = 0;
    const base: StabilitySession = {
      id: this.env.randomId(), providerId: this.meta.providerId, endpoint: this.meta.endpoint, startedAt: this.env.wallClock().toISOString(),
      plannedDurationMs: durationMs, intervalMs: this.opts.intervalMs, timeoutMs: this.opts.timeoutMs, elapsedMs: 0,
      status: "running", failure: null, samples: [], metrics: stabilityMetrics([]), reliability: { hiddenSlots: 0, lateSlots: 0, unreliable: false },
    };
    if (!this.env.online()) { this.emit({ ...base, status: "failed", failure: { kind: "offline", message: "You appear to be offline. Reconnect, then start monitoring." } }); return false; }
    this.emit(base);
    this.stopOffline = this.env.onOffline(() => this.finish(runId, "failed", { kind: "offline", message: "The connection dropped. Samples so far are kept and labelled." }));
    // Warm-up (not recorded), then the schedule starts.
    const warm = new AbortController(); this.controllers.add(warm);
    const warmTimer = this.env.setTimer(() => warm.abort(), this.opts.timeoutMs); this.timers.add(warmTimer);
    this.env.probe(this.bust(-1), warm.signal).catch(() => undefined).finally(() => {
      this.env.clearTimer(warmTimer); this.timers.delete(warmTimer); this.controllers.delete(warm);
      if (runId !== this.runId || !this.running) return;
      this.t0 = this.env.now();
      const slots = Math.floor(durationMs / this.opts.intervalMs);
      for (let i = 0; i < slots; i++) this.at(i * this.opts.intervalMs, () => this.tick(runId, i, i * this.opts.intervalMs));
      // Finish after the last slot has had its full timeout to complete.
      this.at((slots - 1) * this.opts.intervalMs + this.opts.timeoutMs + 50, () => this.finish(runId, "completed", null));
    });
    return true;
  }

  cancel() { if (this.running) this.finish(this.runId, "cancelled", null); }
  dispose() { this.runId++; this.cleanup(); this.listeners.clear(); }

  private bust(seq: number) { return `${this.url}${this.url!.includes("?") ? "&" : "?"}during=stability&r=${seq}-${this.runId}`; }

  private at(offsetMs: number, fn: () => void) {
    const delay = Math.max(0, this.t0 + offsetMs - this.env.now());
    const t = this.env.setTimer(() => { this.timers.delete(t); fn(); }, delay);
    this.timers.add(t);
  }

  private tick(runId: number, seq: number, scheduledAtMs: number) {
    if (runId !== this.runId || !this.running) return;
    const now = this.env.now() - this.t0;
    const late = now - scheduledAtMs > this.opts.lateToleranceMs;
    const hidden = this.env.hidden();
    this.patchReliability(late, hidden);
    if (this.inFlight) { this.record(runId, { seq, scheduledAtMs, startedAtMs: null, durationMs: null, outcome: "skipped", status: null, hidden }); return; }
    this.inFlight = true;
    const c = new AbortController(); this.controllers.add(c);
    let timedOut = false;
    const to = this.env.setTimer(() => { timedOut = true; c.abort(); }, this.opts.timeoutMs); this.timers.add(to);
    const start = this.env.now();
    const done = (outcome: SampleOutcome, status: number | null) => {
      this.env.clearTimer(to); this.timers.delete(to); this.controllers.delete(c);
      if (runId !== this.runId || !this.running) return; // cancelled or finished meanwhile: discard
      this.inFlight = false;
      const d = this.env.now() - start;
      const hiddenAtFinish = this.env.hidden();
      if (!hidden && hiddenAtFinish) this.patchReliability(false, true);
      this.record(runId, { seq, scheduledAtMs, startedAtMs: Math.round((start - this.t0) * 10) / 10, durationMs: outcome === "ok" ? Math.round(d * 10) / 10 : null, outcome, status, hidden: hidden || hiddenAtFinish });
    };
    this.env.probe(this.bust(seq), c.signal)
      .then((status) => timedOut ? done("timeout", null) : done(status >= 200 && status < 300 ? "ok" : "http", status))
      .catch(() => done(timedOut ? "timeout" : "network", null));
  }

  private patchReliability(late: boolean, hidden: boolean) {
    const s = this.session!;
    const r = { hiddenSlots: s.reliability.hiddenSlots + (hidden ? 1 : 0), lateSlots: s.reliability.lateSlots + (late ? 1 : 0), unreliable: false };
    r.unreliable = r.hiddenSlots > 0 || r.lateSlots >= 3;
    this.session = { ...s, reliability: r };
  }

  private record(runId: number, sample: StabilitySample) {
    if (runId !== this.runId || !this.session) return;
    const samples = [...this.session.samples, sample].sort((a, b) => a.seq - b.seq);
    this.emit({ ...this.session, samples, metrics: stabilityMetrics(samples), elapsedMs: Math.round(this.env.now() - this.t0) });
  }

  private finish(runId: number, status: Exclude<StabilitySession["status"], "running">, failure: { kind: FailureKind; message: string } | null) {
    if (runId !== this.runId || !this.running) return;
    const s = this.session!;
    this.cleanup();
    this.emit({ ...s, status, failure, elapsedMs: Math.min(s.plannedDurationMs, Math.round(this.env.now() - (this.t0 || this.env.now()))) });
  }

  private cleanup() {
    for (const t of this.timers) this.env.clearTimer(t);
    this.timers.clear();
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
    this.inFlight = false;
    this.stopOffline?.(); this.stopOffline = null;
  }

  private emit(s: StabilitySession) { this.session = s; for (const l of this.listeners) l(s); }
}
