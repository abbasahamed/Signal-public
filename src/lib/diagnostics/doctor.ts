import type { MeasurementResult } from "./types";

/**
 * Connection Doctor: deterministic, explainable rules over a completed measurement. No scores, no root-cause
 * claims. Thresholds are documented in docs/MEASUREMENT_METHODOLOGY.md and can be overridden per call.
 */
export interface Thresholds {
  idleLatencyNoticeMs: number; idleLatencySignificantMs: number;
  loadedIncreaseNoticeMs: number; loadedIncreaseSignificantMs: number;
  jitterNoticeMs: number; jitterSignificantMs: number;
  downloadNoticeMbps: number; downloadSignificantMbps: number;
  uploadNoticeMbps: number; uploadSignificantMbps: number;
}
export const DEFAULT_THRESHOLDS: Thresholds = {
  idleLatencyNoticeMs: 100, idleLatencySignificantMs: 200,
  loadedIncreaseNoticeMs: 60, loadedIncreaseSignificantMs: 200,
  jitterNoticeMs: 30, jitterSignificantMs: 60,
  downloadNoticeMbps: 10, downloadSignificantMbps: 3,
  uploadNoticeMbps: 3, uploadSignificantMbps: 1,
};

export type Severity = "significant" | "notice" | "insufficient" | "clear";
export interface Finding {
  id: string;
  severity: Severity;
  observation: string;
  evidence: { label: string; value: string }[];
  explanation: string;
  action: string;
  limitation: string;
}

