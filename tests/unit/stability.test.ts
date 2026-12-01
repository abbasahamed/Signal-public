import { describe, expect, it, vi } from "vitest";
import { resolveProviderConfig } from "@/lib/diagnostics/config";
import { cloudflareProvider } from "@/lib/diagnostics/providers/cloudflare";
import { diagnoseStability, STABILITY_THRESHOLDS } from "@/lib/diagnostics/doctor";
import { normalise } from "@/lib/diagnostics/normalize";
import { assessActivities, READINESS } from "@/lib/diagnostics/readiness";
import { browserMonitorEnv, schedule, StabilityMonitor, type MonitorEnv } from "@/lib/diagnostics/stability";
import { meanAbsDiff, median, percentile, spikeThreshold, stabilityMetrics } from "@/lib/diagnostics/stats";
import type { MeasurementResult, StabilitySample, StabilitySession } from "@/lib/diagnostics/types";

/** SYNTHETIC test data only. */
const ok = (seq: number, ms: number): StabilitySample => ({ seq, scheduledAtMs: seq * 1000, startedAtMs: seq * 1000, durationMs: ms, outcome: "ok", status: 200, hidden: false });
const bad = (seq: number, outcome: StabilitySample["outcome"]): StabilitySample => ({ seq, scheduledAtMs: seq * 1000, startedAtMs: outcome === "skipped" ? null : seq * 1000, durationMs: null, outcome, status: outcome === "http" ? 503 : null, hidden: false });
const session = (samples: StabilitySample[], patch: Partial<StabilitySession> = {}): StabilitySession => ({
  id: "s", providerId: "test", endpoint: "test.invalid", startedAt: "2026-01-01T00:00:00Z", plannedDurationMs: samples.length * 1000, intervalMs: 1000, timeoutMs: 2000,
  elapsedMs: samples.length * 1000, status: "completed", failure: null, samples, metrics: stabilityMetrics(samples), reliability: { hiddenSlots: 0, lateSlots: 0, unreliable: false }, ...patch,
});
const steady = (n = 30, ms = 20) => Array.from({ length: n }, (_, i) => ok(i, ms + (i % 3)));

describe("statistics", () => {
  it("median handles odd and even counts", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it("nearest-rank percentile", () => {
    const xs = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    expect(percentile(xs, 0.95)).toBe(19);
    expect(percentile(xs, 0.5)).toBe(10);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([], 0.95)).toBeNull();
  });
  it("mean absolute consecutive difference", () => {
    expect(meanAbsDiff([10, 20, 10])).toBe(10);
    expect(meanAbsDiff([5])).toBeNull();
  });
  it("spike threshold is max(2×median, median+50)", () => {
    expect(spikeThreshold(20)).toBe(70);
    expect(spikeThreshold(80)).toBe(160);
  });
  it("metrics ignore failed and skipped slots without inventing values", () => {
    const m = stabilityMetrics([ok(0, 20), bad(1, "timeout"), ok(2, 30), bad(3, "skipped"), bad(4, "network"), ok(5, 100), bad(6, "http")]);
    expect(m).toMatchObject({ slots: 7, ok: 3, failed: 3, skipped: 1, minMs: 20, medianMs: 30, maxMs: 100, p95Ms: 100, failureRate: 0.5, spikeSeqs: [5] });
    expect(m.jitterMs).toBe(40); // |30−20|, |100−30| → 40
  });
  it("schedule: one slot per interval, start-to-start", () => {
    expect(schedule(30_000, 1000)).toHaveLength(30);
    expect(schedule(60_000, 1000).at(-1)).toBe(59_000);
    expect(schedule(3_500, 1000)).toEqual([0, 1000, 2000]);
  });
});

