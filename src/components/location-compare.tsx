"use client";

import { Activity, ArrowLeftRight, ChevronDown, Crosshair, Eraser, Maximize2, PencilLine, ShieldQuestion } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { LocationGroup } from "@/lib/aggregate";
import { pct, radiosFor } from "@/lib/compare";
import { AREA_LIMITS, cleanLabel, RADIUS_PRESETS, type AreaResult, type AreaSpec, type LocationComparison } from "@/lib/location-compare";
import { ROUNDING_UNCERTAINTY_M } from "@/lib/route";
import type { ScopeStatus } from "@/lib/scope";
import type { SignalRecord } from "@/lib/types";
import { SideBadge, TechnologyBars } from "./compare";
import { EmptyState, SegmentedControl } from "./ui";

type Side = "a" | "b";
const fmt = (n: number) => n.toLocaleString("en-IN");
const km = (m: number) => `${(m / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km`;
const SCOPE_TEXT: Record<ScopeStatus, string> = { inside: "Inside", partial: "Partly", outside: "Outside" };

export interface LocationCompareProps {
  modeControl: ReactNode;
  a: AreaSpec | null;
  b: AreaSpec | null;
  result: LocationComparison | null;
  cellsAll: readonly SignalRecord[];
  groups: LocationGroup[];
  sharedRadius: boolean;
  minRadiusM: number;
  picking: Side | null;
  mapAvailable: boolean;
  scopeAreaKm2: number | null;
  onPick: (s: Side | null) => void;
  onSet: (s: Side, spec: AreaSpec | null) => void;
  onRadius: (s: Side | "both", m: number) => void;
  onSharedRadius: (v: boolean) => void;
  onSwap: () => void;
  onClear: () => void;
  onFit: () => void;
  onEvidence: () => void;
  onDiagnose: () => void;
  actions?: ReactNode;
}

function AreaEditor({ side, spec, p }: { side: Side; spec: AreaSpec | null; p: LocationCompareProps }) {
  const L = side.toUpperCase();
  const [lat, setLat] = useState(spec ? String(spec.lat) : "");
  const [lon, setLon] = useState(spec ? String(spec.lon) : "");
  const [err, setErr] = useState<string | null>(null);
  const radius = spec?.radiusM ?? p.a?.radiusM ?? p.b?.radiusM ?? 2000;
  const apply = () => {
    const la = Number(lat), lo = Number(lon);
    if (lat.trim() === "" || lon.trim() === "" || !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180 || (la === 0 && lo === 0)) {
      setErr("Enter a latitude (−90 to 90) and longitude (−180 to 180)."); return;
    }
    setErr(null);
    p.onSet(side, { lat: Number(la.toFixed(5)), lon: Number(lo.toFixed(5)), radiusM: radius, label: spec?.label ?? L });
  };
  return (
    <div className={`area-editor area-editor--${side}`} data-testid={`area-editor-${side}`}>
      <div className="area-row">
        <SideBadge side={side} />
        <input className="area-label" aria-label={`Area ${L} label`} maxLength={AREA_LIMITS.maxLabel} defaultValue={spec?.label ?? L} key={`${side}-${spec?.label}`}
          disabled={!spec} data-testid={`area-label-${side}`}
          onBlur={(e) => spec && p.onSet(side, { ...spec, label: cleanLabel(e.target.value, L) })}
          onKeyDown={(e) => { if (e.key === "Enter" && spec) p.onSet(side, { ...spec, label: cleanLabel(e.currentTarget.value, L) }); }} />
        <button type="button" className="btn btn--secondary btn--sm" aria-pressed={p.picking === side} disabled={!p.mapAvailable}
          onClick={() => p.onPick(p.picking === side ? null : side)} data-testid={`area-pick-${side}`}>
          <Crosshair size={14} aria-hidden />{p.picking === side ? "Click the map…" : spec ? "Move" : "Set on map"}
        </button>
      </div>
      <p className="area-coords num" data-testid={`area-coords-${side}`}>{spec ? `${spec.lat.toFixed(5)}, ${spec.lon.toFixed(5)} · ${km(spec.radiusM)} radius` : "Not set"}</p>
      <form className="area-form" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <input className="num" type="number" step="any" inputMode="decimal" placeholder="Latitude" aria-label={`Area ${L} latitude`} value={lat} onChange={(e) => setLat(e.target.value)} data-testid={`area-lat-${side}`} />
        <input className="num" type="number" step="any" inputMode="decimal" placeholder="Longitude" aria-label={`Area ${L} longitude`} value={lon} onChange={(e) => setLon(e.target.value)} data-testid={`area-lon-${side}`} />
        <button type="submit" className="btn btn--secondary btn--sm" data-testid={`area-apply-${side}`}>Set</button>
      </form>
      <div className="select-wrap area-select">
        <select aria-label={`Centre area ${L} on a reported location`} value="" data-testid={`area-loc-${side}`}
          onChange={(e) => {
            const g = p.groups.find((x) => x.key === e.target.value);
            if (g) { setLat(String(g.lat)); setLon(String(g.lon)); p.onSet(side, { lat: g.lat, lon: g.lon, radiusM: radius, label: spec?.label ?? L }); }
          }}>
          <option value="">Or choose a reported location…</option>
          {p.groups.map((g) => <option key={g.key} value={g.key}>{g.lat.toFixed(2)}° N, {g.lon.toFixed(2)}° E · {g.records.length} records</option>)}
        </select>
        <ChevronDown size={16} aria-hidden className="select-chevron" />
      </div>
      {err && <p className="field-error" role="alert">{err}</p>}
    </div>
  );
}

