"use client";

import { ChevronDown, Crosshair, Eraser, Flag, Maximize2, PencilLine, Plus, Route as RouteIcon, Trash2, Undo2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { BIN_LABELS, densitySummary, type DensityCell, type GridSize } from "@/lib/density";
import { CORRIDOR_PRESETS, EVIDENCE_LABEL, interpolate, pathLengthM, ROUNDING_UNCERTAINTY_M, ROUTE_LIMITS, type Availability, type LatLon, type RouteAnalysis, type SegmentResult } from "@/lib/route";
import { FilterControl, kindLabel } from "./controls";
import { OPERATOR_DISCLOSURE } from "@/lib/operator-identity";
import { DataBreakdown, EmptyState, Metric, Section, SegmentedControl } from "./ui";

export type InsightsMode = "route" | "density";
export const fmtKm = (m: number) => (m >= 1000 ? `${(m / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km` : `${Math.round(m)} m`);
const rows = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, count]) => ({ label, count, muted: /^Unknown|unknown/.test(label) }));

/** Non-colour availability glyph: filled, half, hollow. */
export function AvailabilityMark({ a }: { a: Availability }) {
  return <span className={`avail avail--${a}`} aria-hidden />;
}
const AVAIL_TEXT: Record<Availability, string> = { inside: "Within study area", partial: "Partly outside study area", outside: "Outside study area" };

export interface Filters { radio: string; operator: string; radios: string[]; operators: [string, number][]; onRadio: (v: string) => void; onOperator: (v: string) => void }

function FilterBlock({ f }: { f: Filters }) {
  const active = (f.radio !== "all" ? 1 : 0) + (f.operator !== "all" ? 1 : 0);
  return (
    <details className="more" data-testid="ins-filters" {...(active ? { open: true } : {})}>
      <summary>Radio and operator<span className="more-meta">{active ? `${active} active` : "All records"}</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
      <div className="more-body">
        <SegmentedControl label="Radio technology" value={f.radio} onChange={f.onRadio} testId="ins-radio" size="sm"
          options={[{ value: "all", label: "All" }, ...f.radios.map((r) => ({ value: r, label: r }))]} />
        <FilterControl label="Network operator" hint={OPERATOR_DISCLOSURE} value={f.operator} onChange={f.onOperator} testId="ins-operator"
          options={[{ value: "all", label: "All operators" }, ...f.operators.map(([o, n]) => ({ value: o, label: `${o} (${n})` }))]} />
      </div>
    </details>
  );
}

/* ================= Route ================= */
export interface RouteProps {
  waypoints: LatLon[]; editing: boolean; halfWidthM: number; minHalfWidthM: number; analysis: RouteAnalysis | null; error: string | null;
  selected: number | null; mapAvailable: boolean; filters: Filters;
  onEdit: () => void; onUndo: () => void; onClear: () => void; onFinish: () => void; onFit: () => void;
  onHalfWidth: (m: number) => void; onSelect: (i: number | null) => void;
  onSetWaypoints: (pts: LatLon[]) => void;
  actions?: ReactNode;
}