const ms = (v: number) => `${Math.round(v)} ms`;
const mbps = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} Mbps`;
const ORDER: Record<Severity, number> = { significant: 0, notice: 1, insufficient: 2, clear: 3 };
const PATH = "Measured over HTTP to one endpoint; other services may behave differently.";

export function diagnose(r: MeasurementResult | null, t: Thresholds = DEFAULT_THRESHOLDS): Finding[] {
  if (!r) return [];
  const out: Finding[] = [];
  const missing = (label: string, id: string) => out.push({
    id: `missing-${id}`, severity: "insufficient", observation: `${label} was not measured`,
    evidence: [{ label: "Result", value: "Not available" }],
    explanation: r.endedEarlyReason ? `The test ended early (${r.endedEarlyReason}).` : "This stage did not produce a valid measurement.",
    action: "Run the test again on a stable connection; keep this tab open until it finishes.",
    limitation: "No conclusion is drawn from a missing measurement.",
  });

  if (r.idleLatencyMs === null) missing("Idle latency", "idle-latency");
  else if (r.idleLatencyMs >= t.idleLatencyNoticeMs) {
    const sig = r.idleLatencyMs >= t.idleLatencySignificantMs;
    out.push({
      id: "idle-latency", severity: sig ? "significant" : "notice", observation: "Idle latency is high",
      evidence: [{ label: "Idle latency", value: ms(r.idleLatencyMs) }, { label: "Threshold", value: ms(sig ? t.idleLatencySignificantMs : t.idleLatencyNoticeMs) }],
      explanation: "Each request takes long to start even when the connection is quiet. Distance to the endpoint, a busy or long access path, or Wi-Fi conditions can contribute.",
      action: "Try a wired or closer Wi-Fi connection, pause other heavy transfers, and compare with another network if you can.",
      limitation: PATH,
    });
  }

  const loaded = (label: string, id: string, value: number | null, dir: string) => {
    if (value === null) { missing(label, id); return; }
    if (r.idleLatencyMs === null) return;
    const inc = value - r.idleLatencyMs;
    if (inc < t.loadedIncreaseNoticeMs) return;
    const sig = inc >= t.loadedIncreaseSignificantMs;
    out.push({
      id, severity: sig ? "significant" : "notice", observation: `Latency rises substantially during ${dir}`,
      evidence: [{ label: "Idle", value: ms(r.idleLatencyMs) }, { label: `During ${dir}`, value: ms(value) }, { label: "Increase", value: `+${ms(inc)}` }],
      explanation: "When the line is busy, requests wait longer. This pattern is consistent with queueing or congestion somewhere on the path (often called bufferbloat).",
      action: dir === "upload"
        ? "Calls and games may stutter while something uploads (backups, cloud sync). Schedule large uploads, or enable Smart Queue Management/QoS on your router if it supports it."
        : "Calls and games may stutter during large downloads or streaming. Pause big downloads during calls, or enable Smart Queue Management/QoS on your router if it supports it.",
      limitation: `${PATH} The test cannot tell which device or network segment is queueing.`,
    });
  };
  loaded("Latency under download", "download-loaded-latency", r.downLoadedLatencyMs, "download");
  loaded("Latency under upload", "upload-loaded-latency", r.upLoadedLatencyMs, "upload");

  if (r.idleJitterMs !== null && r.idleJitterMs >= t.jitterNoticeMs) {
    const sig = r.idleJitterMs >= t.jitterSignificantMs;
    out.push({
      id: "jitter", severity: sig ? "significant" : "notice", observation: "Latency varies a lot between requests",
      evidence: [{ label: "Idle jitter", value: ms(r.idleJitterMs) }, { label: "Samples", value: String(r.samples.idleLatencyMs.length) }],
      explanation: "Jitter here is the average change between consecutive latency samples. Large variation makes real-time use feel inconsistent.",
      action: "Move closer to the Wi-Fi access point or use a cable, and check for other devices streaming or syncing.",
      limitation: `${PATH} Based on ${r.samples.idleLatencyMs.length} samples at one moment.`,
    });
  }

  const tput = (dir: "download" | "upload", value: number | null, notice: number, significant: number) => {
    const label = dir === "download" ? "Download throughput" : "Upload throughput";
    if (value === null) { missing(label, dir); return; }
    if (value >= notice) return;
    const sig = value < significant;
    out.push({
      id: `${dir}-throughput`, severity: sig ? "significant" : "notice", observation: `${label} is limited`,
      evidence: [{ label, value: mbps(value) }, { label: "Reference", value: `under ${mbps(sig ? significant : notice)}` }],
      explanation: dir === "download"
        ? "At this rate, HD streaming, large downloads or several people online at once may be slow."
        : "At this rate, HD video calls, screen sharing and uploading photos or files may be affected.",
      action: "Repeat the test at another time, close other transfers, and check whether your plan’s advertised speed is higher. If it repeatedly falls short, share these results with your provider.",
      limitation: `${PATH} A single test is a snapshot; throughput varies with time of day and load.`,
    });
  };
  tput("download", r.downloadMbps, t.downloadNoticeMbps, t.downloadSignificantMbps);
  tput("upload", r.uploadMbps, t.uploadNoticeMbps, t.uploadSignificantMbps);

  if (out.length === 0) out.push({
    id: "clear", severity: "clear", observation: "No issues found by these checks",
    evidence: [{ label: "Checks", value: "Latency, loaded latency, jitter, download, upload" }],
    explanation: "Every measured value is within the thresholds Signal uses.",
    action: "If something still feels slow, run the test while the problem is happening.",
    limitation: `${PATH} This is not a quality score.`,
  });
  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.id.localeCompare(b.id));
}

/* ---------- Stability rules (Phase 04.1) ---------- */
export interface StabilityThresholds {
  minOkSamples: number;
  spikeShareNotice: number; spikeShareSignificant: number; spikeMinCount: number;
  jitterNoticeMs: number; jitterSignificantMs: number;
  tailSpreadNoticeMs: number; tailSpreadSignificantMs: number;
  failureNotice: number; failureSignificant: number;
}
export const STABILITY_THRESHOLDS: StabilityThresholds = {
  minOkSamples: 10,
  spikeShareNotice: 0.05, spikeShareSignificant: 0.15, spikeMinCount: 2,
  jitterNoticeMs: 30, jitterSignificantMs: 60,
  tailSpreadNoticeMs: 100, tailSpreadSignificantMs: 250,
  failureNotice: 0.02, failureSignificant: 0.1,
};

const SPATH = "HTTP request time to one endpoint over a short window; not ICMP ping and not network-layer round-trip time.";

export function diagnoseStability(s: import("./types").StabilitySession | null, t: StabilityThresholds = STABILITY_THRESHOLDS): Finding[] {
  if (!s || s.status === "running") return [];
  const m = s.metrics, out: Finding[] = [];
  if (s.status !== "completed" || m.ok < t.minOkSamples) {
    out.push({
      id: "stability-incomplete", severity: "insufficient", observation: "Not enough samples to judge stability",
      evidence: [{ label: "Successful samples", value: `${m.ok} of ${m.slots}` }, { label: "Session", value: s.status }],
      explanation: s.status === "cancelled" ? "The session was cancelled." : s.failure ? s.failure.message : `At least ${t.minOkSamples} successful samples are needed.`,
      action: "Start a new session and keep this tab in front until it finishes.", limitation: "No conclusion is drawn from too few samples.",
    });
  }
  if (s.reliability.unreliable) {
    out.push({
      id: "stability-interrupted", severity: "insufficient", observation: "Sampling was interrupted",
      evidence: [{ label: "Background slots", value: String(s.reliability.hiddenSlots) }, { label: "Late slots", value: String(s.reliability.lateSlots) }],
      explanation: "Browsers slow down timers when a tab is in the background or the device is busy, so some timings may be unreliable.",
      action: "Keep the tab visible and the device awake, then run again.", limitation: "Affected samples are kept but flagged; nothing is filled in.",
    });
  }
  if (out.some((f) => f.id === "stability-incomplete")) return out;
  const attempted = m.ok + m.failed;
  if (m.failureRate !== null && m.failureRate >= t.failureNotice) {
    out.push({
      id: "stability-failures", severity: m.failureRate >= t.failureSignificant ? "significant" : "notice", observation: "Some requests failed",
      evidence: [{ label: "Failed", value: `${m.failed} of ${attempted}` }, { label: "Timeout", value: `${s.timeoutMs / 1000} s` }],
      explanation: "Short requests timed out or could not connect. Brief drop-outs, Wi-Fi interference or an overloaded link can cause this.",
      action: "Check Wi-Fi signal or use a cable, restart the router if it persists, and compare at another time.",
      limitation: `${SPATH} Failed requests are not packet loss.`,
    });
  }
  const spikes = m.spikeSeqs.length, share = m.ok ? spikes / m.ok : 0;
  if (spikes >= t.spikeMinCount && share >= t.spikeShareNotice) {
    out.push({
      id: "stability-spikes", severity: share >= t.spikeShareSignificant ? "significant" : "notice", observation: "Latency spikes occurred",
      evidence: [{ label: "Spikes", value: `${spikes} of ${m.ok}` }, { label: "Spike threshold", value: `${Math.round(m.spikeThresholdMs!)} ms` }, { label: "Max", value: `${Math.round(m.maxMs!)} ms` }],
      explanation: "Some requests took more than twice the usual time (and at least 50 ms longer). Other traffic, Wi-Fi retries or congestion can cause short spikes.",
      action: "Pause other heavy use and repeat; if spikes persist, try a cable or move closer to the access point.", limitation: SPATH,
    });
  }
  const spread = m.p95Ms !== null && m.medianMs !== null ? m.p95Ms - m.medianMs : null;
  const varSig = (m.jitterMs ?? 0) >= t.jitterSignificantMs || (spread ?? 0) >= t.tailSpreadSignificantMs;
  if ((m.jitterMs ?? 0) >= t.jitterNoticeMs || (spread ?? 0) >= t.tailSpreadNoticeMs) {
    out.push({
      id: "stability-variability", severity: varSig ? "significant" : "notice", observation: "Latency varies a lot over time",
      evidence: [{ label: "Jitter", value: `${Math.round(m.jitterMs ?? 0)} ms` }, { label: "p95 − median", value: `${Math.round(spread ?? 0)} ms` }],
      explanation: "Response times swing between consecutive requests, which makes calls and games feel uneven.",
      action: "Move closer to Wi-Fi or use a cable, and check for devices streaming or syncing.", limitation: SPATH,
    });
  }
  if (!out.length) out.push({
    id: "stability-clear", severity: "clear", observation: "Latency stayed steady during this window",
    evidence: [{ label: "Median / p95", value: `${Math.round(m.medianMs!)} / ${Math.round(m.p95Ms!)} ms` }, { label: "Failed", value: `0 of ${attempted}` }],
    explanation: "No spikes, failures or high variation by these checks.", action: "If problems come and go, monitor while they happen.",
    limitation: `${SPATH} Not a quality score.`,
  });
  const ORDER2: Record<Severity, number> = { significant: 0, notice: 1, insufficient: 2, clear: 3 };
  return out.sort((a, b) => ORDER2[a.severity] - ORDER2[b.severity] || a.id.localeCompare(b.id));
}