describe("provider configuration", () => {
  it("allows the preview session cookie only on a same-origin stability probe", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const signal = new AbortController().signal;
    try {
      const url = "/api/measure/latency?bytes=0";
      expect(await browserMonitorEnv().probe(url, signal)).toBe(200);
      expect(fetchSpy).toHaveBeenCalledWith(url, { cache: "no-store", credentials: "same-origin", redirect: "error", signal });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("defaults to safe same-origin: stability only, throughput unavailable", () => {
    expect(resolveProviderConfig({})).toMatchObject({ mode: "same-origin", authorisation: "operator-owned", throughputAvailable: false, latencyUrl: "/api/measure/latency?bytes=0" });
    expect(resolveProviderConfig({ mode: "nonsense" }).mode).toBe("same-origin");
    expect(resolveProviderConfig({ mode: "" }).throughputAvailable).toBe(false);
  });
  it("keeps unconfirmed Cloudflare endpoints off, including through the custom setting", () => {
    expect(resolveProviderConfig({ mode: "cloudflare" })).toMatchObject({ mode: "cloudflare", authorisation: "unconfirmed", throughputAvailable: false, latencyUrl: null });
    expect(resolveProviderConfig({ mode: "self-hosted", target: "https://speed.cloudflare.com." }).throughputAvailable).toBe(false);
  });
  it("throughput provider refuses to start under the default configuration (no transfer)", async () => {
    const calls: string[] = [];
    await expect(cloudflareProvider.start({ onPhase: () => calls.push("phase"), onResults: () => calls.push("results"), onFinish: () => calls.push("finish"), onError: () => calls.push("error") }))
      .rejects.toThrow(/No authorised throughput endpoint/);
    expect(calls).toEqual([]);
  });
  it("supports disabled, same-origin and self-hosted", () => {
    expect(resolveProviderConfig({ mode: "disabled" })).toMatchObject({ latencyUrl: null, throughputAvailable: false });
    expect(resolveProviderConfig({ mode: "same-origin", origin: "https://signal.test" })).toMatchObject({ latencyUrl: "https://signal.test/api/measure/latency?bytes=0", throughputAvailable: false, authorisation: "operator-owned" });
    expect(resolveProviderConfig({ target: "https://speed.example.org/" }).throughputAvailable).toBe(false);
    expect(resolveProviderConfig({ mode: "self-hosted", target: "https://speed.example.org/" })).toMatchObject({ mode: "self-hosted", endpoint: "speed.example.org", latencyUrl: "https://speed.example.org/__down?bytes=0" });
    for (const target of ["https://", "https://speed.example.org/path", "https://speed.example.org/?mode=test", "http://localhost.example.org"]) {
      expect(resolveProviderConfig({ mode: "self-hosted", target })).toMatchObject({ mode: "disabled", throughputAvailable: false });
    }
    expect(resolveProviderConfig({ mode: "self-hosted", target: "http://evil.example" }).mode).toBe("disabled"); // non-HTTPS refused
  });
});

it("readiness handles a positive throughput sample rounded to zero Mbps", () => {
  const result = normalise({ downloadBps: 1_234 }, { providerId: "mock", endpoint: "mock.test.invalid", startedAt: "2026-01-01T00:00:00Z", completedAt: "2026-01-01T00:00:01Z" });
  expect(result.downloadMbps).toBe(0);
  expect(assessActivities(result, null).find((assessment) => assessment.id === "large-downloads")).toMatchObject({
    status: "limitations", limitations: expect.arrayContaining(["Throughput is too low for a reliable download time estimate."]),
  });
});

describe("stability Doctor", () => {
  it("steady session → single clear finding", () => {
    expect(diagnoseStability(session(steady())).map((f) => f.id)).toEqual(["stability-clear"]);
  });
  it("spikes at the share thresholds", () => {
    const withSpikes = (k: number) => { const s = steady(); for (let i = 0; i < k; i++) s[i * 5] = ok(i * 5, 200); return diagnoseStability(session(s)).find((f) => f.id === "stability-spikes")?.severity; };
    expect(withSpikes(1)).toBeUndefined(); // below minimum count
    expect(withSpikes(2)).toBe("notice"); // 2/30 ≈ 6.7% ≥ 5%
    expect(withSpikes(5)).toBe("significant"); // 5/30 ≈ 16.7% ≥ 15%
  });
  it("failures are reported as failed requests, never packet loss", () => {
    const s = steady(); s[3] = bad(3, "timeout");
    const f = diagnoseStability(session(s)).find((x) => x.id === "stability-failures")!;
    expect(f.severity).toBe("notice");
    expect(f.limitation).toContain("not packet loss");
    expect(JSON.stringify(f.evidence)).not.toMatch(/packet loss/i);
    const many = steady(); [1, 2, 3, 4].forEach((i) => { many[i] = bad(i, "network"); });
    expect(diagnoseStability(session(many)).find((x) => x.id === "stability-failures")!.severity).toBe("significant");
  });
  it("variability via p95 spread", () => {
    const s = Array.from({ length: 30 }, (_, i) => ok(i, i < 27 ? 20 : 140));
    expect(diagnoseStability(session(s)).find((f) => f.id === "stability-variability")).toBeDefined();
  });
  it("cancelled or thin sessions → insufficient evidence only", () => {
    const f = diagnoseStability(session(steady(5), { status: "cancelled" }));
    expect(f.map((x) => x.id)).toEqual(["stability-incomplete"]);
    expect(f[0].severity).toBe("insufficient");
  });
  it("background-tab sessions are flagged as interrupted", () => {
    const f = diagnoseStability(session(steady(), { reliability: { hiddenSlots: 4, lateSlots: 0, unreliable: true } }));
    expect(f.some((x) => x.id === "stability-interrupted")).toBe(true);
  });
  it("thresholds are configurable and output deterministic", () => {
    const s = session(steady());
    expect(diagnoseStability(s, { ...STABILITY_THRESHOLDS, jitterNoticeMs: 1 }).some((x) => x.id === "stability-variability")).toBe(true);
    expect(diagnoseStability(s)).toEqual(diagnoseStability(structuredClone(s)));
    expect(diagnoseStability(null)).toEqual([]);
  });
});

describe("Activity Readiness", () => {
  const META = { providerId: "t", endpoint: "t", startedAt: "x", completedAt: "y" };
  const t = (p: Partial<MeasurementResult>): MeasurementResult => ({ ...normalise({ downloadBps: 80e6, uploadBps: 40e6, latencyMs: 20, jitterMs: 4, downLoadedLatencyMs: 30, upLoadedLatencyMs: 28 }, META), ...p });
  const byId = (a: ReturnType<typeof assessActivities>) => Object.fromEntries(a.map((x) => [x.id, x]));
  it("good measurements → suitable, with cited requirements and limitations", () => {
    const a = byId(assessActivities(t({}), session(steady())));
    for (const x of Object.values(a)) {
      expect(x.status).toBe("suitable");
      expect(x.limitations.length).toBeGreaterThan(0);
      expect(x.requirements.length).toBeGreaterThan(0);
    }
    expect(a["4k-streaming"].requirements[0]).toMatchObject({ kind: "published", source: { name: "Netflix recommended speeds" } });
    expect(a["competitive-gaming"].requirements.every((r) => r.kind === "heuristic")).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/guarantee|score|\d+%\s*ready/i);
  });
  it("boundaries: 15 Mbps 4K, 2.6 Mbps upload, 25 Mbps cloud gaming", () => {
    expect(byId(assessActivities(t({ downloadMbps: READINESS.stream4k.downMbps }), null))["4k-streaming"].status).toBe("suitable");
    expect(byId(assessActivities(t({ downloadMbps: 14.9 }), null))["4k-streaming"].status).toBe("limitations");
    expect(byId(assessActivities(t({ uploadMbps: 2.5 }), null))["video-conferencing"].status).toBe("limitations");
    expect(byId(assessActivities(t({ downloadMbps: 24.9 }), null))["cloud-gaming"].status).toBe("limitations");
  });
  it("missing or incomplete measurements → insufficient evidence", () => {
    const a = byId(assessActivities(null, null));
    expect(Object.values(a).every((x) => x.status === "insufficient")).toBe(true);
    expect(byId(assessActivities(t({ completedAt: null }), null))["4k-streaming"].status).toBe("insufficient");
  });
  it("evidence names which session each value came from (never merged silently)", () => {
    const a = byId(assessActivities(t({}), session(steady())));
    expect(a["competitive-gaming"].evidence.map((e) => e.from)).toEqual(expect.arrayContaining(["connection test", "stability monitor"]));
  });
  it("stability failures limit conferencing", () => {
    const s = steady(); [1, 2].forEach((i) => { s[i] = bad(i, "timeout"); });
    expect(byId(assessActivities(t({}), session(s)))["video-conferencing"].status).toBe("limitations");
  });
});

/* ---------- monitor lifecycle on a fake clock ---------- */
function fakeEnv(opts: { latency?: (seq: number) => number | "fail" | "hang"; online?: boolean } = {}) {
  let now = 0, id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const pending: { seq: number; resolve: (s: number) => void; reject: (e: Error) => void }[] = [];
  let offline: (() => void) | null = null;
  let probes = 0, maxConcurrent = 0, inflight = 0, aborted = 0;
  const env: MonitorEnv = {
    now: () => now, wallClock: () => new Date("2026-01-01T00:00:00Z"), online: () => opts.online ?? true, hidden: () => false,
    setTimer: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; }, clearTimer: (t) => { timers.delete(t as number); },
    probe: (url, signal) => new Promise((resolve, reject) => {
      const seq = Number(/r=(-?\d+)/.exec(url)![1]);
      probes++; inflight++; maxConcurrent = Math.max(maxConcurrent, inflight);
      const finish = () => { inflight--; };
      signal.addEventListener("abort", () => { aborted++; finish(); reject(new Error("aborted")); });
      const plan = seq < 0 ? 5 : opts.latency?.(seq) ?? 20;
      if (plan === "hang") return;
      if (plan === "fail") { env.setTimer(() => { finish(); reject(new Error("net")); }, 5); return; }
      env.setTimer(() => { finish(); resolve(200); }, plan);
    }),
    onOffline: (fn) => { offline = fn; return () => { offline = null; }; }, randomId: () => "sid",
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn();
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    }
    now = end; await Promise.resolve();
  };
  return { env, advance, stats: () => ({ probes, maxConcurrent, aborted }), goOffline: () => offline?.(), pending };
}

