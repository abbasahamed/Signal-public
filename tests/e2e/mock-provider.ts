/**
 * Deterministic MOCK measurement provider for automated tests — TEST DATA, not measurements.
 * Injected via window.__SIGNAL_TEST_PROVIDER__ before the app loads. Mode is read from
 * window.__SIGNAL_TEST_MODE ("complete" | "slow" | "error" | "bufferbloat").
 */
export const mockProviderScript = () => {
  type CB = { onPhase: (p: unknown) => void; onResults: (s: unknown) => void; onFinish: (s: unknown, i: unknown) => void; onError: (m: string, st?: number) => void };
  const w = window as unknown as { __SIGNAL_TEST_PROVIDER__: unknown; __SIGNAL_TEST_MODE?: string; __mockStarts: number; __mockCancels: number };
  w.__mockStarts = 0; w.__mockCancels = 0;
  const pts = (n: number, base: number) => Array.from({ length: n }, (_, i) => base + ((i * 7) % 5));
  const healthy = {
    downloadBps: 95_400_000, uploadBps: 31_200_000, latencyMs: 21.4, jitterMs: 3.2,
    downLoadedLatencyMs: 38.1, downLoadedJitterMs: 6.4, upLoadedLatencyMs: 35.6, upLoadedJitterMs: 5.2,
    downloadPoints: [1, 2, 3, 4, 5, 6].map((i) => ({ bytes: 1e6, bps: (60 + i * 7) * 1e6, duration: 120 + i, transferSize: 1e6 })),
    uploadPoints: [1, 2, 3, 4].map((i) => ({ bytes: 1e6, bps: (20 + i * 3) * 1e6, duration: 300 + i })),
    latencyPoints: pts(20, 19), downLoadedLatencyPoints: pts(8, 36), upLoadedLatencyPoints: pts(6, 34), totalDurationMs: 9_800,
  };
  const bloat = { ...healthy, uploadBps: 2_100_000, downLoadedLatencyMs: 312.5, downLoadedLatencyPoints: pts(8, 300),
    uploadPoints: [{ bytes: 1e5, bps: 2.1e6, duration: 380 }] };
  w.__SIGNAL_TEST_PROVIDER__ = {
    id: "mock", name: "Test provider", endpoint: "mock.test.invalid", steps: 3, maxBytes: { download: 46_900_000, upload: 24_600_000 },
    start(cb: CB) {
      w.__mockStarts++;
      const mode = w.__SIGNAL_TEST_MODE ?? "complete";
      const data = mode === "bufferbloat" ? bloat : healthy;
      const gap = mode === "slow" ? 700 : 120;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const at = (ms: number, f: () => void) => timers.push(setTimeout(f, ms));
      at(gap, () => { cb.onPhase({ index: 0, kind: "latency", bytes: null }); cb.onResults({ latencyMs: data.latencyMs, jitterMs: data.jitterMs, latencyPoints: data.latencyPoints }); });
      at(gap * 2, () => cb.onPhase({ index: 1, kind: "download", bytes: 1e6 }));
      if (mode === "error") { at(gap * 3, () => { for (let i = 0; i < 4; i++) cb.onError("Failed to fetch", 503); }); }
      else {
        at(gap * 3, () => { cb.onResults({ ...data, uploadBps: undefined, uploadPoints: [] }); cb.onPhase({ index: 2, kind: "upload", bytes: 1e6 }); });
        at(gap * 4, () => cb.onFinish(data, { endedEarlyReason: null }));
      }
      return Promise.resolve({ cancel() { w.__mockCancels++; timers.forEach(clearTimeout); } });
    },
  };
};

/**
 * Deterministic MOCK latency probe for the Stability Monitor — TEST DATA, not measurements.
 * Fixture from window.__SIGNAL_TEST_STAB: "steady" | "spiky" (spikes, failures, a hang → timeout + skipped slot, an HTTP 503).
 */
export const mockProbeScript = () => {
  const w = window as unknown as Record<string, unknown> & { __probeCalls: number; __probeMax: number; __probeAborts: number; __SIGNAL_TEST_STAB?: string };
  w.__probeCalls = 0; w.__probeMax = 0; w.__probeAborts = 0;
  let inflight = 0;
  w.__SIGNAL_TEST_PROBE__ = (url: string, signal: AbortSignal) => new Promise<number>((resolve, reject) => {
    const seq = Number(/r=(-?\d+)-/.exec(url)?.[1] ?? 0);
    const fx = w.__SIGNAL_TEST_STAB ?? "steady";
    w.__probeCalls++; inflight++; w.__probeMax = Math.max(w.__probeMax, inflight);
    let settled = false;
    const settle = (f: () => void) => { if (settled) return; settled = true; inflight--; f(); };
    let plan: number | "fail" | "hang" | "http" = 20 + (seq % 4) * 3;
    if (fx === "spiky") {
      if ([6, 14, 15, 22].includes(seq)) plan = 240;
      if ([9, 24].includes(seq)) plan = "fail";
      if (seq === 18) plan = "hang";
      if (seq === 27) plan = "http";
    }
    if (seq < 0) plan = 12;
    signal.addEventListener("abort", () => settle(() => { w.__probeAborts++; reject(new DOMException("Aborted", "AbortError")); }));
    if (plan === "hang") return;
    const delay = plan === "fail" ? 30 : plan === "http" ? 25 : plan;
    setTimeout(() => settle(() => (plan === "fail" ? reject(new TypeError("Failed to fetch")) : resolve(plan === "http" ? 503 : 200))), delay);
  });
};
