import type { ActivityAssessment, MeasurementResult, Requirement, StabilitySession } from "./types";

/**
 * Activity Readiness: explainable, deterministic checks of genuine measurements against published service
 * guidance (cited) and Signal's own heuristics (labelled). Never a guarantee, score or ranking.
 */
const SRC = {
  zoom: { name: "Zoom bandwidth guidance", url: "https://library.zoom.com/admin-corner/network-management/quality-of-service-and-network-best-practices-explainer/calculating-bandwidth-usage-for-zoom-meetings-and-phone" },
  teams: { name: "Microsoft Teams network requirements", url: "https://learn.microsoft.com/microsoftteams/prepare-network" },
  netflix: { name: "Netflix recommended speeds", url: "https://help.netflix.com/en/node/306" },
  gfn: { name: "NVIDIA GeForce NOW system requirements", url: "https://www.nvidia.com/en-us/geforce-now/system-reqs/" },
};
export const READINESS = {
  conf: { upMbps: 2.6, downMbps: 1.8, rttMs: 100, jitterMs: 30 },
  stream4k: { downMbps: 15 },
  gaming: { latencyMs: 50, jitterMs: 15, loadedIncreaseMs: 60, failureRate: 0.02 },
  cloud: { downMbps: 25, latencyMs: 80, jitterMs: 30, loadedIncreaseMs: 60 },
  downloads: { comfortableMbps: 25, referenceGB: 50 },
  stabilityFailureRate: 0.05,
} as const;

const f1 = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
type Ev = ActivityAssessment["evidence"][number];
const PATH = "Measured to the measurement endpoint, not to this service’s own servers.";