describe("Stability Monitor lifecycle", () => {
  it("collects one sample per second without overlap and completes", async () => {
    const f = fakeEnv();
    const m = new StabilityMonitor("https://x.invalid/__down?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    expect(m.start(30_000)).toBe(true);
    expect(m.start(30_000)).toBe(false); // one session at a time
    await f.advance(35_000);
    const s = m.state!;
    expect(s.status).toBe("completed");
    expect(s.samples).toHaveLength(30);
    expect(s.metrics.ok).toBe(30);
    expect(s.metrics.medianMs).toBe(20);
    expect(f.stats().maxConcurrent).toBe(1);
    expect(f.stats().probes).toBe(31); // 30 samples + 1 unrecorded warm-up
  });
  it("a slow request makes the next slot 'skipped', never overlapping", async () => {
    const f = fakeEnv({ latency: (seq) => (seq === 3 ? 1500 : 20) });
    const m = new StabilityMonitor("https://x.invalid/?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    m.start(10_000); await f.advance(14_000);
    expect(m.state!.samples.find((s) => s.seq === 4)!.outcome).toBe("skipped");
    expect(m.state!.samples.find((s) => s.seq === 3)!.durationMs).toBe(1500);
    expect(f.stats().maxConcurrent).toBe(1);
  });
  it("hung requests time out at 2 s and are recorded as failures (not packet loss)", async () => {
    const f = fakeEnv({ latency: (seq) => (seq === 2 ? "hang" : 20) });
    const m = new StabilityMonitor("https://x.invalid/?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    m.start(10_000); await f.advance(14_000);
    const s = m.state!;
    expect(s.samples.find((x) => x.seq === 2)!.outcome).toBe("timeout");
    expect(s.samples.find((x) => x.seq === 3)!.outcome).toBe("skipped");
    expect(s.metrics.failed).toBe(1);
  });
  it("cancel aborts the in-flight request, stops the schedule and ignores late results", async () => {
    const f = fakeEnv({ latency: () => 400 });
    const m = new StabilityMonitor("https://x.invalid/?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    m.start(30_000); await f.advance(5_200);
    const before = m.state!.samples.length;
    m.cancel();
    expect(m.state!.status).toBe("cancelled");
    expect(f.stats().aborted).toBeGreaterThan(0);
    await f.advance(30_000);
    expect(m.state!.samples.length).toBe(before);
  });
  it("offline fails the session and keeps genuine samples", async () => {
    const f = fakeEnv();
    const m = new StabilityMonitor("https://x.invalid/?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    m.start(30_000); await f.advance(6_000);
    f.goOffline();
    expect(m.state).toMatchObject({ status: "failed", failure: { kind: "offline" } });
    expect(m.state!.metrics.ok).toBeGreaterThan(3);
  });
  it("refuses to start offline or when no endpoint is configured", () => {
    expect(new StabilityMonitor("https://x.invalid/", { providerId: "t", endpoint: "x" }, fakeEnv({ online: false }).env).start(30_000)).toBe(false);
    expect(new StabilityMonitor(null, { providerId: "t", endpoint: "x" }, fakeEnv().env).start(30_000)).toBe(false);
  });
  it("a repeated session ignores callbacks from the previous one; dispose cleans up", async () => {
    const f = fakeEnv({ latency: () => 300 });
    const m = new StabilityMonitor("https://x.invalid/?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    m.start(30_000); await f.advance(3_100); m.cancel();
    m.start(30_000); await f.advance(1_000);
    expect(m.state!.status).toBe("running");
    expect(m.state!.samples.every((s) => s.seq >= 0)).toBe(true);
    m.dispose();
    await f.advance(40_000);
    expect(m.state!.status).toBe("running"); // disposed: no further transitions or callbacks
  });
  it("a settled old probe cannot release the new session's in-flight slot", async () => {
    const f = fakeEnv();
    const calls: string[] = [];
    let settleFirst: (status: number) => void = () => { throw new Error("Missing first probe"); };
    f.env.probe = (url) => {
      const id = new URL(url).searchParams.get("r")!;
      calls.push(id);
      if (id.startsWith("-1")) return new Promise((resolve) => { f.env.setTimer(() => resolve(200), 5); });
      return new Promise<number>((resolve) => { if (id === "0-1") settleFirst = resolve; });
    };
    const m = new StabilityMonitor("https://x.invalid/?bytes=0", { providerId: "t", endpoint: "x" }, f.env);
    m.start(30_000); await f.advance(10);
    m.cancel(); m.start(30_000); await f.advance(10);
    expect(calls).toEqual(["-1-1", "0-1", "-1-2", "0-2"]);
    settleFirst(200);
    await f.advance(1100);
    expect(calls).not.toContain("1-2");
    expect(m.state?.samples).toMatchObject([{ seq: 1, outcome: "skipped", durationMs: null }]);
    m.dispose();
  });
});
