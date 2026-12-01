import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, diagnose } from "@/lib/diagnostics/doctor";
import { bpsToMbps, cleanMs, normalise } from "@/lib/diagnostics/normalize";
import { maxPayloadBytes, STANDARD_PLAN } from "@/lib/diagnostics/profile";
import { MeasurementSession, type SessionEnv } from "@/lib/diagnostics/session";
import type { MeasurementProvider, MeasurementResult, ProviderCallbacks, RawSnapshot } from "@/lib/diagnostics/types";

/** SYNTHETIC test data only — not measurements. */
const META = { providerId: "test", endpoint: "test.invalid", startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:20.000Z" };
const FULL: RawSnapshot = {
  downloadBps: 52_340_000, uploadBps: 11_870_000, latencyMs: 18.24, jitterMs: 2.31,
  downLoadedLatencyMs: 41.2, downLoadedJitterMs: 6, upLoadedLatencyMs: 39.9, upLoadedJitterMs: 5,
  downloadPoints: [{ bytes: 1e6, bps: 50e6, duration: 160, transferSize: 1_000_400 }, { bytes: 1e6, bps: -1, duration: 0 }],
  uploadPoints: [{ bytes: 1e6, bps: 12e6, duration: 666, transferSize: 300 }], // transferSize = response size for uploads
  latencyPoints: [17, 18, 19, NaN as unknown as number], downLoadedLatencyPoints: [40, 42], upLoadedLatencyPoints: [39],
  totalDurationMs: 19_870.4,
};
const result = (patch: Partial<MeasurementResult> = {}): MeasurementResult => ({ ...normalise(FULL, META), ...patch });

describe("normalisation and units", () => {
  it("converts bits/s to Mbps (SI) with 2 decimals; rejects invalid", () => {
    expect(bpsToMbps(52_340_000)).toBe(52.34);
    expect(bpsToMbps(1_234)).toBe(0);
    for (const bad of [undefined, null, NaN, Infinity, -5, 0, "100"]) expect(bpsToMbps(bad)).toBeNull();
  });
  it("cleans ms values", () => {
    expect(cleanMs(18.24)).toBe(18.2);
    for (const bad of [undefined, NaN, -1, "3"]) expect(cleanMs(bad)).toBeNull();
  });
  it("maps a full snapshot and drops invalid samples", () => {
    const r = normalise(FULL, META);
    expect(r).toMatchObject({ downloadMbps: 52.34, uploadMbps: 11.87, idleLatencyMs: 18.2, idleJitterMs: 2.3, downLoadedLatencyMs: 41.2, upLoadedLatencyMs: 39.9, packetLoss: null, partial: false, durationMs: 19870.4 });
    expect(r.samples.download).toEqual([{ bytes: 1e6, mbps: 50, durationMs: 160, transferBytes: 1_000_400 }]);
    expect(r.samples.idleLatencyMs).toEqual([17, 18, 19]);
    expect(r.transferredBytes).toEqual({ download: 1_000_400, upload: 1e6 }); // upload counts the payload sent, not the 300-byte response
  });
  it("missing primary values make the result partial, never zero", () => {
    const r = normalise({ latencyMs: 20 }, META);
    expect(r.downloadMbps).toBeNull();
    expect(r.uploadMbps).toBeNull();
    expect(r.partial).toBe(true);
    expect(normalise({}, META).samples.download).toEqual([]);
  });
  it("zero latency from failed requests is treated as not measured (found in the live error path)", () => {
    const r = normalise({ latencyMs: 0, jitterMs: 0, downLoadedLatencyMs: 0, latencyPoints: [0, 0, 12] }, META);
    expect([r.idleLatencyMs, r.idleJitterMs, r.downLoadedLatencyMs]).toEqual([null, null, null]);
    expect(r.samples.idleLatencyMs).toEqual([12]);
    expect(normalise({ latencyMs: 20, jitterMs: 0 }, META).idleJitterMs).toBe(0); // zero jitter is legitimate with valid latency
  });
  it("the standard plan is bounded", () => {
    expect(maxPayloadBytes(STANDARD_PLAN)).toEqual({ download: 46_900_000, upload: 24_600_000 });
  });
  it("ignores samples with invalid byte counts and labels early termination", () => {
    const r = normalise({ ...FULL, downloadPoints: [{ bytes: NaN, bps: 50e6, duration: 160 }] }, { ...META, endedEarlyReason: "timeout" });
    expect(r.samples.download).toEqual([]);
    expect(r.transferredBytes.download).toBe(0);
    expect(r.partial).toBe(true);
  });
});

describe("Connection Doctor (deterministic)", () => {
  it("a healthy result yields a single 'clear' finding, not a score", () => {
    const f = diagnose(result());
    expect(f.map((x) => x.id)).toEqual(["clear"]);
    expect(JSON.stringify(f)).not.toMatch(/score (of|is|:)|\bgrade\b|excellent/i);
    expect(Object.keys(f[0])).not.toContain("score");
  });
  it("flags loaded-latency increases at the documented thresholds", () => {
    const at = (inc: number) => diagnose(result({ idleLatencyMs: 20, downLoadedLatencyMs: 20 + inc })).find((x) => x.id === "download-loaded-latency")?.severity;
    expect(at(DEFAULT_THRESHOLDS.loadedIncreaseNoticeMs - 1)).toBeUndefined();
    expect(at(DEFAULT_THRESHOLDS.loadedIncreaseNoticeMs)).toBe("notice");
    expect(at(DEFAULT_THRESHOLDS.loadedIncreaseSignificantMs)).toBe("significant");
  });
  it("flags idle latency, jitter, limited download and upload with evidence and limitations", () => {
    const f = diagnose(result({ idleLatencyMs: 250, downLoadedLatencyMs: 260, upLoadedLatencyMs: 255, idleJitterMs: 45, downloadMbps: 2.4, uploadMbps: 2.5 }));
    const byId = Object.fromEntries(f.map((x) => [x.id, x]));
    expect(byId["idle-latency"].severity).toBe("significant");
    expect(byId["jitter"].severity).toBe("notice");
    expect(byId["download-throughput"].severity).toBe("significant");
    expect(byId["upload-throughput"].severity).toBe("notice");
    for (const x of f) {
      expect(x.evidence.length).toBeGreaterThan(0);
      expect(x.action.length).toBeGreaterThan(10);
      expect(x.limitation).toMatch(/endpoint|snapshot|samples/);
      expect(`${x.observation} ${x.explanation}`).not.toMatch(/\b(is caused by|definitely|your ISP is|your router is|the tower)\b/i);
    }
    expect(f[0].severity).toBe("significant"); // ordered by severity
  });
  it("missing measurements produce insufficient-evidence findings, never conclusions", () => {
    const f = diagnose(result({ downloadMbps: null, upLoadedLatencyMs: null, endedEarlyReason: "cancelled" }));
    expect(f.find((x) => x.id === "missing-download")).toMatchObject({ severity: "insufficient", evidence: [{ value: "Not available" }] });
    expect(f.find((x) => x.id === "missing-upload-loaded-latency")?.explanation).toContain("cancelled");
    expect(f.some((x) => x.id === "download-throughput")).toBe(false);
    expect(f.some((x) => x.id === "clear")).toBe(false);
  });
  it("thresholds are configurable", () => {
    expect(diagnose(result(), { ...DEFAULT_THRESHOLDS, downloadNoticeMbps: 100 }).some((x) => x.id === "download-throughput")).toBe(true);
  });
  it("is deterministic", () => {
    const r = result({ idleJitterMs: 70, uploadMbps: 0.5 });
    expect(diagnose(r)).toEqual(diagnose(structuredClone(r)));
  });
  it("no result, no findings", () => expect(diagnose(null)).toEqual([]));
});

/* ---------- lifecycle with a fake provider and fake timers ---------- */
function harness(opts: { online?: boolean; supported?: boolean } = {}) {
  let cb: ProviderCallbacks | null = null;
  let startupSignal: AbortSignal | undefined;
  let cancelled = 0, starts = 0;
  let resolveStart: (() => void) | null = null;
  let offline: (() => void) | null = null;
  const timers: (() => void)[] = [];
  let online = opts.online ?? true;
  const provider: MeasurementProvider = {
    id: "fake", name: "Fake", endpoint: "fake.invalid", steps: 4, maxBytes: { download: 1, upload: 1 },
    start: (c, signal) => { starts++; cb = c; startupSignal = signal; return new Promise((res) => { resolveStart = () => res({ cancel: () => { cancelled++; } }); }); },
  };
  const env: SessionEnv = {
    now: () => new Date("2026-01-01T00:00:00Z"), online: () => online, supported: () => opts.supported ?? true,
    addOfflineListener: (fn) => { offline = fn; return () => { offline = null; }; },
    setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
  };
  const s = new MeasurementSession(provider, env);
  return { s, cb: () => cb!, signal: () => startupSignal, ready: () => resolveStart?.(), cancelled: () => cancelled, starts: () => starts, goOffline: () => { online = false; offline?.(); }, fireLastTimer: () => timers.at(-1)?.(), setOnline: (v: boolean) => { online = v; } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("measurement lifecycle", () => {
  it("runs ready → preparing → latency → download → upload → completed with genuine step progress", async () => {
    const h = harness();
    const phases: string[] = [];
    h.s.subscribe((st) => { if (phases.at(-1) !== st.phase) phases.push(st.phase); });
    expect(h.s.start()).toBe(true);
    h.ready(); await flush();
    h.cb().onPhase({ index: 0, kind: "latency", bytes: null });
    h.cb().onPhase({ index: 1, kind: "download", bytes: 1e5 });
    h.cb().onResults({ latencyMs: 20, downloadBps: 10e6 });
    expect(h.s.snapshot.result?.downloadMbps).toBe(10);
    h.cb().onPhase({ index: 2, kind: "upload", bytes: 1e5 });
    expect(h.s.snapshot.step).toBe(3);
    h.cb().onFinish(FULL, { endedEarlyReason: null });
    expect(phases).toEqual(["ready", "preparing", "latency", "download", "upload", "analysing", "completed"]);
    expect(h.s.snapshot.result?.downloadMbps).toBe(52.34);
    expect(h.cancelled()).toBe(1); // engine released after completion
  });
  it("prevents concurrent tests", async () => {
    const h = harness();
    expect(h.s.start()).toBe(true);
    expect(h.s.start()).toBe(false);
    expect(h.starts()).toBe(1);
  });
  it("cancel stops the engine and later callbacks cannot change state", async () => {
    const h = harness();
    h.s.start(); h.ready(); await flush();
    h.cb().onResults({ latencyMs: 20 });
    h.s.cancel();
    expect(h.s.snapshot.phase).toBe("cancelled");
    expect(h.s.snapshot.result?.partial).toBe(true);
    expect(h.cancelled()).toBe(1);
    h.cb().onFinish(FULL, { endedEarlyReason: null });
    h.cb().onPhase({ index: 3, kind: "upload", bytes: 1 });
    expect(h.s.snapshot.phase).toBe("cancelled");
    expect(h.s.snapshot.result?.downloadMbps).toBeNull();
  });
  it("cancelling while the engine is still loading cancels it once it arrives", async () => {
    const h = harness();
    h.s.start();
    expect(h.signal()?.aborted).toBe(false);
    h.s.cancel();
    expect(h.signal()?.aborted).toBe(true);
    h.ready(); await flush();
    expect(h.cancelled()).toBe(1);
    expect(h.s.snapshot.phase).toBe("cancelled");
  });
  it("a repeated test starts a new run and ignores the previous run's callbacks", async () => {
    const h = harness();
    h.s.start(); h.ready(); await flush();
    const first = h.cb();
    h.s.cancel();
    expect(h.s.start()).toBe(true);
    first.onFinish(FULL, { endedEarlyReason: null });
    expect(h.s.snapshot.phase).toBe("preparing");
    expect(h.s.snapshot.runId).toBe(2);
  });
  it("going offline fails the run with a clear reason and keeps valid partial results", async () => {
    const h = harness();
    h.s.start(); h.ready(); await flush();
    h.cb().onResults({ latencyMs: 25 });
    h.goOffline();
    expect(h.s.snapshot).toMatchObject({ phase: "failed", failure: { kind: "offline" } });
    expect(h.s.snapshot.result?.idleLatencyMs).toBe(25);
  });
  it("refuses to start offline", () => {
    const h = harness({ online: false });
    expect(h.s.start()).toBe(false);
    expect(h.s.snapshot.failure?.kind).toBe("offline");
  });
  it("repeated provider errors fail the run; a single error does not", async () => {
    const h = harness();
    h.s.start(); h.ready(); await flush();
    h.cb().onError("boom", 503);
    expect(h.s.running).toBe(true);
    h.cb().onError("boom", 503); h.cb().onError("boom", 503); h.cb().onError("boom", 503);
    expect(h.s.snapshot).toMatchObject({ phase: "failed", failure: { kind: "provider" } });
    expect(h.s.snapshot.failure?.message).toContain("HTTP 503");
  });
  it("inactivity watchdog times the run out", async () => {
    const h = harness();
    h.s.start(); h.ready(); await flush();
    h.fireLastTimer();
    expect(h.s.snapshot.failure?.kind).toBe("timeout");
  });
  it("an engine that fails to load reports a provider failure", async () => {
    const env: SessionEnv = { now: () => new Date(), online: () => true, supported: () => true, addOfflineListener: () => () => {}, setTimer: () => 0, clearTimer: () => {} };
    const s = new MeasurementSession({ id: "x", name: "x", endpoint: "x", steps: 1, maxBytes: { download: 0, upload: 0 }, start: () => Promise.reject(new Error("chunk load failed")) }, env);
    s.start(); await flush();
    expect(s.snapshot).toMatchObject({ phase: "failed", failure: { kind: "provider" } });
  });
  it("unsupported browsers never start", () => {
    const h = harness({ supported: false });
    expect(h.s.snapshot.phase).toBe("unsupported");
    expect(h.s.start()).toBe(false);
    expect(h.starts()).toBe(0);
  });
});
