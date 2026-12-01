"use client";

import { ArrowLeftRight, Crosshair, MapPinOff, SearchX } from "lucide-react";
import { useId, type ReactNode } from "react";
import type { Comparison, CompareLocation, OperatorSummary } from "@/lib/compare";
import type { ScopeStatus } from "@/lib/scope";
import { EmptyState, SegmentedControl } from "./ui";

const fmt = (n: number) => n.toLocaleString("en-IN");
const fmtPct = (p: number | null) => (p === null ? "—" : `${p.toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

/** Letter badge: the non-colour identifier for each side of a comparison. */
export function SideBadge({ side }: { side: "a" | "b" | "shared" }) {
  return <span className={`side-badge side-badge--${side}`} aria-hidden>{side === "shared" ? "A+B" : side.toUpperCase()}</span>;
}

function OperatorPicker({ side, value, options, onChange, testId }: { side: "a" | "b"; value: string; options: { key: string; count: number }[]; onChange: (v: string) => void; testId: string }) {
  const id = useId();
  return (
    <div className="picker">
      <label htmlFor={id} className="picker-label"><SideBadge side={side} /><span className="sr-only">Assignment {side.toUpperCase()}</span></label>
      <div className="select-wrap">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
          {options.map((o) => <option key={o.key} value={o.key}>{o.key}</option>)}
        </select>
      </div>
    </div>
  );
}

function SummaryTable({ a, b }: { a: OperatorSummary; b: OperatorSummary }) {
  return (
    <table className="compare-table" data-testid="compare-summary">
      <caption className="sr-only">Recorded cells and reported coordinates for each assignment</caption>
      <thead>
        <tr><th scope="col"><span className="sr-only">Measure</span></th><th scope="col"><SideBadge side="a" /><span className="sr-only">Assignment A</span></th><th scope="col"><SideBadge side="b" /><span className="sr-only">Assignment B</span></th></tr>
      </thead>
      <tbody>
        <tr><th scope="row">Cell records</th><td className="num" data-testid="cmp-records-a">{fmt(a.records)}</td><td className="num" data-testid="cmp-records-b">{fmt(b.records)}</td></tr>
        <tr><th scope="row">Reported coordinates</th><td className="num" data-testid="cmp-coords-a">{fmt(a.coordinates)}</td><td className="num" data-testid="cmp-coords-b">{fmt(b.coordinates)}</td></tr>
      </tbody>
    </table>
  );
}

export function TechnologyBars({ a, b, caption = "Technology, as a share of each assignment’s records" }: { a: Pick<OperatorSummary, "radios">; b: Pick<OperatorSummary, "radios">; caption?: string }) {
  return (
    <figure className="tech" data-testid="compare-tech">
      <figcaption className="breakdown-title">{caption}</figcaption>
      <dl className="tech-rows">
        {a.radios.map((ra, i) => {
          const rb = b.radios[i];
          return (
            <div key={ra.radio} className="tech-row" data-testid={`tech-${ra.radio}`}>
              <dt>{ra.radio}</dt>
              <dd>
                {([["a", ra], ["b", rb]] as const).map(([side, r]) => (
                  <div key={side} className="tech-bar-row">
                    <SideBadge side={side} />
                    <span className="tech-bar" aria-hidden><span className={`tech-fill tech-fill--${side}`} style={{ transform: `scaleX(${(r.pct ?? 0) / 100})` }} /></span>
                    <span className="tech-value num"><span className="tech-pct">{fmtPct(r.pct)}</span><span className="tech-count">{fmt(r.count)}</span></span>
                    <span className="sr-only">Assignment {side.toUpperCase()}: {r.count} {ra.radio} records, {fmtPct(r.pct)}</span>
                  </div>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
    </figure>
  );
}

function CoordinateSplit({ c }: { c: Comparison }) {
  const total = c.onlyA + c.shared + c.onlyB;
  const seg = (n: number) => (total ? `${(n / total) * 100}%` : "0%");
  return (
    <figure className="split" data-testid="compare-split">
      <figcaption className="breakdown-title">Reported coordinates, and the map key</figcaption>
      <div className="split-bar" aria-hidden>
        <span className="split-seg split-seg--a" style={{ width: seg(c.onlyA) }} />
        <span className="split-seg split-seg--shared" style={{ width: seg(c.shared) }} />
        <span className="split-seg split-seg--b" style={{ width: seg(c.onlyB) }} />
      </div>
      <ul className="split-legend legend--inline" data-testid="compare-legend-inline" aria-label="Compare legend">
        <li><SideBadge side="a" /><span>A only</span><span className="num" data-testid="cmp-only-a">{c.onlyA}</span></li>
        <li><SideBadge side="shared" /><span>Both</span><span className="num" data-testid="cmp-shared">{c.shared}</span></li>
        <li><SideBadge side="b" /><span>B only</span><span className="num" data-testid="cmp-only-b">{c.onlyB}</span></li>
      </ul>
    </figure>
  );
}

const scopeText: Record<ScopeStatus, string> = {
  inside: "The scan lies within the cellular study area.",
  partial: "Partial: part of this scan lies outside the cellular study area, so counts cover only the overlap.",
  outside: "This scan lies outside the available cellular dataset. Records were not collected there, which is different from no coverage.",
};

export interface CompareViewProps {
  comparison: Comparison;
  options: { key: string; count: number }[];
  onChange: (side: "a" | "b", key: string) => void;
  onSwap: () => void;
  scope: "study" | "scan";
  onScope: (s: "study" | "scan") => void;
  scanAvailable: boolean;
  onScanCentre: () => void;
  onLocation: (l: CompareLocation) => void;
  selectedKey: string | null;
  scopeAreaKm2: number | null;
  onEvidence?: () => void;
  modeControl?: ReactNode;
  actions?: ReactNode;
}

export function CompareView(p: CompareViewProps) {
  const c = p.comparison;
  const empty = c.a.records + c.b.records === 0;
  return (
    <div className="view compare" data-testid="compare-view">
      <header className="overview-head">
        <h1 className="display">Compare</h1>
        {p.modeControl}
        <p className="subline">Recorded cells for two historical ITU assignments{p.scopeAreaKm2 ? ` in the ${Math.round(p.scopeAreaKm2)} km² study area` : ""}. More records is not more coverage, signal or quality.</p>
      </header>

      <div className="picker-row">
        <OperatorPicker side="a" value={c.a.key} options={p.options} onChange={(v) => p.onChange("a", v)} testId="compare-a" />
        <button type="button" className="swap-btn" onClick={p.onSwap} aria-label="Swap assignments A and B" data-testid="compare-swap"><ArrowLeftRight size={16} aria-hidden /></button>
        <OperatorPicker side="b" value={c.b.key} options={p.options} onChange={(v) => p.onChange("b", v)} testId="compare-b" />
      </div>
      {(!c.a.resolved || !c.b.resolved) && <p className="field-hint" data-testid="compare-unresolved">Unknown operators are codes with no authoritative assignment; they are shown by MCC/MNC rather than guessed.</p>}

      <div className="field">
        <span className="field-label">Area</span>
        {p.scanAvailable ? (
          <SegmentedControl label="Comparison area" value={p.scope} onChange={p.onScope} testId="compare-scope"
            options={[{ value: "study", label: "Study area" }, { value: "scan", label: c.scope.radiusM ? `Area Scan ${c.scope.radiusM / 1000} km` : "Area Scan" }]} />
        ) : (
          <div className="inline-action"><span className="field-hint">Compare within a radius by running an Area Scan.</span>
            <button type="button" className="btn btn--secondary btn--sm" onClick={p.onScanCentre} data-testid="compare-scan-centre"><Crosshair size={14} aria-hidden />Scan map centre</button></div>
        )}
      </div>
      {c.scope.kind === "scan" && c.scope.status && c.scope.status !== "inside" && (
        <EmptyState icon={MapPinOff} title={c.scope.status === "partial" ? "Partial comparison" : "Outside available cellular dataset"} tone="caution" testId={`compare-scope-${c.scope.status}`}>
          {scopeText[c.scope.status]}
        </EmptyState>
      )}

      {c.sameOperator ? (
        <EmptyState icon={ArrowLeftRight} title="Choose two different assignments" testId="compare-same">Both sides are set to {c.a.key}.</EmptyState>
      ) : empty && c.scope.status !== "outside" ? (
        <EmptyState icon={SearchX} title="Neither assignment has records here" testId="compare-empty">Try the full study area or another pair.</EmptyState>
      ) : !empty ? (
        <div className="compare-results" key={`${c.a.key}|${c.b.key}|${c.scope.kind}`}>
          <SummaryTable a={c.a} b={c.b} />
          <TechnologyBars a={c.a} b={c.b} />
          <CoordinateSplit c={c} />
          {p.actions}
          <div className="list-head">By reported coordinate</div>
          <ul className="record-list" data-testid="compare-locations">
            {c.locations.map((l) => (
              <li key={l.key}>
                <button type="button" className="record-row" aria-pressed={p.selectedKey === l.key} onClick={() => p.onLocation(l)}>
                  <SideBadge side={l.kind} />
                  <span className="record-main"><span className="record-title num">{l.lat.toFixed(2)}° N, {l.lon.toFixed(2)}° E</span></span>
                  <span className="cmp-counts num"><span>A {l.a}</span><span>B {l.b}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="footnote">Map markers are reported coordinates (rounded to 0.01°), not towers. Names are 2018 ITU E.212 assignees, not current brands.
        {p.onEvidence && <> <button type="button" className="link-btn" onClick={p.onEvidence} data-testid="evidence-open">Data confidence</button></>}</p>
    </div>
  );
}
