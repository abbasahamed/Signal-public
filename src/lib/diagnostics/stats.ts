import type { StabilityMetrics, StabilitySample } from "./types";

/** Median (mean of the two middle values for even n). */
export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Nearest-rank percentile (p in (0,1]): the smallest value with at least p·n values ≤ it. */
export function percentile(xs: readonly number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length, Math.max(1, Math.ceil(p * s.length))) - 1];
}
/** Mean absolute difference between consecutive values (order matters). */
export function meanAbsDiff(xs: readonly number[]): number | null {
  if (xs.length < 2) return null;
  let t = 0;
  for (let i = 1; i < xs.length; i++) t += Math.abs(xs[i] - xs[i - 1]);
  return t / (xs.length - 1);
}
/** A sample is a spike when it reaches max(2 × median, median + 50 ms). Documented heuristic. */
export const spikeThreshold = (med: number) => Math.max(2 * med, med + 50);

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

export function stabilityMetrics(samples: readonly StabilitySample[]): StabilityMetrics {
  const ok = samples.filter((s) => s.outcome === "ok" && s.durationMs !== null && Number.isFinite(s.durationMs) && s.durationMs > 0);
  const vals = ok.map((s) => s.durationMs!);
  const failed = samples.filter((s) => s.outcome === "timeout" || s.outcome === "network" || s.outcome === "http").length;
  const skipped = samples.filter((s) => s.outcome === "skipped").length;
  const med = median(vals);
  const thr = med === null ? null : spikeThreshold(med);
  const attempted = ok.length + failed;
  return {
    slots: samples.length, ok: ok.length, failed, skipped,
    minMs: r1(vals.length ? Math.min(...vals) : null), medianMs: r1(med), p95Ms: r1(percentile(vals, 0.95)), maxMs: r1(vals.length ? Math.max(...vals) : null),
    jitterMs: r1(meanAbsDiff(vals)),
    spikeThresholdMs: r1(thr),
    spikeSeqs: thr === null ? [] : ok.filter((s) => s.durationMs! >= thr).map((s) => s.seq),
    failureRate: attempted ? failed / attempted : null,
  };
}