function RadiusControl({ p }: { p: LocationCompareProps }) {
  const opts = (r: number) => [...RADIUS_PRESETS.filter((x) => x >= p.minRadiusM).map((m) => ({ value: String(m), label: km(m) })), ...((RADIUS_PRESETS as readonly number[]).includes(r) ? [] : [{ value: String(r), label: km(r) }])];
  const ra = p.a?.radiusM ?? p.b?.radiusM ?? 2000, rb = p.b?.radiusM ?? ra;
  return (
    <div className="radius-block">
      {p.sharedRadius ? (
        <SegmentedControl label="Radius for both areas" value={String(ra)} onChange={(v) => p.onRadius("both", Number(v))} options={opts(ra)} testId="loc-radius" size="sm" />
      ) : (
        <div className="radius-pair">
          {(["a", "b"] as const).map((s) => (
            <div key={s} className="radius-side"><SideBadge side={s} />
              <SegmentedControl label={`Radius for area ${s.toUpperCase()}`} value={String(s === "a" ? ra : rb)} onChange={(v) => p.onRadius(s, Number(v))} options={opts(s === "a" ? ra : rb)} testId={`loc-radius-${s}`} size="sm" />
            </div>
          ))}
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={!p.sharedRadius} onChange={(e) => p.onSharedRadius(!e.target.checked)} data-testid="loc-unequal" />
        Use different radii
      </label>
      <p className="field-hint">{p.sharedRadius ? `Same radius for both, so the areas are equal. At least ${km(p.minRadiusM)}: positions are rounded to 0.01°.` : "Unequal areas: raw counts aren’t comparable. Use the per-km² figures, which are descriptive only."}</p>
    </div>
  );
}

const shares = (r: AreaResult, radios: string[]) => radios.map((radio) => ({ radio, count: r.radios[radio] ?? 0, pct: pct(r.radios[radio] ?? 0, r.records) }));

/** Side-by-side figures. Also used by the WebGL fallback. */
export function LocationTable({ c }: { c: LocationComparison }) {
  const row = (label: string, a: ReactNode, b: ReactNode, id: string, hint?: string) => (
    <tr data-testid={`loc-row-${id}`}><th scope="row">{label}{hint && <span className="row-hint">{hint}</span>}</th><td className="num" data-testid={`loc-${id}-a`}>{a}</td><td className="num" data-testid={`loc-${id}-b`}>{b}</td></tr>
  );
  const per = (r: AreaResult) => (r.perKm2InScope === null ? "—" : r.perKm2InScope.toLocaleString("en-IN", { maximumFractionDigits: 1 }));
  return (
    <table className="compare-table loc-table" data-testid="loc-summary">
      <caption className="sr-only">Recorded cells and geography for areas A and B</caption>
      <thead><tr><th scope="col"><span className="sr-only">Measure</span></th>
        <th scope="col"><SideBadge side="a" /><span className="loc-th-label">{c.a.spec.label}</span></th>
        <th scope="col"><SideBadge side="b" /><span className="loc-th-label">{c.b.spec.label}</span></th></tr></thead>
      <tbody>
        {row("Cell records", c.a.structureScope !== undefined && c.a.scope === "outside" ? "Unavailable" : fmt(c.a.records), c.b.structureScope !== undefined && c.b.scope === "outside" ? "Unavailable" : fmt(c.b.records), "records")}
        {row("Reported coordinates", c.a.structureScope !== undefined && c.a.scope === "outside" ? "—" : fmt(c.a.coordinates), c.b.structureScope !== undefined && c.b.scope === "outside" ? "—" : fmt(c.b.coordinates), "coords")}
        {row("Records per km²", per(c.a), per(c.b), "density", "of the part inside the study area; descriptive")}
        {row("Area", `${c.a.areaKm2.toFixed(1)} km²`, `${c.b.areaKm2.toFixed(1)} km²`, "area")}
        {row("Inside study area", `${SCOPE_TEXT[c.a.scope ?? "outside"]}${c.a.scope === "partial" ? ` · ${Math.round((c.a.scopeShare ?? 0) * 100)}%` : ""}`, `${SCOPE_TEXT[c.b.scope ?? "outside"]}${c.b.scope === "partial" ? ` · ${Math.round((c.b.scopeShare ?? 0) * 100)}%` : ""}`, "scope")}
        {row("Mapped structures (OSM)", c.a.structureScope === "outside" ? "Unavailable" : fmt(c.a.structures), c.b.structureScope === "outside" ? "Unavailable" : fmt(c.b.structures), "osm", "counted separately")}
        {row("Near the boundary", <><span className="edge-line">{fmt(c.a.edgeSensitive.inside)} in</span><span className="edge-line">{fmt(c.a.edgeSensitive.outside)} out</span></>,
          <><span className="edge-line">{fmt(c.b.edgeSensitive.inside)} in</span><span className="edge-line">{fmt(c.b.edgeSensitive.outside)} out</span></>, "edge", `records within ${ROUNDING_UNCERTAINTY_M} m of the edge; rounding could move them across`)}
      </tbody>
    </table>
  );
}

function OverlapBlock({ c }: { c: LocationComparison }) {
  const r = c.records, total = r.union;
  const seg = (n: number) => (total ? `${(n / total) * 100}%` : "0%");
  return (
    <figure className="split" data-testid="loc-overlap">
      <figcaption className="breakdown-title">
        {c.overlap === "separate" ? `The areas don’t overlap (centres ${km(c.distanceM)} apart).`
          : c.overlap === "identical" ? "Both areas are identical."
          : `The areas share ${c.sharedKm2.toFixed(1)} km²${c.overlap === "contained" ? "; one lies inside the other" : ""}. Records there count in both, once each.`}
      </figcaption>
      <div className="split-bar" aria-hidden>
        <span className="split-seg split-seg--a" style={{ width: seg(r.onlyA) }} />
        <span className="split-seg split-seg--shared" style={{ width: seg(r.both) }} />
        <span className="split-seg split-seg--b" style={{ width: seg(r.onlyB) }} />
      </div>
      <ul className="split-legend legend--inline" aria-label="Records by area">
        <li><SideBadge side="a" /><span>A only</span><span className="num" data-testid="loc-only-a">{fmt(r.onlyA)}</span></li>
        <li><SideBadge side="shared" /><span>Both</span><span className="num" data-testid="loc-both">{fmt(r.both)}</span></li>
        <li><SideBadge side="b" /><span>B only</span><span className="num" data-testid="loc-only-b">{fmt(r.onlyB)}</span></li>
      </ul>
      <p className="field-hint num" data-testid="loc-union">{fmt(r.union)} distinct records across both areas, at {fmt(c.coordinates.union)} reported coordinates.</p>
    </figure>
  );
}

function OperatorTable({ c }: { c: LocationComparison }) {
  const keys = [...new Set([...Object.keys(c.a.operators), ...Object.keys(c.b.operators)])]
    .sort((x, y) => (c.b.operators[y] ?? 0) + (c.a.operators[y] ?? 0) - (c.b.operators[x] ?? 0) - (c.a.operators[x] ?? 0) || x.localeCompare(y));
  if (!keys.length) return null;
  return (
    <table className="samples-table loc-ops num" data-testid="loc-operators">
      <caption>Network operators</caption>
      <thead><tr><th scope="col">Assignee</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
      <tbody>{keys.map((k) => <tr key={k}><td>{k}</td><td>{c.a.operators[k] ?? 0}</td><td>{c.b.operators[k] ?? 0}</td></tr>)}</tbody>
    </table>
  );
}

export function LocationCompareView(p: LocationCompareProps) {
  const both = !!(p.a && p.b);
  const [editorOpen, setEditorOpen] = useState(false);
  const showEditor = editorOpen || !both;
  const c = p.result;
  const radios = radiosFor(p.cellsAll);
  return (
    <div className="view compare" data-testid="loc-compare">
      <header className="overview-head">
        <h1 className="display">Compare</h1>
        {p.modeControl}
        <h2 className="sr-only">Location comparison</h2>
        {!both && <p className="subline">Recorded cells in two places you choose{p.scopeAreaKm2 ? `, within the ${Math.round(p.scopeAreaKm2)} km² study area` : ""}. More records is not better coverage or connectivity.</p>}
      </header>

      {both && !showEditor && (
        <section className="area-strip" aria-label="Areas" data-testid="area-strip">
          {(["a", "b"] as const).map((s) => { const a = s === "a" ? p.a! : p.b!; return (
            <p key={s} className="area-chip"><SideBadge side={s} /><span className="area-chip-label">{a.label}</span><span className="num">{km(a.radiusM)}</span></p>
          ); })}
          <div className="area-strip-actions">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => setEditorOpen(true)} data-testid="loc-edit"><PencilLine size={14} aria-hidden />Edit</button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={p.onSwap} aria-label="Swap areas A and B" data-testid="loc-swap"><ArrowLeftRight size={14} aria-hidden />Swap</button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={p.onFit} disabled={!p.mapAvailable} data-testid="loc-fit"><Maximize2 size={14} aria-hidden />Fit</button>
          </div>
        </section>
      )}

      {showEditor && (
        <section className="area-editors" aria-label="Choose areas" data-testid="area-editors">
          <AreaEditor side="a" spec={p.a} p={p} key={`a-${p.a?.lat},${p.a?.lon}`} />
          <AreaEditor side="b" spec={p.b} p={p} key={`b-${p.b?.lat},${p.b?.lon}`} />
          <RadiusControl p={p} />
          <div className="ins-actions">
            {both && <button type="button" className="btn btn--primary" onClick={() => setEditorOpen(false)} data-testid="loc-done">Show results</button>}
            <button type="button" className="btn btn--secondary" onClick={p.onSwap} disabled={!p.a && !p.b} data-testid="loc-swap-edit"><ArrowLeftRight size={15} aria-hidden />Swap</button>
            <button type="button" className="btn btn--secondary" onClick={p.onFit} disabled={!p.mapAvailable || (!p.a && !p.b)}><Maximize2 size={15} aria-hidden />Fit</button>
            <button type="button" className="btn btn--secondary" onClick={() => { p.onClear(); setEditorOpen(false); }} disabled={!p.a && !p.b} data-testid="loc-clear"><Eraser size={15} aria-hidden />Clear</button>
          </div>
        </section>
      )}

      {!both && (
        <EmptyState icon={Crosshair} title={p.a || p.b ? "Choose the second area" : "Choose two areas to compare"} testId="loc-empty">
          Set A and B on the map, by coordinates, or from a reported location. Device location is never used.
        </EmptyState>
      )}

      {c && (
        <div className="compare-results" data-testid="loc-results">
          <LocationTable c={c} />
          {!c.equalRadii && <p className="inline-note" data-testid="loc-unequal-note">Unequal areas ({c.a.areaKm2.toFixed(1)} vs {c.b.areaKm2.toFixed(1)} km²). Compare the per-km² figures; raw counts favour the larger area.</p>}
          {(c.a.scope !== "inside" || c.b.scope !== "inside") && (
            <p className="inline-note" data-testid="loc-scope-note">Part of the comparison lies outside the cellular study area. Records were never collected there, which is not the same as no coverage.</p>
          )}
          {(c.a.structureScope === "partial" || c.b.structureScope === "partial") && <p className="field-hint">OSM totals count only the portions within the extract.</p>}
          <OverlapBlock c={c} />
          {p.actions}
          {c.a.records + c.b.records > 0 && <TechnologyBars a={{ radios: shares(c.a, radios) }} b={{ radios: shares(c.b, radios) }} caption="Technology, as a share of each area’s records" />}
          <OperatorTable c={c} />
          <section className="loc-connection" aria-labelledby="loc-conn-title" data-testid="loc-connection">
            <h3 id="loc-conn-title" className="block-title">Connection quality</h3>
            <p className="field-hint">Connection quality not measured for this location. Diagnose measures this device’s current connection, wherever it is, and is never linked to A or B.</p>
            <button type="button" className="btn btn--secondary btn--sm" onClick={p.onDiagnose} data-testid="loc-diagnose"><Activity size={14} aria-hidden />Open Diagnose</button>
          </section>
          <button type="button" className="btn btn--secondary" onClick={p.onEvidence} data-testid="evidence-open"><ShieldQuestion size={15} aria-hidden />Data confidence for A and B</button>
          <details className="more" data-testid="loc-method">
            <summary>How this is calculated<ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
            <div className="more-body"><p className="field-hint">
              Each area is a geodesic circle. A record counts if its reported position is within the radius (inclusive). Records in both circles appear in both columns and once in the union.
              Area uses the spherical cap; the shared area uses the circle–circle lens. The share inside the study area is estimated on a 121 × 121 grid.
              Per-km² figures divide by the part inside the study area. They describe where crowdsourced records were reported, not coverage, signal or quality.
              Records near the edge sit within ±{ROUNDING_UNCERTAINTY_M} m of the boundary, so 0.01° rounding could move them in or out.
            </p></div>
          </details>
        </div>
      )}
      <p className="footnote">{both ? "Counts show where crowdsourced records were reported; more records is not better coverage or connectivity. " : ""}Areas you choose are kept in this tab and in the page link. Your device location is never used as A or B.</p>
    </div>
  );
}
