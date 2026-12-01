import { DATA_STATE_LABEL } from "@/lib/spatial-evidence";
/** The Connectivity Passport document: one renderer for preview, saved reports and print. Text only, never raw HTML. */
import type { EvidenceSnapshot, Passport } from "@/lib/report/passport";
import { Wordmark } from "./Brand";

const n = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: d }));
const km = (m: number) => `${n(m / 1000, 2)} km`;
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const coord = (p: { lat: number | null; lon: number | null } | null) => (p && p.lat !== null && p.lon !== null ? `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` : "Excluded from this report");
const SCOPE: Record<string, string> = { inside: "Inside study area", partial: "Partly inside study area", outside: "Outside study area" };
const READY: Record<string, string> = { suitable: "Suitable based on measurements", limitations: "Potential limitations", insufficient: "Insufficient evidence" };
const EVIDENCE: Record<string, string> = { records: "Records found", none: "No matching records in available data", partial: "Partial dataset intersection", outside: "Outside available dataset" };
const STATUS: Record<string, string> = { available: "Available", partial: "Partial", outside: "Outside dataset", unknown: "Unknown / not measured" };

function Figures({ items }: { items: [string, string, string?][] }) {
  return <dl className="pp-figures num">{items.map(([l, v, u]) => <div key={l}><dt>{l}</dt><dd>{v}{u && <span>{u}</span>}</dd></div>)}</dl>;
}
function Table({ head, rows, caption }: { head: string[]; rows: (string | number)[][]; caption?: string }) {
  return (
    <table className={`pp-table num${head.length === 2 ? " pp-table--kv" : ""}`}>
      {caption && <caption>{caption}</caption>}
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}
const counts = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
function Bars({ title, data }: { title: string; data: Record<string, number> }) {
  const rows = counts(data), max = Math.max(1, ...rows.map((r) => r[1]));
  if (!rows.length) return null;
  return (
    <figure className="pp-bars"><figcaption>{title}</figcaption>
      <ul>{rows.map(([k, v]) => <li key={k}><span>{k}</span><span className="pp-meter"><i style={{ width: `${(v / max) * 100}%` }} /></span><b className="num">{n(v)}</b></li>)}</ul>
    </figure>
  );
}
function Sparkline({ e }: { e: Extract<EvidenceSnapshot, { kind: "stability" }> }) {
  const s = e.session.samples, W = 600, H = 90;
  const ok = s.filter((x) => x.durationMs !== null);
  if (!ok.length) return null;
  const max = Math.max(...ok.map((x) => x.durationMs!), 50) * 1.1;
  const X = (t: number) => (t / e.session.plannedDurationMs) * W, Y = (v: number) => H - 14 - (v / max) * (H - 20);
  const med = e.session.metrics.medianMs;
  return (
    <svg className="pp-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Request time per second; ${e.session.metrics.failed} failed`}>
      {med !== null && <line x1="0" x2={W} y1={Y(med)} y2={Y(med)} className="pp-spark-med" vectorEffect="non-scaling-stroke" />}
      <polyline points={ok.map((x) => `${X(x.scheduledAtMs)},${Y(x.durationMs!)}`).join(" ")} className="pp-spark-line" vectorEffect="non-scaling-stroke" />
      {s.filter((x) => x.outcome !== "ok").map((x) => <line key={x.seq} x1={X(x.scheduledAtMs)} x2={X(x.scheduledAtMs)} y1={H - 10} y2={H} className={x.outcome === "skipped" ? "pp-spark-skip" : "pp-spark-fail"} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}
const TestData = () => <p className="pp-testdata">TEST DATA — automated fixture, not a measurement</p>;

function Evidence({ e }: { e: EvidenceSnapshot }) {
  switch (e.kind) {
    case "throughput": { const r = e.result; return (<>
      {e.testData && <TestData />}
      <Figures items={[["Download", n(r.downloadMbps, 1), " Mbps"], ["Upload", n(r.uploadMbps, 1), " Mbps"], ["Idle latency", n(r.idleLatencyMs), " ms"], ["Jitter", n(r.idleJitterMs), " ms"]]} />
      <Table head={["Measure", "Value"]} rows={[["Started", when(r.startedAt)], ["Endpoint", r.endpoint], ["Latency during download", `${n(r.downLoadedLatencyMs)} ms`], ["Latency during upload", `${n(r.upLoadedLatencyMs)} ms`],
        ["Packet loss", "Not measured"], ["Recorded sample traffic", `${n((r.transferredBytes.download + r.transferredBytes.upload) / 1e6, 1)} MB`], ["Complete", r.partial ? `Partial (${r.endedEarlyReason ?? "stages missing"})` : "Yes"]]} />
    </>); }
    case "stability": { const s = e.session, m = s.metrics; return (<>
      {e.testData && <TestData />}
      <Figures items={[["Median", n(m.medianMs), " ms"], ["95th percentile", n(m.p95Ms), " ms"], ["Variation", n(m.jitterMs), " ms"], ["Failed requests", `${m.failed} of ${m.ok + m.failed}`]]} />
      <Sparkline e={e} />
      <Table head={["Measure", "Value"]} rows={[["Started", when(s.startedAt)], ["Endpoint", s.endpoint], ["Duration", `${n(s.elapsedMs / 1000)} of ${n(s.plannedDurationMs / 1000)} s (${s.status})`],
        ["Lowest / highest", `${n(m.minMs)} / ${n(m.maxMs)} ms`], ["Spikes", `${m.spikeSeqs.length} above ${n(m.spikeThresholdMs)} ms`], ["Skipped slots", String(m.skipped)],
        ["Background-tab or late slots", s.reliability.unreliable ? `${s.reliability.hiddenSlots} hidden, ${s.reliability.lateSlots} late: timings may be distorted` : "None"]]} />
    </>); }
    case "readiness": return (<>
      {e.testData && <TestData />}
      <Table head={["Activity", "Assessment", "Recommendation"]} rows={e.assessments.map((a) => [a.activity, READY[a.status], a.recommendation])} />
      <p className="pp-note">Based on {e.throughputAt ? `the connection test of ${when(e.throughputAt)}` : "no completed connection test"} and {e.stabilityAt ? `the stability session of ${when(e.stabilityAt)}` : "no stability session"}; separate sessions. Requirements cite published figures where they exist. No guarantee of app performance.</p>
    </>);
    case "scan": return (<>
      <Figures items={[["Cell records", e.scope === "outside" ? "Unavailable" : n(e.records)], ["Reported coordinates", e.scope === "outside" ? "—" : n(e.coordinates)], ["Mapped structures (OSM)", e.structureScope === "outside" ? "Unavailable" : n(e.structures)], ["Radius", km(e.radiusM)]]} />
      <Table head={["Measure", "Value"]} rows={[["Centre", coord(e.centre)], ["Dataset scope", e.scope ? SCOPE[e.scope] : "—"], ["Filters", e.filtersActive ? "Explore filters were active" : "None"]]} />
      <Bars title="Radio technology" data={e.radios} />
      <Bars title="Network operators" data={e.operators} />
    </>);
    case "network-compare": return (<>
      <Table head={["", e.a.key, e.b.key]} rows={[["Cell records", n(e.a.records), n(e.b.records)], ["Reported coordinates", n(e.a.coordinates), n(e.b.coordinates)],
        ...e.a.radios.map((r, i) => [`${r.radio} records`, `${n(r.count)}${r.pct !== null ? ` (${r.pct}%)` : ""}`, `${n(e.b.radios[i]?.count)}${e.b.radios[i]?.pct != null ? ` (${e.b.radios[i].pct}%)` : ""}`])]} />
      <p className="pp-note">Area: {e.scope.kind === "study" ? "whole study area" : `Area Scan of ${km(e.scope.radiusM ?? 0)} around ${coord(e.scope.centre)}`}. Coordinates: {e.onlyA} A only, {e.shared} both, {e.onlyB} B only. Historical ITU assignees; more records is not better coverage.</p>
    </>);
    case "location-compare": return (<>
      <Table head={["", `A · ${e.a.spec.label}`, `B · ${e.b.spec.label}`]} rows={[
        ["Centre", coord(e.a.spec), coord(e.b.spec)], ["Radius", km(e.a.spec.radiusM), km(e.b.spec.radiusM)], ["Area", `${n(e.a.areaKm2, 1)} km²`, `${n(e.b.areaKm2, 1)} km²`],
        ["Cell records", e.a.scope === "outside" ? "Unavailable" : n(e.a.records), e.b.scope === "outside" ? "Unavailable" : n(e.b.records)], ["Reported coordinates", e.a.scope === "outside" ? "—" : n(e.a.coordinates), e.b.scope === "outside" ? "—" : n(e.b.coordinates)],
        ["Records per km² (descriptive)", n(e.a.perKm2InScope, 1), n(e.b.perKm2InScope, 1)], ["Dataset scope", e.a.scope ? SCOPE[e.a.scope] : "—", e.b.scope ? SCOPE[e.b.scope] : "—"],
        ["Mapped structures (OSM)", e.a.structureScope === "outside" ? "Unavailable" : n(e.a.structures), e.b.structureScope === "outside" ? "Unavailable" : n(e.b.structures)]]} />
      <p className="pp-note">{e.records.both} records lie in both areas; {e.records.union} distinct records overall. {e.equalRadii ? "Equal areas." : "Unequal areas: compare per-km² figures."} Counts are not network quality.</p>
    </>);
    case "route": return (<>
      <Figures items={[["Path length", km(e.lengthM)], ["Cell records in corridor", e.availability === "outside" ? "Unavailable" : n(e.records)], ["Reported coordinates", e.availability === "outside" ? "—" : n(e.coordinates)], ["Corridor", `±${km(e.halfWidthM)}`]]} />
      {e.structureScope && <p className="pp-note">Mapped OSM structures in the corridor · {e.structureScope === "outside" ? "Unavailable" : n(e.structures)}.</p>}
      <p className="pp-note">A manually drawn geographic path, not road navigation. {e.waypoints.length ? `Waypoints: ${e.waypoints.map((w) => `${w.lat.toFixed(4)}, ${w.lon.toFixed(4)}`).join(" → ")}.` : "Waypoints excluded from this report."} {km(e.insideM)} of the path lies inside the study area.</p>
      <Table head={["#", "Along path", "Records", "Coordinates", "Evidence"]} rows={e.segments.map((s) => [s.index + 1, `${n(s.startM / 1000, 1)}–${n(s.endM / 1000, 1)} km`, n(s.records), n(s.coordinates), EVIDENCE[s.evidence] ?? s.evidence])} />
      <Bars title="Radio technology" data={e.radios} />
    </>);
    case "density": return (<>
      <Figures items={[[e.source ? "Mapped telecom features" : "Cell records", n(e.records)], ["Cells with records", n(e.cellsWithRecords)], [e.source ? "Grid scope" : "Empty cells in study area", e.source ? "Recorded features only" : n(e.emptyInScope)], ["Grid", e.size === 1 ? "0.01°" : "0.02°"]]} />
      <Table caption="Cells with the most records" head={["Cell centre", "Records", "Coordinates", "Scope"]}
        rows={[...e.cells].sort((a, b) => b.records - a.records).slice(0, 10).map((c) => [`${c.centre.lat.toFixed(3)}, ${c.centre.lon.toFixed(3)}`, n(c.records), n(c.coordinates), SCOPE[c.coverage] ?? c.coverage])} />
      <p className="pp-note">{e.source ? "Mapped OSM features per grid cell. Empty grid cells are omitted." : <>Filters: radio {e.filters.radio}, operator {e.filters.operator}. Counts of records per grid cell; not signal strength, coverage or tower count.</>}</p>
    </>);
    case "spatial-availability": return (<>
      <ul>{e.datasets.map((source, i) => <li key={i}>
        {source.attribution} · {source.dataset} · {source.version} · {source.licence} · {DATA_STATE_LABEL[source.state]}
        {source.count !== null && ` · ${source.count.toLocaleString("en-IN")} recorded features`}
      </li>)}</ul>
      <p className="pp-note">Counts describe the selected source extract. Dataset availability does not establish infrastructure coverage.</p>
    </>);
    case "dossier": return (<>
      {e.dossier.sources.map((s) => <Table key={s.source} caption={s.name} head={["Characteristic", "Value", "Status"]} rows={s.items.map((i) => [i.label, i.value, STATUS[i.status]])} />)}
    </>);
  }
}

const GROUPS: { id: string; title: string; kinds: EvidenceSnapshot["kind"][]; lede?: string }[] = [
  { id: "measurements", title: "Connection measurements", kinds: ["throughput", "readiness"], lede: "These describe this device’s connection to the named endpoint at the time shown. They are not linked to any place in this report." },
  { id: "stability", title: "Stability analysis", kinds: ["stability"], lede: "Short-term variation of small HTTP requests. Request time is not ping; failed requests are not packet loss." },
  { id: "geography", title: "Geographic infrastructure evidence", kinds: ["scan", "density", "dossier", "spatial-availability"], lede: "Crowdsourced cell records and mapped structures. These show where records were reported, not coverage or signal." },
  { id: "comparisons", title: "Network and location comparisons", kinds: ["network-compare", "location-compare"] },
  { id: "route", title: "Route analysis", kinds: ["route"] },
];

export function PassportDocument({ p }: { p: Passport }) {
  const groups = GROUPS.map((g) => ({ ...g, items: p.evidence.filter((e) => g.kinds.includes(e.kind)) })).filter((g) => g.items.length);
  const findings = p.evidence.flatMap((e) => (e.kind === "throughput" || e.kind === "stability" ? e.findings.filter((f) => f.severity !== "clear").map((f) => ({ f, from: e.title, test: e.testData })) : []));
  const recs = p.evidence.flatMap((e) => (e.kind === "readiness" ? e.assessments.filter((a) => a.status === "limitations").map((a) => ({ a, test: e.testData })) : []));
  const testData = p.evidence.some((e) => e.testData);
  const kinds = (k: EvidenceSnapshot["kind"][]) => p.evidence.filter((e) => k.includes(e.kind)).length;
  let num = 0;
  const heading = (t: string) => <h2 className="pp-h2"><span className="pp-num num">{String(++num).padStart(2, "0")}</span>{t}</h2>;
  return (
    <article className="passport-doc" data-testid="passport-doc" aria-label={p.title}>
      <header className="pp-head">
        <div className="pp-brand"><Wordmark /><span>Connectivity Passport</span></div>
        <h1 className="pp-title" data-testid="pp-title">{p.title}</h1>
        <p className="pp-meta num">Created {when(p.createdAt)} · {p.id.startsWith("preview") ? "Draft, not saved to history" : `Report ${p.id.slice(0, 8)}`} · Schema {p.schema} v{p.version}{p.options.excludeLocation ? " · Location details excluded" : ""}</p>
        {testData && <p className="pp-testdata">Contains TEST DATA from automated fixtures. Those values are not measurements.</p>}
      </header>

      {p.options.sections.summary && (
        <section className="pp-section" data-testid="pp-summary">
          {heading("Investigation summary")}
          {p.summary && <p className="pp-lede">{p.summary}</p>}
          <p>This report contains {p.evidence.length === 0 ? "no evidence yet" : [
            [kinds(["throughput"]), "connection test"], [kinds(["stability"]), "stability session"], [kinds(["readiness"]), "activity assessment"],
            [kinds(["scan", "density", "dossier", "spatial-availability"]), "geographic analysis"], [kinds(["network-compare", "location-compare"]), "comparison"], [kinds(["route"]), "route analysis"],
          ].filter(([c]) => c).map(([c, l]) => `${c} ${l}${c === 1 ? "" : "s"}`).join(", ")}. Each item is a snapshot taken at the time shown and does not change afterwards.</p>
          {p.declaredContext && <p className="pp-declared" data-testid="pp-declared"><b>User-declared context, not independently verified:</b> {p.declaredContext}</p>}
        </section>
      )}

      {groups.map((g) => (
        <section key={g.id} className="pp-section" data-testid={`pp-${g.id}`}>
          {heading(g.title)}
          {g.lede && <p className="pp-note">{g.lede}</p>}
          {g.items.map((e) => (
            <div key={e.id} className="pp-evidence" data-kind={e.kind}>
              <h3 className="pp-h3">{e.title}<span className="pp-captured num">Captured {when(e.capturedAt)}</span></h3>
              <Evidence e={e} />
            </div>
          ))}
        </section>
      ))}

      {p.options.sections.findings && (findings.length > 0 || recs.length > 0) && (
        <section className="pp-section" data-testid="pp-findings">
          {heading("Findings and recommended actions")}
          <ol className="pp-findings">
            {findings.map(({ f, from, test }, i) => (
              <li key={`f${i}`}><b>{f.observation}</b>{test ? " (TEST DATA)" : ""} <span className="pp-from">— {from}</span>
                <p>{f.explanation} <b>Try:</b> {f.action}</p><p className="pp-note">{f.limitation}</p></li>
            ))}
            {recs.map(({ a, test }, i) => <li key={`r${i}`}><b>{a.activity}: potential limitations</b>{test ? " (TEST DATA)" : ""}<p>{a.recommendation}</p></li>)}
          </ol>
          <p className="pp-note">Rule-based observations. They suggest where to look and cannot identify a definite cause.</p>
        </section>
      )}

      {p.options.sections.limitations && (
        <section className="pp-section" data-testid="pp-limitations">
          {heading("Data limitations")}
          <ul className="pp-list">{p.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
        </section>
      )}

      {p.options.sections.methodology && (
        <section className="pp-section" data-testid="pp-methodology">
          {heading("Methodology, attribution and provenance")}
          <ul className="pp-list">{p.methodology.map((l) => <li key={l}>{l}</li>)}</ul>
          {p.sources.length > 0 && (
            <Table caption="Sources" head={["Source", "Records", "Acquired", "Snapshot", "Scope", "Licence"]} rows={p.sources.map((s) => [
              s.name, n(s.recordCount), s.acquiredAt ? s.acquiredAt.slice(0, 10) : "—", s.snapshotAt ? s.snapshotAt.slice(0, 10) : "—",
              s.scopeBbox ? `${s.scopeBbox.map((v) => v.toFixed(3)).join(", ")} (${s.precisionDecimals ?? "?"} dp)` : "Whole region", s.licence])} />
          )}
        </section>
      )}
      {p.sources.length > 0 && <div className="pp-source-credits" aria-label="Source credits">
        {p.sources.map((s) => <p key={s.source} className="pp-note">{s.attribution} Source {s.attributionUrl}. Licence {s.licenceUrl}.</p>)}
      </div>}
      <footer className="pp-foot num">Signal · {p.title} · generated in the browser; nothing was uploaded.</footer>
    </article>
  );
}
