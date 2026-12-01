"use client";

import { ChevronDown, ExternalLink, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { resolveProviderConfig } from "@/lib/diagnostics/config";
import { diagnoseStability, STABILITY_THRESHOLDS, type Finding } from "@/lib/diagnostics/doctor";
import { assessActivities } from "@/lib/diagnostics/readiness";
import { browserMonitorEnv, DURATIONS, STABILITY_DEFAULTS, StabilityMonitor } from "@/lib/diagnostics/stability";
import type { ActivityAssessment, MeasurementResult, ReadinessStatus, StabilitySample, StabilitySession } from "@/lib/diagnostics/types";
import { ErrorState, SegmentedControl } from "./ui";

declare global {
  /** Test seam: Playwright injects a deterministic latency probe. Production never sets this. */
  interface Window { __SIGNAL_TEST_PROBE__?: (url: string, signal: AbortSignal) => Promise<number> }
}

const TEST_URL = "https://mock.test.invalid/__down?bytes=0";
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const ms = (v: number | null) => (v === null ? "—" : `${Math.round(v)}`);

/** Where stability samples go: the configured endpoint, or the mock in tests. */
export function stabilityTarget() {
  if (typeof window !== "undefined" && window.__SIGNAL_TEST_PROBE__) return { url: TEST_URL, providerId: "mock", endpoint: "mock.test.invalid" };
  const cfg = resolveProviderConfig();
  return { url: cfg.latencyUrl, providerId: cfg.mode, endpoint: cfg.endpoint };
}

export function useStability(active: boolean) {
  const ref = useRef<StabilityMonitor | null>(null);
  const [state, setState] = useState<StabilitySession | null>(null);
  useEffect(() => {
    const t = stabilityTarget();
    const env = browserMonitorEnv();
    if (window.__SIGNAL_TEST_PROBE__) env.probe = window.__SIGNAL_TEST_PROBE__;
    const m = new StabilityMonitor(t.url, { providerId: t.providerId, endpoint: t.endpoint }, env);
    ref.current = m;
    const off = m.subscribe(setState);
    return () => { off(); m.dispose(); ref.current = null; };
  }, []);
  // Leaving Diagnose cancels: map tiles loading elsewhere would distort the samples.
  useEffect(() => { if (!active) ref.current?.cancel(); }, [active]);
  return { state, monitor: ref };
}

/* ---------- controls (right column of the header) ---------- */
const STAB_STATUS = { ready: "Ready", running: "Monitoring", completed: "Completed", cancelled: "Cancelled", failed: "Stopped" } as const;

export function StabilityControl({ state, onStart, onCancel, endpoint, available, blocked }: {
  state: StabilitySession | null; onStart: (d: number) => void; onCancel: () => void; endpoint: string; available: boolean; blocked: boolean;
}) {
  const [duration, setDuration] = useState<string>(String(DURATIONS[0]));
  const phase = state?.status ?? "ready";
  const running = phase === "running";
  const d = Number(duration);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const elapsed = Math.min(state?.plannedDurationMs ?? 0, state?.elapsedMs ?? 0);
  return (
    <div className="diag-control" data-testid="stab-control">
      {!running ? (
        <>
          <SegmentedControl label="Monitoring duration" value={duration} testId="stab-duration"
            options={DURATIONS.map((x) => ({ value: String(x), label: `${x / 1000} seconds` }))} onChange={setDuration} />
          <button type="button" className="btn btn--primary btn--lg" data-testid="stab-start" disabled={!available || blocked}
            onClick={() => { onStart(d); statusRef.current?.focus(); }}>
            {phase === "ready" ? <Play size={16} aria-hidden /> : <RotateCcw size={16} aria-hidden />}
            {phase === "ready" ? "Start monitoring" : "Monitor again"}
          </button>
          <p className="diag-consent" data-testid="stab-consent">
            {available
              ? <>Sends one empty request per second to <b>{endpoint}</b> for {d / 1000} s, under <b className="num">{d === 30_000 ? "75" : "150"} KB</b> in total. No location or identifiers; results stay in this tab.</>
              : <>Measurement is turned off on this deployment until an authorised or self-hosted endpoint is configured.</>}
          </p>
        </>
      ) : (
        <>
          <div className="diag-run-row">
            <button type="button" className="btn btn--primary btn--lg" disabled aria-disabled="true">Monitoring…</button>
            <button type="button" className="btn btn--secondary btn--lg" data-testid="stab-cancel" onClick={onCancel}><Square size={14} aria-hidden />Cancel</button>
          </div>
          <div className="stab-progress" aria-hidden><i style={{ transform: `scaleX(${state ? elapsed / state.plannedDurationMs : 0})` }} /></div>
        </>
      )}
      <p className="diag-status" role="status" tabIndex={-1} ref={statusRef} data-testid="stab-status" data-phase={phase}>
        <span className="diag-status-label">{STAB_STATUS[phase]}</span>
        {running && state && <span className="num"> · {Math.floor(elapsed / 1000)} of {state.plannedDurationMs / 1000} s · {state.metrics.ok + state.metrics.failed} samples</span>}
        {!running && state && phase !== "failed" && <span className="num"> · {state.metrics.ok + state.metrics.failed + state.metrics.skipped} of {state.plannedDurationMs / state.intervalMs} slots, started {clock(state.startedAt)}</span>}
      </p>
    </div>
  );
}

/* ---------- timeline: drawn in real pixels so markers never stretch ---------- */
function niceMax(v: number) {
  const steps = [50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000];
  return steps.find((s) => s >= v) ?? Math.ceil(v / 1000) * 1000;
}

function Timeline({ s }: { s: StabilitySession | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const planned = s?.plannedDurationMs ?? DURATIONS[0];
  const samples = s?.samples ?? [];
  const okS = samples.filter((x) => x.outcome === "ok" && x.durationMs !== null);
  const m = s?.metrics;
  const H = w < 520 ? 168 : 208;
  const P = { l: 38, r: 10, t: 10, b: 40 };
  const plotH = H - P.t - P.b;
  const yMax = niceMax(Math.max(50, ...okS.map((x) => x.durationMs!), m?.spikeThresholdMs ?? 0) * 1.05);
  const X = (t: number) => P.l + (t / planned) * (Math.max(1, w - P.l - P.r));
  const Y = (v: number) => P.t + plotH - (v / yMax) * plotH;
  const laneY = H - P.b + 14;
  const spikes = new Set(m?.spikeSeqs ?? []);
  // Line segments break at any non-ok slot: gaps are shown, never interpolated.
  const segs: StabilitySample[][] = [];
  for (const x of samples) {
    const ok = x.outcome === "ok" && x.durationMs !== null;
    if (!ok) { segs.push([]); continue; }
    if (!segs.length || !segs[segs.length - 1].length || segs[segs.length - 1].at(-1)!.seq !== x.seq - 1) segs.push([]);
    segs[segs.length - 1].push(x);
  }
  const step = planned > 30_000 && w < 520 ? 20 : 10;
  const xt = Array.from({ length: Math.floor(planned / 1000 / step) + 1 }, (_, i) => i * step);
  const summary = !s ? "No samples yet." : `${m!.ok} successful and ${m!.failed} failed requests; median ${ms(m!.medianMs)} ms, highest ${ms(m!.maxMs)} ms, ${m!.spikeSeqs.length} spikes.`;
  return (
    <figure className="stab-timeline" data-testid="stab-timeline" data-samples={samples.length}>
      <div ref={box} className="stab-plot">
        {w > 0 && (
          <svg width={w} height={H} role="img" aria-label={`Request duration over time. ${summary}`}>
            {[0, yMax / 2, yMax].map((v) => (
              <g key={v} className="stab-grid">
                <line x1={P.l} x2={w - P.r} y1={Y(v)} y2={Y(v)} />
                <text x={P.l - 6} y={Y(v)} dy="0.32em" textAnchor="end">{v}</text>
              </g>
            ))}
            {xt.map((t) => <text key={t} className="stab-axis" x={X(t * 1000)} y={H - 6} textAnchor={t === 0 ? "start" : "middle"}>{t === xt.at(-1) ? `${t} s` : t}</text>)}
            <text className="stab-axis" x={P.l - 6} y={laneY} dy="0.32em" textAnchor="end">fail</text>
            <line className="stab-lane" x1={P.l} x2={w - P.r} y1={laneY} y2={laneY} />
            {m?.medianMs != null && (
              <g className="stab-median" data-testid="stab-median-line">
                <line x1={P.l} x2={w - P.r} y1={Y(m.medianMs)} y2={Y(m.medianMs)} />
                <text x={w - P.r} y={Y(m.medianMs) - 5} textAnchor="end">median {ms(m.medianMs)} ms</text>
              </g>
            )}
            {segs.filter((g) => g.length > 1).map((g) => (
              <polyline key={g[0].seq} className="stab-line" points={g.map((x) => `${X(x.scheduledAtMs)},${Y(x.durationMs!)}`).join(" ")} />
            ))}
            {okS.map((x) => spikes.has(x.seq)
              ? <circle key={x.seq} className="stab-spike" data-testid="stab-spike" cx={X(x.scheduledAtMs)} cy={Y(x.durationMs!)} r={4.5} />
              : <circle key={x.seq} className="stab-dot" cx={X(x.scheduledAtMs)} cy={Y(x.durationMs!)} r={2.25} />)}
            {samples.filter((x) => x.outcome !== "ok").map((x) => x.outcome === "skipped"
              ? <circle key={x.seq} className="stab-skip" data-testid="stab-gap" cx={X(x.scheduledAtMs)} cy={laneY} r={2} />
              : <path key={x.seq} className="stab-fail" data-testid="stab-fail" transform={`translate(${X(x.scheduledAtMs)},${laneY})`} d="M-3.5,-3.5L3.5,3.5M3.5,-3.5L-3.5,3.5" />)}
            {s?.status === "running" && <line className="stab-now" x1={X(Math.min(planned, s.elapsedMs))} x2={X(Math.min(planned, s.elapsedMs))} y1={P.t} y2={laneY + 6} />}
          </svg>
        )}
        {!s && <p className="stab-empty">One point per second appears here as the monitor runs: spikes, failures and gaps are marked, and nothing is filled in. Median, 95th percentile and findings follow when it ends.</p>}
      </div>
      <figcaption className="stab-legend">
        <span><i className="lg-line" />Request duration (ms)</span>
        <span><i className="lg-median" />Median</span>
        <span><i className="lg-spike" />Spike, above {m?.spikeThresholdMs != null ? `${Math.round(m.spikeThresholdMs)} ms` : "2× median"}</span>
        <span><i className="lg-fail">×</i>Failed request</span>
        <span><i className="lg-skip" />Skipped (previous still running)</span>
      </figcaption>
    </figure>
  );
}

function FindingRow({ f }: { f: Finding }) {
  const label = { significant: "Significant", notice: "Worth checking", insufficient: "Insufficient evidence", clear: "No issues found" }[f.severity];
  return (
    <li className={`finding finding--${f.severity}`} data-testid={`finding-${f.id}`}>
      <div className="finding-head">{f.severity !== "clear" && <span className="finding-sev">{label}</span>}<h3>{f.observation}</h3></div>
      <dl className="finding-evidence num">{f.evidence.map((e) => <div key={e.label}><dt>{e.label}</dt><dd>{e.value}</dd></div>)}</dl>
      <p>{f.explanation}</p>
      <p><b>Try:</b> {f.action}</p>
      <p className="finding-limit">{f.limitation}</p>
    </li>
  );
}
export { FindingRow };

/* ---------- results ---------- */
export function StabilityResults({ s, onRetry, actions }: { s: StabilitySession | null; onRetry: () => void; actions?: ReactNode }) {
  const done = s && s.status !== "running";
  const findings = useMemo(() => (done ? diagnoseStability(s) : []), [done, s]);
  const m = s?.metrics;
  return (
    <>
      {s?.status === "failed" && s.failure && (
        <ErrorState title={s.failure.kind === "offline" ? "Connection lost" : "Monitoring stopped"} message={s.failure.message} onRetry={onRetry} testId="stab-error" />
      )}
      <div className="diag-results" data-testid="stab-results" data-empty={!s}>
        {s && (s.status === "cancelled" || s.status === "failed") && s.samples.length > 0 && (
          <p className="inline-note" data-testid="stab-partial">Partial session: {s.status === "cancelled" ? "cancelled" : "stopped"} after {Math.round(s.elapsedMs / 1000)} of {s.plannedDurationMs / 1000} s. Only the {s.samples.length} slots that ran are shown; nothing is filled in.</p>
        )}
        {s?.reliability.unreliable && (
          <p className="inline-note" data-testid="stab-hidden-note">
            {s.reliability.hiddenSlots > 0 ? `This tab was in the background for ${s.reliability.hiddenSlots} samples. ` : ""}
            {s.reliability.lateSlots > 0 ? `The browser delayed ${s.reliability.lateSlots} samples. ` : ""}
            Browsers slow down timers in background tabs, so these timings may be distorted.
          </p>
        )}
        {s && <div className="stab-summary">
          <div className="diag-figure" data-testid="stab-median" data-empty={m?.medianMs == null}>
            <div className="diag-figure-label">Median request time</div>
            <div className="diag-figure-value num">{ms(m?.medianMs ?? null)}<span className="diag-unit">ms</span></div>
            <div className="diag-figure-meta num">{m && m.ok ? `From ${m.ok} successful requests` : s?.status === "running" ? "Waiting for samples" : "Not measured yet"}</div>
          </div>
          <dl className="diag-metrics stab-metrics num" data-testid="stab-metrics">
            <div><dt>95th percentile</dt><dd>{ms(m?.p95Ms ?? null)}<span>ms</span></dd></div>
            <div><dt>Lowest</dt><dd>{ms(m?.minMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Highest</dt><dd>{ms(m?.maxMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Variation</dt><dd>{ms(m?.jitterMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Successful</dt><dd data-testid="stab-ok">{m ? m.ok : "—"}</dd></div>
            <div><dt>Failed</dt><dd data-testid="stab-failed">{m ? m.failed : "—"}{m && m.skipped > 0 && <span>+{m.skipped} skipped</span>}</dd></div>
          </dl>
        </div>}
        <Timeline s={s} />
        {s?.status === "completed" && actions}
      </div>
      {findings.length > 0 && (
        <section className="doctor" aria-labelledby="stab-doctor-title" data-testid="stab-doctor">
          <h2 id="stab-doctor-title" className="diag-h2">Stability findings</h2>
          <p className="subline">From this session only. A failed request is not packet loss, and request time is not ping.</p>
          <ul className="findings">{findings.map((f) => <FindingRow key={f.id} f={f} />)}</ul>
        </section>
      )}
    </>
  );
}

export function StabilityMethod({ s, endpoint }: { s: StabilitySession | null; endpoint: string }) {
  const T = STABILITY_THRESHOLDS;
  return (
    <details className="more diag-method" data-testid="stab-methodology">
      <summary>How stability is measured<ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
      <div className="more-body diag-method-body">
        <p>Every {STABILITY_DEFAULTS.intervalMs / 1000} s Signal sends one empty HTTP request to {endpoint} and times it with the browser’s monotonic clock. A request still running when the next is due is never doubled up: that slot is recorded as skipped. Requests are cancelled after {STABILITY_DEFAULTS.timeoutMs / 1000} s and recorded as failed. One unrecorded warm-up request opens the connection first.</p>
        <p>This is HTTP request time, which includes server processing, so it reads higher than ICMP ping. Failed requests can come from Wi-Fi drops, DNS, the server or the browser; they are not packet loss. Spikes are requests above twice the median or 50 ms over it, whichever is larger. Variation is the average change between consecutive successful requests.</p>
        <p>Findings: spikes are worth checking from {T.spikeShareNotice * 100}% of samples, failures from {T.failureNotice * 100}%, variation from {T.jitterNoticeMs} ms, and a gap of {T.tailSpreadNoticeMs} ms between median and 95th percentile. Fewer than {T.minOkSamples} successful samples is not enough evidence.</p>
        {s && s.samples.length > 0 && (
          <table className="samples-table num" data-testid="stab-table">
            <caption>Samples, session started {clock(s.startedAt)}</caption>
            <thead><tr><th scope="col">Slot</th><th scope="col">Due at</th><th scope="col">Result</th><th scope="col">Duration</th></tr></thead>
            <tbody>
              {s.samples.map((x) => (
                <tr key={x.seq}><td>{x.seq + 1}</td><td>{(x.scheduledAtMs / 1000).toFixed(0)} s</td>
                  <td>{x.outcome === "ok" ? "OK" : x.outcome === "skipped" ? "Skipped" : x.outcome === "timeout" ? "Timed out" : x.outcome === "http" ? `HTTP ${x.status}` : "Network error"}</td>
                  <td>{x.durationMs !== null ? `${x.durationMs} ms` : "—"}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </details>
  );
}

/* ---------- Activity Readiness ---------- */
const READY_LABEL: Record<ReadinessStatus, string> = {
  suitable: "Suitable based on measurements", limitations: "Potential limitations", insufficient: "Insufficient evidence",
};

function Activity({ a }: { a: ActivityAssessment }) {
  return (
    <li className={`activity activity--${a.status}`} data-testid={`activity-${a.id}`} data-status={a.status}>
      <details>
        <summary>
          <span className="activity-name">{a.activity}</span>
          <span className="activity-status"><i aria-hidden />{READY_LABEL[a.status]}</span>
          <ChevronDown size={16} className="more-chevron" aria-hidden />
        </summary>
        <div className="activity-body">
          <div>
            <h3>Evidence</h3>
            {a.evidence.length ? (
              <dl className="activity-evidence num">{a.evidence.map((e) => <div key={e.label}><dt>{e.label}</dt><dd>{e.value}<small>{e.from}</small></dd></div>)}</dl>
            ) : <p className="activity-none">No measurements yet.</p>}
          </div>
          <div>
            <h3>Requirements</h3>
            <ul className="activity-reqs">
              {a.requirements.map((r) => (
                <li key={r.text}>
                  <span className={`req-kind req-kind--${r.kind}`}>{r.kind === "published" ? "Published" : "Signal heuristic"}</span>
                  {r.text}
                  {r.source && <> <a href={r.source.url} target="_blank" rel="noreferrer noopener">{r.source.name}<ExternalLink size={12} aria-hidden /><span className="sr-only"> (opens in a new tab)</span></a></>}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Limitations</h3>
            <ul className="activity-limits">{a.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
          <p className="activity-rec"><b>Recommendation:</b> {a.recommendation}</p>
        </div>
      </details>
    </li>
  );
}

export function ActivityReadiness({ throughput, stability, actions }: { throughput: MeasurementResult | null; stability: StabilitySession | null; actions?: (list: ActivityAssessment[]) => ReactNode }) {
  const t = throughput?.completedAt ? throughput : null;
  const s = stability && stability.status !== "running" ? stability : null;
  const list = useMemo(() => assessActivities(t, s), [t, s]);
  if (!t && !s) return null;
  return (
    <section className="readiness" aria-labelledby="readiness-title" data-testid="readiness">
      <h2 id="readiness-title" className="diag-h2">Activity readiness</h2>
      <p className="subline">Your measurements against published requirements, or Signal heuristics where none exist. This can’t guarantee how an app will perform.</p>
      <p className="readiness-sources num" data-testid="readiness-sources">
        <span>Connection test: {t ? `${clock(t.startedAt)}, ${t.endpoint}` : "not run"}</span>
        <span>Stability monitor: {s ? `${clock(s.startedAt)}, ${s.endpoint}${s.status !== "completed" || s.metrics.ok < 10 ? " (incomplete, not used)" : ""}` : "not run"}</span>
        {t && s && <span>Separate sessions, measured at different times.</span>}
      </p>
      <ul className="activities">{list.map((a) => <Activity key={a.id} a={a} />)}</ul>
      {actions?.(list)}
    </section>
  );
}
