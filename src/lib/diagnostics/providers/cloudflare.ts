import { resolveProviderConfig } from "../config";
import { LIMITS, maxPayloadBytes, STANDARD_PLAN } from "../profile";
import type { MeasurementKind, MeasurementProvider, ProviderCallbacks, RawSnapshot } from "../types";

/**
 * Adapter for Cloudflare's open-source engine (@cloudflare/speedtest, MIT). The engine loads on demand
 * and connects to the explicitly configured operator-owned origin with both logging paths disabled.
 * Set NEXT_PUBLIC_SPEED_TARGET to an origin serving /__down and /__up (e.g. a self-hosted Cloudflare Worker)
 * to measure against your own endpoint instead.
 */
const config = resolveProviderConfig();

type Engine = InstanceType<typeof import("@cloudflare/speedtest").default>;

export function snapshot(e: Engine): RawSnapshot {
  const r = e.results;
  const safe = <T,>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
  return {
    downloadBps: safe(r.getDownloadBandwidth), uploadBps: safe(r.getUploadBandwidth),
    latencyMs: safe(r.getUnloadedLatency), jitterMs: safe(r.getUnloadedJitter),
    downLoadedLatencyMs: safe(r.getDownLoadedLatency), downLoadedJitterMs: safe(r.getDownLoadedJitter),
    upLoadedLatencyMs: safe(r.getUpLoadedLatency), upLoadedJitterMs: safe(r.getUpLoadedJitter),
    downloadPoints: safe(r.getDownloadBandwidthPoints) ?? [], uploadPoints: safe(r.getUploadBandwidthPoints) ?? [],
    latencyPoints: safe(r.getUnloadedLatencyPoints) ?? [], downLoadedLatencyPoints: safe(r.getDownLoadedLatencyPoints) ?? [],
    upLoadedLatencyPoints: safe(r.getUpLoadedLatencyPoints) ?? [], totalDurationMs: safe(r.getTotalDurationMs),
  };
}

export const cloudflareProvider: MeasurementProvider = {
  id: "self-hosted",
  name: "Self-hosted endpoint",
  endpoint: config.endpoint,
  steps: STANDARD_PLAN.length,
  maxBytes: maxPayloadBytes(STANDARD_PLAN),
  async start(cb: ProviderCallbacks, signal?: AbortSignal) {
    // Defence in depth: the UI already disables Start, but never transfer without an authorised throughput endpoint.
    if (!config.throughputOrigin) throw new Error("No authorised throughput endpoint is configured on this deployment.");
    const { default: SpeedTest } = await import("@cloudflare/speedtest");
    signal?.throwIfAborted();
    const engine: Engine = new SpeedTest({
      autoStart: false,
      measurementTargets: [config.throughputOrigin],
      logAimApiUrl: null,
      logMeasurementApiUrl: null,
      measurements: STANDARD_PLAN,
      measureDownloadLoadedLatency: true,
      measureUploadLoadedLatency: true,
      abortTestDuration: LIMITS.abortTestDurationMs,
      abortRequestDuration: LIMITS.abortRequestDurationMs,
    });
    let cancelled = false;
    engine.onPhaseChange = ({ measurementId, measurement }) => {
      if (cancelled) return;
      const m = measurement as { type: string; bytes?: number };
      const kind: MeasurementKind = m.type === "latency" || m.type === "download" || m.type === "upload" ? m.type : "other";
      cb.onPhase({ index: measurementId, kind, bytes: m.bytes ?? null });
    };
    engine.onResultsChange = () => { if (!cancelled) cb.onResults(snapshot(engine)); };
    engine.onError = (message, status) => { if (!cancelled) cb.onError(String(message), status); };
    engine.onFinish = (results) => {
      if (cancelled) return;
      cb.onFinish(snapshot(engine), { endedEarlyReason: (results.raw?.error as string | undefined) ?? null });
    };
    engine.play();
    return { cancel() { cancelled = true; try { engine.pause(); } catch { /* already stopped */ } } };
  },
};