function WaypointEditor({ p }: { p: RouteProps }) {
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const full = p.waypoints.length >= ROUTE_LIMITS.maxWaypoints;
  const valid = (la: number, lo: number) => Number.isFinite(la) && Number.isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180 && !(la === 0 && lo === 0);
  const add = () => {
    const la = Number(lat), lo = Number(lon);
    if (lat.trim() === "" || lon.trim() === "" || !valid(la, lo)) { setErr("Enter a latitude (−90 to 90) and longitude (−180 to 180)."); return; }
    if (full) { setErr(`A path can have at most ${ROUTE_LIMITS.maxWaypoints} waypoints.`); return; }
    const next = [...p.waypoints, { lat: la, lon: lo }];
    if (pathLengthM(next) > ROUTE_LIMITS.maxLengthM) { setErr(`Paths are limited to ${ROUTE_LIMITS.maxLengthM / 1000} km.`); return; }
    setErr(null); setLat(""); setLon(""); p.onSetWaypoints(next);
  };
  const setAt = (i: number, key: "lat" | "lon", v: string) => {
    const n = Number(v);
    const pt = { ...p.waypoints[i], [key]: n };
    if (!valid(pt.lat, pt.lon)) return;
    p.onSetWaypoints(p.waypoints.map((w, j) => (j === i ? pt : w)));
  };
  return (
    <div className="wp-editor" data-testid="wp-editor">
      {p.waypoints.length > 0 && (
        <ol className="wp-list">
          {p.waypoints.map((w, i) => (
            <li key={i} className="wp-row" data-testid={`wp-${i}`}>
              <span className="wp-index num" aria-hidden>{i === 0 ? "S" : i === p.waypoints.length - 1 && i > 0 ? "E" : i + 1}</span>
              <input className="num" type="number" step="0.00001" aria-label={`Waypoint ${i + 1} latitude`} defaultValue={w.lat} key={`la${i}-${w.lat}`}
                onBlur={(e) => setAt(i, "lat", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setAt(i, "lat", e.currentTarget.value); }} />
              <input className="num" type="number" step="0.00001" aria-label={`Waypoint ${i + 1} longitude`} defaultValue={w.lon} key={`lo${i}-${w.lon}`}
                onBlur={(e) => setAt(i, "lon", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setAt(i, "lon", e.currentTarget.value); }} />
              {i < p.waypoints.length - 1 && !full && (
                <button type="button" className="icon-btn icon-btn--plain wp-btn" aria-label={`Insert a waypoint between ${i + 1} and ${i + 2}`} data-testid={`wp-insert-${i}`}
                  onClick={() => p.onSetWaypoints([...p.waypoints.slice(0, i + 1), interpolate(p.waypoints[i], p.waypoints[i + 1], 0.5), ...p.waypoints.slice(i + 1)])}>
                  <Plus size={15} aria-hidden />
                </button>
              )}
              <button type="button" className="icon-btn icon-btn--plain wp-btn" aria-label={`Remove waypoint ${i + 1}`} data-testid={`wp-remove-${i}`}
                onClick={() => p.onSetWaypoints(p.waypoints.filter((_, j) => j !== i))}><X size={15} aria-hidden /></button>
            </li>
          ))}
        </ol>
      )}
      <form className="wp-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="num" type="number" step="any" inputMode="decimal" placeholder="Latitude" aria-label="New waypoint latitude" value={lat} onChange={(e) => setLat(e.target.value)} data-testid="wp-lat" />
        <input className="num" type="number" step="any" inputMode="decimal" placeholder="Longitude" aria-label="New waypoint longitude" value={lon} onChange={(e) => setLon(e.target.value)} data-testid="wp-lon" />
        <button type="submit" className="btn btn--secondary btn--sm" disabled={full} data-testid="wp-add"><Plus size={14} aria-hidden />Add</button>
      </form>
      {err && <p className="field-error" role="alert" data-testid="wp-error">{err}</p>}
      <p className="field-hint">Decimal degrees (WGS84). Up to {ROUTE_LIMITS.maxWaypoints} waypoints and {ROUTE_LIMITS.maxLengthM / 1000} km.</p>
    </div>
  );
}

function SegmentRow({ s, selected, onSelect }: { s: SegmentResult; selected: boolean; onSelect: () => void }) {
  return (
    <li className="seg" data-evidence={s.evidence} data-testid={`seg-${s.index}`}>
      <button type="button" className="seg-row" aria-pressed={selected} onClick={onSelect}>
        <span className="seg-index num">{s.index + 1}</span>
        <span className="seg-main">
          <span className="seg-range num">{(s.startM / 1000).toFixed(1)}–{(s.endM / 1000).toFixed(1)} km</span>
          <span className="seg-evidence"><AvailabilityMark a={s.availability} />{EVIDENCE_LABEL[s.evidence]}</span>
        </span>
        <span className="seg-count num"><b>{s.records}</b><small>{s.coordinates === 1 ? "1 coord." : `${s.coordinates} coords.`}</small></span>
      </button>
      {selected && (
        <dl className="seg-detail num" data-testid="seg-detail">
          <div><dt>Length</dt><dd>{fmtKm(s.lengthM)}</dd></div>
          <div><dt>Records in corridor</dt><dd>{s.records}</dd></div>
          <div><dt>Reported coordinates</dt><dd>{s.coordinates}</dd></div>
          <div><dt>Nearest reported coordinate</dt><dd>{s.nearestM === null ? "—" : fmtKm(s.nearestM)}</dd></div>
          <div><dt>Dataset availability</dt><dd>{AVAIL_TEXT[s.availability]}{s.availability === "partial" ? (s.lengthM - s.insideM < 1 ? "; path inside, corridor crosses the edge" : `; ${fmtKm(s.insideM)} of path inside`) : ""}</dd></div>
          <div className="seg-detail-wide"><dt>Uncertainty</dt><dd>Positions are rounded to 0.01°, so each can be up to ~{ROUNDING_UNCERTAINTY_M} m from where it was reported.{s.availability !== "inside" ? " Records outside the study area were never collected." : ""}</dd></div>
        </dl>
      )}
    </li>
  );
}