export function assessActivities(t: MeasurementResult | null, s: StabilitySession | null): ActivityAssessment[] {
  const done = t && t.completedAt ? t : null; // only completed connection tests count
  const stab = s && s.status === "completed" && s.metrics.ok >= 10 && !s.reliability.unreliable ? s : null;
  const ev: Record<string, Ev | null> = {
    down: done?.downloadMbps != null ? { label: "Download", value: `${f1(done.downloadMbps)} Mbps`, from: "connection test" } : null,
    up: done?.uploadMbps != null ? { label: "Upload", value: `${f1(done.uploadMbps)} Mbps`, from: "connection test" } : null,
    idle: done?.idleLatencyMs != null ? { label: "Idle latency", value: `${Math.round(done.idleLatencyMs)} ms`, from: "connection test" } : null,
    jitter: done?.idleJitterMs != null ? { label: "Jitter", value: `${Math.round(done.idleJitterMs)} ms`, from: "connection test" } : null,
    loaded: done && done.idleLatencyMs != null && done.downLoadedLatencyMs != null && done.upLoadedLatencyMs != null
      ? { label: "Worst loaded increase", value: `+${Math.round(Math.max(done.downLoadedLatencyMs, done.upLoadedLatencyMs) - done.idleLatencyMs)} ms`, from: "connection test" } : null,
    p95: stab?.metrics.p95Ms != null ? { label: "Stability p95 / median", value: `${Math.round(stab.metrics.p95Ms)} / ${Math.round(stab.metrics.medianMs!)} ms`, from: "stability monitor" } : null,
    fail: stab?.metrics.failureRate != null ? { label: "Failed requests", value: `${stab.metrics.failed} of ${stab.metrics.ok + stab.metrics.failed}`, from: "stability monitor" } : null,
  };
  const loadedInc = ev.loaded ? Math.max(done!.downLoadedLatencyMs!, done!.upLoadedLatencyMs!) - done!.idleLatencyMs! : null;
  const stabFail = stab?.metrics.failureRate ?? null;
  const pick = (...keys: string[]) => keys.map((k) => ev[k]).filter((x): x is Ev => !!x);
  const noStab = stab ? [] : ["Short-term variation needs a completed Stability Monitor session with reliable timing and at least 10 valid samples."];
  const out: ActivityAssessment[] = [];

  // HD video conferencing
  {
    const R = READINESS.conf;
    const reqs: Requirement[] = [
      { text: `720p group video: ${R.upMbps} Mbps up / ${R.downMbps} Mbps down`, kind: "published", source: SRC.zoom },
      { text: `Round-trip latency under ${R.rttMs} ms and jitter under ${R.jitterMs} ms (Teams, to Microsoft’s network edge)`, kind: "published", source: SRC.teams },
      { text: `Request failures in the Stability Monitor under ${READINESS.stabilityFailureRate * 100}%`, kind: "heuristic", source: null },
    ];
    const need = [done?.uploadMbps, done?.downloadMbps, done?.idleLatencyMs];
    const issues: string[] = [];
    if (done?.uploadMbps != null && done.uploadMbps < R.upMbps) issues.push(`Upload is below ${R.upMbps} Mbps; your outgoing video may drop to a lower quality.`);
    if (done?.downloadMbps != null && done.downloadMbps < R.downMbps) issues.push(`Download is below ${R.downMbps} Mbps.`);
    if (done?.idleLatencyMs != null && done.idleLatencyMs >= R.rttMs) issues.push(`Latency is at or above ${R.rttMs} ms; conversation may feel delayed.`);
    if (done?.idleJitterMs != null && done.idleJitterMs >= R.jitterMs) issues.push(`Jitter is at or above ${R.jitterMs} ms; audio may break up.`);
    if (stabFail != null && stabFail >= READINESS.stabilityFailureRate) issues.push("Some short requests failed during monitoring; calls may freeze briefly.");
    out.push(build("video-conferencing", "HD video conferencing", need, issues, pick("up", "down", "idle", "jitter", "fail"), reqs,
      [PATH, ...noStab], issues.length ? "Use a cable or sit closer to Wi-Fi, pause uploads and backups during calls, or turn off your outgoing video if it degrades." : "Keep large uploads paused during important calls."));
  }
  // 4K streaming
  {
    const R = READINESS.stream4k;
    const issues = done?.downloadMbps != null && done.downloadMbps < R.downMbps ? [`Download is below ${R.downMbps} Mbps; services will step down to HD.`] : [];
    out.push(build("4k-streaming", "4K video streaming", [done?.downloadMbps], issues, pick("down"),
      [{ text: `Ultra HD (4K): ${R.downMbps} Mbps or higher`, kind: "published", source: SRC.netflix }],
      [PATH, "Streaming services adapt quality and use their own CDNs; other people on the network share the same capacity."],
      issues.length ? "Choose HD instead of 4K, or stream when fewer devices are busy." : "Other heavy use at the same time can still lower the picture quality."));
  }
  // Competitive gaming (no universal published requirement → Signal heuristic)
  {
    const R = READINESS.gaming;
    const issues: string[] = [];
    if (done?.idleLatencyMs != null && done.idleLatencyMs > R.latencyMs) issues.push(`Latency above ${R.latencyMs} ms to the measurement endpoint.`);
    if (done?.idleJitterMs != null && done.idleJitterMs > R.jitterMs) issues.push(`Jitter above ${R.jitterMs} ms.`);
    if (loadedInc != null && loadedInc > R.loadedIncreaseMs) issues.push(`Latency rises by more than ${R.loadedIncreaseMs} ms when the line is busy.`);
    if (stabFail != null && stabFail > R.failureRate) issues.push("Requests failed during monitoring.");
    out.push(build("competitive-gaming", "Competitive gaming", [done?.idleLatencyMs, done?.idleJitterMs], issues, pick("idle", "jitter", "loaded", "p95", "fail"),
      [{ text: `Idle latency ≤ ${R.latencyMs} ms, jitter ≤ ${R.jitterMs} ms, loaded increase ≤ ${R.loadedIncreaseMs} ms, failures ≤ ${R.failureRate * 100}%`, kind: "heuristic", source: null }],
      ["Game latency depends on the distance to the specific game server, which this test does not measure.", ...noStab],
      issues.length ? "Use a wired connection, avoid downloads while playing, and pick the nearest game region." : "Choose the nearest game server region; this test cannot see game servers."));
  }
  // Cloud gaming
  {
    const R = READINESS.cloud;
    const issues: string[] = [];
    if (done?.downloadMbps != null && done.downloadMbps < R.downMbps) issues.push(`Download is below ${R.downMbps} Mbps (1080p60).`);
    if (done?.idleLatencyMs != null && done.idleLatencyMs >= R.latencyMs) issues.push(`Latency is at or above ${R.latencyMs} ms.`);
    if (done?.idleJitterMs != null && done.idleJitterMs >= R.jitterMs) issues.push(`Jitter is at or above ${R.jitterMs} ms.`);
    if (loadedInc != null && loadedInc > R.loadedIncreaseMs) issues.push(`Latency rises by more than ${R.loadedIncreaseMs} ms under load.`);
    out.push(build("cloud-gaming", "Cloud gaming", [done?.downloadMbps, done?.idleLatencyMs], issues, pick("down", "idle", "jitter", "loaded", "p95"),
      [
        { text: `1080p at 60 FPS: ${R.downMbps} Mbps`, kind: "published", source: SRC.gfn },
        { text: `Latency under ${R.latencyMs} ms to the service’s data centre (under 40 ms recommended)`, kind: "published", source: SRC.gfn },
        { text: `Jitter under ${R.jitterMs} ms and loaded increase ≤ ${R.loadedIncreaseMs} ms`, kind: "heuristic", source: null },
      ],
      ["The latency requirement applies to the cloud-gaming data centre; this test measures a different endpoint.", ...noStab],
      issues.length ? "Use Ethernet or 5 GHz Wi-Fi, lower the stream resolution, and stop other transfers." : "Use Ethernet or 5 GHz Wi-Fi for the steadiest stream."));
  }
  // Large downloads
  {
    const R = READINESS.downloads;
    const hours = done?.downloadMbps ? (R.referenceGB * 8e9) / (done.downloadMbps * 1e6) / 3600 : null;
    const issues = done?.downloadMbps != null && done.downloadMbps < R.comfortableMbps
      ? [hours === null ? "Throughput is too low for a reliable download time estimate." : `At this rate a ${R.referenceGB} GB download takes about ${hours.toFixed(1)} hours.`]
      : [];
    out.push(build("large-downloads", "Large downloads", [done?.downloadMbps], issues,
      [...pick("down"), ...(hours != null ? [{ label: `${R.referenceGB} GB at this rate`, value: `≈ ${hours < 1 ? `${Math.round(hours * 60)} min` : `${hours.toFixed(1)} h`}`, from: "connection test" as const }] : [])],
      [{ text: `${R.comfortableMbps} Mbps or more keeps a ${R.referenceGB} GB download under about 4½ hours`, kind: "heuristic", source: null }],
      [PATH, "Download servers, time of day and other users all change the real rate."],
      issues.length ? "Schedule big downloads overnight and avoid them during calls or gaming (they raise latency)." : "Large downloads can still raise latency for calls on the same network."));
  }
  return out;
}

function build(id: ActivityAssessment["id"], activity: string, required: (number | null | undefined)[], issues: string[], evidence: Ev[],
  requirements: Requirement[], limitations: string[], recommendation: string): ActivityAssessment {
  const missing = required.some((v) => v === null || v === undefined);
  return {
    id, activity, status: missing ? "insufficient" : issues.length ? "limitations" : "suitable",
    evidence, requirements,
    limitations: missing ? ["A required measurement is missing: run the connection test to completion.", ...limitations] : [...issues, ...limitations],
    recommendation: missing ? "Run the connection test, then check again." : recommendation,
  };
}
