import type { BandwidthSample, MeasurementResult, RawSnapshot } from "./types";

/** bits per second → megabits per second (SI: 1 Mbps = 10^6 bit/s), rounded to 2 decimals. */
export function bpsToMbps(bps: unknown): number | null {
  if (typeof bps !== "number" || !Number.isFinite(bps) || bps <= 0) return null;
  return Math.round((bps / 1e6) * 100) / 100;
}

/** A latency/jitter value in ms, or null when missing, non-finite or negative. One decimal. */
export function cleanMs(ms: unknown): number | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  return Number(ms.toFixed(1));
}

function samples(points: RawSnapshot["downloadPoints"]): BandwidthSample[] {
  return (Array.isArray(points) ? points : [])
    .filter((p) => p && Number.isFinite(p.bytes) && p.bytes > 0 && Number.isFinite(p.bps) && p.bps > 0 && Number.isFinite(p.duration) && p.duration > 0)
    .map((p) => ({ bytes: p.bytes, mbps: bpsToMbps(p.bps)!, durationMs: cleanMs(p.duration)!, transferBytes: Number.isFinite(p.transferSize) && (p.transferSize ?? 0) > 0 ? p.transferSize! : null }));
}

/** Latency must be strictly positive: engines report 0 for requests that failed, which is not a measurement. */
export function cleanLatency(ms: unknown): number | null {
  const v = cleanMs(ms);
  return v !== null && v > 0 ? v : null;
}
const msList = (xs: unknown) => (Array.isArray(xs) ? xs.map(cleanLatency).filter((v): v is number => v !== null) : []);

export function normalise(raw: RawSnapshot, meta: { providerId: string; endpoint: string; startedAt: string; completedAt: string | null; endedEarlyReason?: string | null }): MeasurementResult {
  const download = samples(raw.downloadPoints), upload = samples(raw.uploadPoints);
  const r: MeasurementResult = {
    providerId: meta.providerId, endpoint: meta.endpoint, startedAt: meta.startedAt, completedAt: meta.completedAt,
    durationMs: cleanMs(raw.totalDurationMs),
    downloadMbps: bpsToMbps(raw.downloadBps), uploadMbps: bpsToMbps(raw.uploadBps),
    idleLatencyMs: cleanLatency(raw.latencyMs), idleJitterMs: cleanLatency(raw.latencyMs) === null ? null : cleanMs(raw.jitterMs),
    downLoadedLatencyMs: cleanLatency(raw.downLoadedLatencyMs), downLoadedJitterMs: cleanLatency(raw.downLoadedLatencyMs) === null ? null : cleanMs(raw.downLoadedJitterMs),
    upLoadedLatencyMs: cleanLatency(raw.upLoadedLatencyMs), upLoadedJitterMs: cleanLatency(raw.upLoadedLatencyMs) === null ? null : cleanMs(raw.upLoadedJitterMs),
    packetLoss: null,
    samples: {
      download, upload,
      idleLatencyMs: msList(raw.latencyPoints), downLoadedLatencyMs: msList(raw.downLoadedLatencyPoints), upLoadedLatencyMs: msList(raw.upLoadedLatencyPoints),
    },
    transferredBytes: {
      // Download: bytes received (Resource Timing transferSize when reported). Upload: the request payload
      // sent — transferSize there measures the small response, not the upload.
      download: download.reduce((s, p) => s + (p.transferBytes ?? p.bytes), 0),
      upload: upload.reduce((s, p) => s + p.bytes, 0),
    },
    partial: false,
    endedEarlyReason: meta.endedEarlyReason ?? null,
  };
  r.partial = r.endedEarlyReason !== null || [r.downloadMbps, r.uploadMbps, r.idleLatencyMs].some((v) => v === null);
  return r;
}