export function RoutePanel(p: RouteProps) {
  const a = p.analysis;
  const n = p.waypoints.length;
  return (
    <>
      <section className="ins-bar" data-testid="route-bar" aria-label="Path editor">
        <p className="ins-status" role="status" data-testid="route-status">
          {p.editing
            ? n === 0 ? (p.mapAvailable ? "Click or tap the map to place the start." : "Enter coordinates below to place the start.")
              : n === 1 ? "Add at least one more waypoint." : `${n} waypoints, ${fmtKm(pathLengthM(p.waypoints))}. Add more or finish.`
            : a ? `Path finished: ${n} waypoints` : "No path yet"}
        </p>
        <div className="ins-actions">
          {p.editing ? (
            <>
              <button type="button" className="btn btn--primary" disabled={n < 2} onClick={p.onFinish} data-testid="route-finish"><Flag size={15} aria-hidden />Finish path</button>
              <button type="button" className="btn btn--secondary" disabled={n === 0} onClick={p.onUndo} data-testid="route-undo"><Undo2 size={15} aria-hidden />Undo</button>
              <button type="button" className="btn btn--secondary" disabled={n === 0} onClick={p.onClear} data-testid="route-clear"><Eraser size={15} aria-hidden />Clear</button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn--primary" onClick={p.onEdit} data-testid="route-edit">
                {n ? <><PencilLine size={15} aria-hidden />Edit path</> : <><RouteIcon size={15} aria-hidden />Draw a path</>}
              </button>
              {n > 0 && <button type="button" className="btn btn--secondary" onClick={p.onFit} disabled={!p.mapAvailable} data-testid="route-fit"><Maximize2 size={15} aria-hidden />Fit</button>}
              {n > 0 && <button type="button" className="btn btn--secondary" onClick={p.onClear} data-testid="route-clear"><Trash2 size={15} aria-hidden />Clear</button>}
            </>
          )}
        </div>
      </section>

      {!(a && !p.editing) && <p className="subline note" data-testid="route-note">A path you draw, measured as straight lines between waypoints. Not road navigation. Counts show where cell records were reported, not coverage or signal.</p>}
      {p.error && <EmptyState icon={X} title="This path can’t be analysed" tone="caution" testId="route-error">{p.error}</EmptyState>}

      {!a && !p.editing && n === 0 && (
        <EmptyState icon={RouteIcon} title="Draw a path to analyse it" testId="route-empty">
          Place a start and an end, plus any waypoints between, then finish. Signal counts recorded cell coordinates within a corridor along it.
        </EmptyState>
      )}

      {a && !p.editing && (
        <>
          <section className="figures" aria-label="Route summary" data-testid="route-summary">
            <Metric hero label="path length" value={fmtKm(a.lengthM)} testId="route-length" />
            <div className="figures-secondary">
              <Metric label="cell records in corridor" value={a.structureScope !== undefined && a.availability === "outside" ? "Unavailable" : a.records} testId="route-records" />
              <Metric label="reported coordinates" value={a.structureScope !== undefined && a.availability === "outside" ? "—" : a.coordinates} testId="route-coords" />
            </div>
          </section>
          <p className="field-hint route-note" data-testid="route-note">Straight lines between your waypoints, not road navigation. Counts show where cell records were reported, not coverage or signal.</p>
          <p className="route-availability num" data-testid="route-availability">
            <AvailabilityMark a={a.availability} />
            {a.availability === "inside" ? "Entire corridor lies within the cellular study area."
              : a.availability === "outside" ? "This path lies outside the loaded cellular dataset. No records were collected there; that is not the same as no coverage."
              : a.lengthM - a.insideM < 1 ? "The path lies inside the cellular study area, but part of its corridor extends beyond it, where no records were collected."
              : `${fmtKm(a.insideM)} of ${fmtKm(a.lengthM)} lies inside the cellular study area; the rest has no data.`}
          </p>
          {a.nearestM !== null && <p className="field-hint num" data-testid="route-nearest">Nearest reported coordinate to the path: {fmtKm(a.nearestM)}.</p>}

          <Section title="Corridor" id="sec-corridor">
            <SegmentedControl label="Corridor half-width" value={String(p.halfWidthM)} onChange={(v) => p.onHalfWidth(Number(v))} testId="corridor"
              options={[...CORRIDOR_PRESETS.map((m) => ({ value: String(m), label: `${m / 1000} km` })), ...((CORRIDOR_PRESETS as readonly number[]).includes(p.halfWidthM) ? [] : [{ value: String(p.halfWidthM), label: fmtKm(p.halfWidthM) }])]} />
            <p className="field-hint">Distance either side of the path. At least {p.minHalfWidthM / 1000} km because positions are rounded to 0.01°.</p>
          </Section>

          <Section title="Segments" id="sec-segments" action={<span className="more-meta num">{a.segments.length} × {fmtKm(ROUTE_LIMITS.segmentLengthM)}</span>}>
            <ul className="seg-legend" aria-label="Segment key">
              {(["records", "none", "partial", "outside"] as const).map((e) => <li key={e} data-evidence={e}><span className="seg-key" aria-hidden />{EVIDENCE_LABEL[e]} <b className="num">{a.evidenceCounts[e]}</b></li>)}
            </ul>
            <ol className="seg-list" data-testid="seg-list">
              {a.segments.map((s) => <SegmentRow key={s.index} s={s} selected={p.selected === s.index} onSelect={() => p.onSelect(p.selected === s.index ? null : s.index)} />)}
            </ol>
          </Section>

          {a.records > 0 && (
            <>
              <DataBreakdown title="Radio technology" rows={rows(a.radios)} testId="route-radios" />
              <DataBreakdown title="Network operators" rows={rows(a.operators)} testId="route-operators" />
            </>
          )}
          <section className="scan-block" aria-labelledby="route-osm">
            <h3 id="route-osm" className="block-title"><span className="swatch swatch--structure" aria-hidden />Mapped structures in corridor</h3>
            <p className="field-hint" data-testid="route-structures">{a.structureScope === "outside" ? "Mapped telecom data is unavailable outside the OSM extract." : a.structures.length
              ? `${a.structures.length} OpenStreetMap ${a.structures.length === 1 ? "structure" : "structures"} (${[...new Set(a.structures.map((s) => kindLabel(s.record.infrastructureKind)))].join(", ")}). Counted separately from cell records.`
              : "No OpenStreetMap telecom structures within the corridor. Counted separately from cell records."}</p>
            {a.structureScope === "partial" && <p className="field-hint">Only the corridor portion inside the OSM extract is counted.</p>}
          </section>
          {p.actions}
        </>
      )}

      <details className="more" data-testid="route-waypoints" {...(p.editing || !p.mapAvailable ? { open: true } : {})}>
        <summary>Waypoints and coordinates<span className="more-meta num">{n}</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
        <div className="more-body"><WaypointEditor p={p} /></div>
      </details>
      <FilterBlock f={p.filters} />
      <p className="footnote">Each reported coordinate is counted once, in the segment nearest to it. Records are logical cells, not towers.</p>
    </>
  );
}

