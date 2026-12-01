"use client";

import { ChevronDown, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { diagnose, DEFAULT_THRESHOLDS } from "@/lib/diagnostics/doctor";
import { formatMB, LIMITS } from "@/lib/diagnostics/profile";
import { cloudflareProvider } from "@/lib/diagnostics/providers/cloudflare";
import { browserEnv, MeasurementSession } from "@/lib/diagnostics/session";
import type { BandwidthSample, MeasurementProvider, MeasurementResult, SessionState } from "@/lib/diagnostics/types";
import { resolveProviderConfig } from "@/lib/diagnostics/config";
import { ActivityReadiness, FindingRow, StabilityControl, StabilityMethod, StabilityResults, stabilityTarget, useStability } from "./stability";
import { ErrorState, SegmentedControl } from "./ui";
import { EvidenceActions } from "./passport";
import { snapReadiness, snapStability, snapThroughput, type EvidenceSnapshot } from "@/lib/report/passport";
import { diagnoseStability } from "@/lib/diagnostics/doctor";

declare global {
  /** Test seam: Playwright injects a deterministic provider. Production never sets this. */
  interface Window { __SIGNAL_TEST_PROVIDER__?: MeasurementProvider }
}

const fmtMbps = (v: number | null) => (v === null ? "—" : v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString("en-IN"));
const fmtMs = (v: number | null) => (v === null ? "—" : `${Math.round(v)}`);
const STAGES: { id: SessionState["phase"]; label: string }[] = [
  { id: "latency", label: "Latency" }, { id: "download", label: "Download" }, { id: "upload", label: "Upload" },
];
const STATUS: Record<SessionState["phase"], string> = {
  ready: "Ready", preparing: "Preparing", latency: "Measuring latency", download: "Measuring download", upload: "Measuring upload",
  analysing: "Analysing", completed: "Completed", cancelled: "Cancelled", failed: "Failed", unsupported: "Unsupported",
};

function useSession(active: boolean) {
  const ref = useRef<MeasurementSession | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  useEffect(() => {
    const provider = window.__SIGNAL_TEST_PROVIDER__ ?? cloudflareProvider;
    const s = new MeasurementSession(provider, browserEnv());
    ref.current = s;
    const off = s.subscribe(setState);
    const onVisibility = () => { if (document.hidden) s.cancel(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { document.removeEventListener("visibilitychange", onVisibility); off(); s.dispose(); ref.current = null; };
  }, []);
  // Leaving the workspace cancels an active run: map tiles loading elsewhere would distort the measurement.
  useEffect(() => { if (!active) ref.current?.cancel(); }, [active]);
  return { state, session: ref };
}

/* ---------- genuine-sample visualisations ---------- */
function ThroughputStrip({ samples, side, max }: { samples: BandwidthSample[]; side: "down" | "up"; max: number }) {
  if (samples.length === 0) return <div className="strip strip--empty" aria-hidden />;
  const w = 100 / samples.length;
  return (
    <svg className={`strip strip--${side}`} viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
      {samples.map((s, i) => {
        const h = Math.max(1.5, (s.mbps / max) * 38);
        return <rect key={i} x={i * w + w * 0.15} width={w * 0.7} y={40 - h} height={h} rx={0.6} />;
      })}
    </svg>
  );
}

function LatencyPlot({ r }: { r: MeasurementResult }) {
  const rows = [
    { label: "Idle", pts: r.samples.idleLatencyMs, med: r.idleLatencyMs },
    { label: "Under download", pts: r.samples.downLoadedLatencyMs, med: r.downLoadedLatencyMs },
    { label: "Under upload", pts: r.samples.upLoadedLatencyMs, med: r.upLoadedLatencyMs },
  ];
  const all = rows.flatMap((x) => x.pts);
  if (all.length === 0) return null;
  const max = Math.max(50, ...all) * 1.08;
  const x = (v: number) => (v / max) * 100;
  return (
    <figure className="latplot" data-testid="latency-plot">
      <figcaption className="breakdown-title">Latency samples (ms), each dot one request · line = median</figcaption>
      <div className="latplot-rows">
        {rows.map((row) => (
          <div key={row.label} className="latplot-row">
            <span className="latplot-label">{row.label}</span>
            <span className="latplot-track" aria-hidden>
              {row.pts.map((p, i) => <i key={i} className="latplot-dot" style={{ left: `${x(p)}%` }} />)}
              {row.med !== null && <b className="latplot-med" style={{ left: `${x(row.med)}%` }} />}
            </span>
            <span className="latplot-n num">{row.pts.length ? `n=${row.pts.length}` : "no data"}</span>
          </div>
        ))}
      </div>
      <div className="latplot-scale num" aria-hidden><span>0</span><span>{Math.round(max / 2)}</span><span>{Math.round(max)} ms</span></div>
    </figure>
  );
}

type Mode = "test" | "stability";

export function DiagnoseWorkspace({ active, onAdd, onSave }: { active: boolean; onAdd?: (e: EvidenceSnapshot) => void; onSave?: (e: EvidenceSnapshot) => void }) {
  const { state, session } = useSession(active);
  const stab = useStability(active);
  const [mode, setMode] = useState<Mode>("test");
  const testProvider = typeof window !== "undefined" ? window.__SIGNAL_TEST_PROVIDER__ : undefined;
  const provider = testProvider ?? cloudflareProvider;
  const cfg = resolveProviderConfig();
  const throughputAvailable = !!testProvider || cfg.throughputAvailable;
  const stabTarget = stabilityTarget();
  const maxMB = formatMB(provider.maxBytes.download + provider.maxBytes.upload);
  const phase = state?.phase ?? "ready";
  const running = ["preparing", "latency", "download", "upload", "analysing"].includes(phase);
  const stabRunning = stab.state?.status === "running";
  const busy = running || stabRunning; // one measurement at a time across both modes
  const r = state?.result ?? null;
  const findings = useMemo(() => (phase === "completed" || phase === "cancelled" || phase === "failed" ? diagnose(r) : []), [phase, r]);
  const maxMbps = Math.max(1, ...(r?.samples.download ?? []).map((s) => s.mbps), ...(r?.samples.upload ?? []).map((s) => s.mbps));
  const stageIdx = STAGES.findIndex((s) => s.id === phase);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const startTest = () => { if (!stabRunning && throughputAvailable) session.current?.start(); };
  const startStab = (d: number) => { if (!running) stab.monitor.current?.start(d); };

  return (
    <section className="diagnose" data-testid="diagnose" data-mode={mode} aria-labelledby="diag-title" hidden={!active}>
      <div className="diag-inner">
        <header className="diag-head">
          <div className="diag-intro">
            <h1 id="diag-title" className="display">Diagnose</h1>
            <p className="subline">{mode === "test"
              ? throughputAvailable
                ? <>Measures this device’s connection to {provider.endpoint}: throughput, and latency at rest and under load. Results describe that path, not every service you use.</>
                : <>Measures throughput and latency under load once an authorised endpoint is configured. Until then, use the Stability monitor.</>
              : <>Watches how steady the connection to {stabTarget.endpoint} is over 30 or 60 seconds: spikes, variation and failed requests, one small request at a time.</>}</p>
            <div className="diag-mode">
              <SegmentedControl label="Diagnose mode" value={mode} testId="diag-mode" disabled={busy}
                options={[{ value: "test", label: "Connection test" }, { value: "stability", label: "Stability monitor" }]} onChange={(v) => setMode(v as Mode)} />
              {busy && <p className="diag-mode-note" data-testid="diag-mode-note">Cancel the running measurement to switch.</p>}
            </div>
          </div>
          {mode === "stability" ? (
            <StabilityControl state={stab.state} endpoint={stabTarget.endpoint} available={!!stabTarget.url} blocked={running}
              onStart={startStab} onCancel={() => stab.monitor.current?.cancel()} />
          ) : (
          <div className="diag-control" data-testid="diag-control">
            {!running ? (
              <>
                <button type="button" className="btn btn--primary btn--lg" data-testid="diag-start" disabled={phase === "unsupported" || !throughputAvailable || stabRunning}
                  onClick={() => { startTest(); statusRef.current?.focus(); }}>
                  {phase === "ready" || phase === "unsupported" ? <Play size={16} aria-hidden /> : <RotateCcw size={16} aria-hidden />}
                  {phase === "ready" || phase === "unsupported" ? "Start test" : "Run again"}
                </button>
                <p className="diag-consent" data-testid="diag-consent">
                  {throughputAvailable ? <>
                    Plans up to <b className="num">{maxMB}</b> of payload with {provider.name} ({provider.endpoint}). Network overhead and retries can add traffic. The endpoint sees your IP address.
                    {" "}Signal sends no geographic coordinates or cell records. Results are saved only when you choose to save them.
                  </> : <>Connection testing is turned off on this deployment until an authorised or self-hosted throughput endpoint is configured.</>}
                </p>
              </>
            ) : (
              <>
                {/* Start stays in place (disabled) so a double-click can't land on Cancel. */}
                <div className="diag-run-row">
                  <button type="button" className="btn btn--primary btn--lg" disabled aria-disabled="true">Measuring…</button>
                  <button type="button" className="btn btn--secondary btn--lg" data-testid="diag-cancel" onClick={() => session.current?.cancel()}>
                    <Square size={14} aria-hidden />Cancel
                  </button>
                </div>
                <ol className="stages" aria-label="Measurement stages">
                  {STAGES.map((s, i) => (
                    <li key={s.id} data-state={i < stageIdx ? "done" : i === stageIdx ? "active" : "todo"} aria-current={i === stageIdx ? "step" : undefined}>{s.label}</li>
                  ))}
                </ol>
              </>
            )}
            <p className="diag-status" role="status" tabIndex={-1} ref={statusRef} data-testid="diag-status" data-phase={phase}>
              <span className="diag-status-label">{STATUS[phase]}</span>
              {running && state && state.steps > 0 && <span className="num"> · step {Math.max(1, state.step)} of {state.steps}</span>}
              {phase === "completed" && r?.durationMs && <span className="num"> · {(r.durationMs / 1000).toFixed(1)} s, {formatMB(r.transferredBytes.download + r.transferredBytes.upload)} in recorded samples</span>}
              {phase === "cancelled" && <span> · partial results below are labelled</span>}
            </p>
          </div>
          )}
        </header>

        {mode === "test" && <>
        {phase === "failed" && state?.failure && (
          <ErrorState title={state.failure.kind === "offline" ? "Connection lost" : state.failure.kind === "timeout" ? "Measurement timed out" : "Measurement failed"}
            message={state.failure.message} onRetry={startTest} testId="diag-error" />
        )}
        {phase === "unsupported" && state?.failure && <ErrorState title="Measurement unavailable in this browser" message={state.failure.message} testId="diag-unsupported" />}

        <div className="diag-results" data-testid="diag-results" data-empty={!r}>
          {(r?.partial || phase === "cancelled") && r && <p className="inline-note" data-testid="diag-partial">Partial results: {r.endedEarlyReason === "cancelled" ? "the test was cancelled" : r.endedEarlyReason ? `the test ended early (${r.endedEarlyReason})` : "some stages did not complete"}. Missing values are shown as —.</p>}
          <div className="diag-hero">
            {([["down", "Download", r?.downloadMbps ?? null, r?.samples.download ?? []], ["up", "Upload", r?.uploadMbps ?? null, r?.samples.upload ?? []]] as const).map(([side, label, v, samples]) => (
              <div key={side} className="diag-figure" data-testid={`diag-${side}`} data-empty={v === null}>
                <div className="diag-figure-label">{label}</div>
                <div className="diag-figure-value num">{v === null && !running && !r ? <span className="diag-empty-val">Not measured yet</span> : <>{fmtMbps(v)}<span className="diag-unit">Mbps</span></>}</div>
                <ThroughputStrip samples={samples} side={side} max={maxMbps} />
                <div className="diag-figure-meta num">{samples.length ? `${samples.length} ${samples.length === 1 ? "request" : "requests"} in order; the figure is their 90th percentile` : running ? "Waiting for samples" : "Megabits per second, 90th percentile of requests"}</div>
              </div>
            ))}
          </div>
          <dl className="diag-metrics num" data-testid="diag-metrics">
            <div><dt>Idle latency</dt><dd>{fmtMs(r?.idleLatencyMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Under download</dt><dd>{fmtMs(r?.downLoadedLatencyMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Under upload</dt><dd>{fmtMs(r?.upLoadedLatencyMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Jitter (idle)</dt><dd>{fmtMs(r?.idleJitterMs ?? null)}<span>ms</span></dd></div>
            <div><dt>Packet loss</dt><dd className="unavailable-val" data-testid="diag-packetloss">Not measured</dd></div>
          </dl>
        </div>

        {findings.length > 0 && (
          <section className="doctor" aria-labelledby="doctor-title" data-testid="doctor">
            <h2 id="doctor-title" className="diag-h2">Connection Doctor</h2>
            <p className="subline">Rule-based observations from this measurement. They suggest where to look; they can’t identify a definite cause.</p>
            <ul className="findings">{findings.map((f) => <FindingRow key={f.id} f={f} />)}</ul>
          </section>
        )}
        {phase === "completed" && r?.completedAt && onAdd && (
          <EvidenceActions testId="diag-actions" saveLabel="Save test" onAdd={onAdd} onSave={onSave} make={() => snapThroughput(r, findings, { now: new Date() })} />
        )}
        {r && <LatencyPlot r={r} />}
        </>}

        {mode === "stability" && <StabilityResults s={stab.state} onRetry={() => startStab(stab.state?.plannedDurationMs ?? 30_000)}
          actions={onAdd && stab.state ? <EvidenceActions testId="stab-actions" saveLabel="Save session" onAdd={onAdd} onSave={onSave}
            make={() => snapStability(stab.state!, diagnoseStability(stab.state!), { now: new Date() })} /> : undefined} />}

        <ActivityReadiness throughput={state?.result ?? null} stability={stab.state}
          actions={onAdd ? (list) => <EvidenceActions testId="readiness-actions" onAdd={onAdd}
            make={() => snapReadiness(list, { throughput: state?.result?.completedAt ? state.result : null, stability: stab.state?.status === "completed" ? stab.state : null }, { now: new Date() })} /> : undefined} />

        {mode === "stability" ? <StabilityMethod s={stab.state} endpoint={stabTarget.endpoint} /> : (
        <details className="more diag-method" data-testid="methodology">
          <summary>How this is measured<ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
          <div className="more-body diag-method-body">
            <p>Signal runs Cloudflare’s open-source engine (<code>@cloudflare/speedtest</code>, MIT) in this browser against {provider.endpoint}. Throughput is the 90th percentile of requests that lasted long enough to be meaningful; request sizes ramp up from 100 kB to 10 MB (so early, small requests read lower by design) and a direction stops ramping once requests take over a second.</p>
            <p>Latency is HTTP time to first byte for small requests (median), not ICMP ping. Loaded latency is sampled while transfers run. Jitter is the average change between consecutive idle samples. Packet loss needs a TURN relay Signal doesn’t operate, so it is not measured.</p>
            <p>Limits: at most {maxMB} of payload, a {LIMITS.abortTestDurationMs / 1000} s test cap and a {LIMITS.abortRequestDurationMs / 1000} s request cap. Results are kept in this tab only. Doctor thresholds: idle latency ≥ {DEFAULT_THRESHOLDS.idleLatencyNoticeMs} ms, loaded increase ≥ {DEFAULT_THRESHOLDS.loadedIncreaseNoticeMs} ms, jitter ≥ {DEFAULT_THRESHOLDS.jitterNoticeMs} ms, download under {DEFAULT_THRESHOLDS.downloadNoticeMbps} Mbps, upload under {DEFAULT_THRESHOLDS.uploadNoticeMbps} Mbps.</p>
            <p>Signal can’t see your mobile operator, serving tower or access technology from the browser, and doesn’t guess them.</p>
            {cfg.authorisation === "unconfirmed" && !testProvider && <p data-testid="provider-note">Cloudflare’s engine is open source (MIT), but that licence doesn’t cover use of its hosted endpoints by other sites, and Signal hasn’t confirmed that permission. Operators can point Signal at a self-hosted endpoint or turn measurement off.</p>}
            {r && (r.samples.download.length + r.samples.upload.length) > 0 && (
              <table className="samples-table num" data-testid="samples-table">
                <caption>Throughput samples</caption>
                <thead><tr><th scope="col">Direction</th><th scope="col">Request size</th><th scope="col">Mbps</th><th scope="col">Duration</th></tr></thead>
                <tbody>
                  {[...r.samples.download.map((s) => ["Download", s] as const), ...r.samples.upload.map((s) => ["Upload", s] as const)].map(([d, s], i) => (
                    <tr key={i}><td>{d}</td><td>{formatMB(s.bytes)}</td><td>{s.mbps}</td><td>{Math.round(s.durationMs)} ms</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </details>
        )}
      </div>
    </section>
  );
}