/* ================= Density ================= */
export interface DensityProps {
  cells: DensityCell[]; size: GridSize; selected: string | null; filters: Filters; scopeAreaKm2: number | null;
  onSize: (s: GridSize) => void; onSelect: (id: string | null) => void;
  actions?: ReactNode;
  structureMode?: boolean;
  sourceControl?: ReactNode;
}
const cellName = (c: DensityCell) => `${c.centre.lat.toFixed(3)}° N, ${c.centre.lon.toFixed(3)}° E`;
const COVERAGE_TEXT = { inside: "Inside study area", partial: "Extends beyond study area", outside: "Outside study area" };

export function DensityTable({ cells, selected, onSelect, limit }: { cells: DensityCell[]; selected: string | null; onSelect: (id: string) => void; limit?: number }) {
  const sorted = [...cells].sort((a, b) => b.records - a.records || b.iy - a.iy || a.ix - b.ix);
  return (
    <table className="samples-table density-table num" data-testid="density-table">
      <caption className="sr-only">Grid cells by record count</caption>
      <thead><tr><th scope="col">Cell centre</th><th scope="col">Records</th><th scope="col">Coordinates</th><th scope="col">Area</th></tr></thead>
      <tbody>
        {sorted.slice(0, limit ?? sorted.length).map((c) => (
          <tr key={c.id} aria-selected={c.id === selected} data-coverage={c.coverage}>
            <td><button type="button" className="link-btn" onClick={() => onSelect(c.id)}>{cellName(c)}</button>{c.coverage !== "inside" && <span className="cov-flag" title={COVERAGE_TEXT[c.coverage]}>{c.coverage === "partial" ? " ◐" : " ○"}</span>}</td>
            <td>{c.records}</td><td>{c.coordinates}</td><td>{c.areaKm2.toFixed(1)} km²</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DensityPanel(p: DensityProps) {
  const s = densitySummary(p.cells);
  const sel = p.selected ? p.cells.find((c) => c.id === p.selected) ?? null : null;
  const unit = p.size === 1 ? "0.01°" : "0.02°";
  const area = p.cells[0]?.areaKm2;
  return (
    <>
      {p.sourceControl}
      <section className="figures" aria-label="Density summary" data-testid="density-summary">
        <Metric hero label={p.structureMode ? "mapped telecom features in grid" : "cell records in grid"} value={s.records} testId="density-records" />
        <div className="figures-secondary">
          <Metric label={`${unit} cells with records`} value={s.cellsWithRecords} testId="density-cells" />
          {!p.structureMode && <Metric label="empty cells in study area" value={s.emptyInScope} testId="density-empty" />}
        </div>
      </section>
      <p className="subline note">{p.structureMode ? "Counts of mapped OSM telecom features. The grid displays only cells containing records. Mapping completeness is unknown." : "Counts of crowdsourced cell records per grid cell. Not signal strength, coverage, capacity or a count of towers."}</p>

      <Section title="Grid" id="sec-grid">
        <SegmentedControl label="Grid cell size" value={String(p.size)} onChange={(v) => p.onSize(Number(v) as GridSize)} testId="grid-size"
          options={[{ value: "1", label: "0.01°" }, { value: "2", label: "0.02°" }]} />
        <p className="field-hint num">One cell ≈ {area ? area.toFixed(1) : "—"} km². {p.structureMode ? "Cell area varies with latitude." : p.size === 1 ? "Matches the source’s 0.01° rounding: one reported coordinate per cell." : "Groups up to four reported coordinates."}</p>
        <ul className="density-legend" data-testid="density-legend" aria-label="Density key">
          {BIN_LABELS.map((l, i) => <li key={l}><span className={`dens-swatch dens-swatch--${i}`} aria-hidden />{l}</li>)}
          <li className="density-legend-unit">records per cell</li>
        </ul>
        {!p.structureMode && <ul className="density-notes">
          <li><span className="dens-swatch dens-swatch--partial" aria-hidden />Dashed edge: cell extends beyond the study area</li>
          <li><span className="dens-swatch dens-swatch--mask" aria-hidden />Dimmed: outside the loaded dataset{p.scopeAreaKm2 ? ` (study area ${Math.round(p.scopeAreaKm2)} km²)` : ""}</li>
        </ul>}
      </Section>

      <section className="density-inspect" aria-live="polite" data-testid="density-inspect">
        {sel ? (
          <>
            <div className="list-head">Selected cell <button type="button" className="link-btn" onClick={() => p.onSelect(null)}>Clear</button></div>
            <h3 className="density-inspect-title num" data-testid="density-selected">{sel.records} records · {sel.coordinates} reported {sel.coordinates === 1 ? "coordinate" : "coordinates"}</h3>
            <p className="field-hint num">{sel.bounds[1].toFixed(3)}–{sel.bounds[3].toFixed(3)}° N, {sel.bounds[0].toFixed(3)}–{sel.bounds[2].toFixed(3)}° E · {sel.areaKm2.toFixed(1)} km² · {p.structureMode ? "OSM extract" : COVERAGE_TEXT[sel.coverage]}</p>
            {p.structureMode ? <DataBreakdown title="Mapped feature types" rows={rows(sel.operators).map((row) => ({ ...row, label: kindLabel(row.label) }))} /> : sel.records > 0 ? (
              <>
                <DataBreakdown title="Radio technology" rows={rows(sel.radios)} />
                <DataBreakdown title="Network operators" rows={rows(sel.operators)} />
              </>
            ) : <p className="field-hint">No records match{p.filters.radio !== "all" || p.filters.operator !== "all" ? " these filters" : ""} in this cell. Inside the study area, this means none were reported, not that there is no coverage.</p>}
          </>
        ) : <p className="field-hint"><Crosshair size={14} aria-hidden className="inline-icon" /> Select a cell on the map or in the table to inspect it.</p>}
      </section>

      {p.actions}
      {!p.structureMode && <FilterBlock f={p.filters} />}
      <details className="more" data-testid="density-all">
        <summary>{p.structureMode ? "Top 100 recorded cells" : "All cells"}<span className="more-meta num">{p.cells.length}</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
        <div className="more-body"><DensityTable cells={p.cells} selected={p.selected} onSelect={p.onSelect} limit={p.structureMode ? 100 : undefined} /></div>
      </details>
      <p className="footnote">Aggregation unit: {unit} latitude × longitude{p.structureMode ? "." : ", aligned to the source’s rounding lattice."} {s.outsideRecords ? `${s.outsideRecords} records lie outside the study area.` : ""}</p>
    </>
  );
}

/** Map-region replacement when WebGL is unavailable: the tabular views stay fully usable. */
export function InsightsFallback({ reason, mode, analysis, cells, selectedSeg, selectedCell, onSeg, onCell }: {
  reason: string; mode: InsightsMode; analysis: RouteAnalysis | null; cells: DensityCell[]; selectedSeg: number | null; selectedCell: string | null;
  onSeg: (i: number) => void; onCell: (id: string) => void;
}) {
  return (
    <div className="map-fallback" data-testid="map-fallback">
      <div className="map-fallback-inner">
        <EmptyState icon={X} title="Map unavailable" tone="caution">{reason} Insights still works: enter waypoints as coordinates in the panel; results appear here and in the panel.</EmptyState>
        {mode === "route" ? (analysis ? (
          <table className="samples-table num" data-testid="fallback-segments">
            <caption>Segments along the path</caption>
            <thead><tr><th scope="col">#</th><th scope="col">Along path</th><th scope="col">Records</th><th scope="col">Coordinates</th><th scope="col">Evidence</th></tr></thead>
            <tbody>{analysis.segments.map((s) => (
              <tr key={s.index} aria-selected={s.index === selectedSeg}><td><button type="button" className="link-btn" onClick={() => onSeg(s.index)}>{s.index + 1}</button></td>
                <td>{(s.startM / 1000).toFixed(1)}–{(s.endM / 1000).toFixed(1)} km</td><td>{s.records}</td><td>{s.coordinates}</td><td>{EVIDENCE_LABEL[s.evidence]}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="field-hint">No finished path yet. Add at least two waypoints in the panel and finish.</p>)
          : <DensityTable cells={cells} selected={selectedCell} onSelect={onCell} />}
      </div>
    </div>
  );
}
