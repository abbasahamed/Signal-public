"use client";

import { brandKey, operatorSearchText } from "@/lib/operator-identity";

import { Activity, ChevronDown, Compass, Info, Layers, LocateFixed, Navigation2, Map as MapIcon, Minus, Monitor, Moon, Plus, Scan, Search, Sun, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { ThemePreference } from "@/lib/theme";
import type { DatasetManifest, SignalRecord } from "@/lib/types";
import { IconButton, SegmentedControl, Tooltip } from "./ui";

/* ---------- ThemeControl ---------- */
export function ThemeControl({ preference, resolved, onChange }: { preference: ThemePreference; resolved: "light" | "dark"; onChange: (p: ThemePreference) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    wrap.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  return (
    <div className="popover-wrap" ref={wrap} onKeyDown={(e) => { if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); wrap.current?.querySelector<HTMLElement>("button")?.focus(); } }}>
      <IconButton icon={resolved === "dark" ? Moon : Sun} label="Appearance" expanded={open} controls={id} onClick={() => setOpen((o) => !o)} testId="theme-button" />
      <div id={id} className="popover" data-open={open} role="group" aria-label="Appearance" hidden={!open}>
        <div className="popover-title">Appearance</div>
        <SegmentedControl label="Theme" value={preference} onChange={onChange} testId="theme-control" size="sm"
          options={[{ value: "system", label: "Auto", icon: Monitor }, { value: "light", label: "Light", icon: Sun }, { value: "dark", label: "Dark", icon: Moon }]} />
      </div>
    </div>
  );
}

/* ---------- SearchControl: combobox over loaded records (no external geocoder) ---------- */
export interface SearchHit { id: string; title: string; meta: string; lat: number; lon: number }
export function SearchControl({ records, onChoose, compact }: { records: SignalRecord[]; onChoose: (hit: SearchHit) => void; compact?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const hits = useMemo<SearchHit[]>(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const out: SearchHit[] = [];
    for (const r of records) {
      const hay = [r.name, r.infrastructureOperator, r.networkOperator, r.recordType === "estimated_cell" ? operatorSearchText(r) : null, r.cellId?.toString(), r.mcc !== null ? `${r.mcc}-${r.mnc}` : null, r.radio, r.id]
        .filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(s)) continue;
      out.push(r.recordType === "estimated_cell"
        ? { id: r.id, title: `${r.radio} cell ${r.cellId}`, meta: `${brandKey(r)}, reported near ${r.lat.toFixed(2)}° N ${r.lon.toFixed(2)}° E`, lat: r.lat, lon: r.lon }
        : { id: r.id, title: r.name ?? kindLabel(r.infrastructureKind), meta: r.infrastructureOperator ? `${kindLabel(r.infrastructureKind)} tagged ${r.infrastructureOperator}` : `${kindLabel(r.infrastructureKind)}, OpenStreetMap`, lat: r.lat, lon: r.lon });
      if (out.length >= 8) break;
    }
    return out;
  }, [q, records]);
  const choose = (h: SearchHit) => { onChoose(h); setOpen(false); setQ(""); };
  return (
    <div className={`search ${compact ? "search--compact" : ""}`}>
      <Search size={16} strokeWidth={1.9} className="search-icon" aria-hidden />
      <input type="search" role="combobox" aria-expanded={open && hits.length > 0} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && hits[active] ? `${listId}-${active}` : undefined} aria-label="Search records by operator, cell ID, MCC-MNC or name"
        placeholder={compact ? "Search" : "Search operator, cell ID, name…"} value={q} data-testid="search"
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && hits[active]) { e.preventDefault(); choose(hits[active]); }
          else if (e.key === "Escape") { setOpen(false); }
        }} />
      <ul id={listId} role="listbox" className="search-results" hidden={!open || hits.length === 0} aria-label="Matching records">
        {hits.map((h, i) => (
          <li key={h.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); choose(h); }} onMouseEnter={() => setActive(i)}>
            <span className="search-hit-title">{h.title}</span><span className="search-hit-meta">{h.meta}</span>
          </li>
        ))}
      </ul>
      {open && q.trim().length >= 2 && hits.length === 0 && <div className="search-results search-empty" role="status">No loaded records match “{q.trim()}”.</div>}
    </div>
  );
}

export const KIND_LABELS: Record<string, string> = {
  communication_tower: "Communication tower", communication_mast: "Communication mast",
  telecom_facility: "Telecom facility", other_tagged: "Tagged telecom equipment", telecom_cable_or_line: "Telecom cable or line",
};
export const kindLabel = (k: string | null) => (k ? KIND_LABELS[k] ?? k : "Mapped structure");

/* ---------- Navigation ---------- */
export type Destination = "explore" | "compare" | "diagnose" | "insights";
const DESTS: { id: Destination; label: string; icon: LucideIcon; available: boolean }[] = [
  { id: "explore", label: "Explore", icon: MapIcon, available: true },
  { id: "compare", label: "Compare", icon: Layers, available: true },
  { id: "diagnose", label: "Diagnose", icon: Activity, available: true },
  { id: "insights", label: "Insights", icon: Compass, available: true },
];
export function Navigation({ variant, current, onNavigate, onUnavailable }: { variant: "top" | "bottom"; current: Destination; onNavigate: (d: Destination) => void; onUnavailable: (label: string) => void }) {
  return (
    <nav aria-label="Primary" className={`nav nav--${variant}`} data-testid={`nav-${variant}`}>
      <ul>
        {DESTS.map((d) => {
          const item = (
            <button type="button" className="nav-item" aria-current={d.id === current ? "page" : undefined} aria-disabled={!d.available || undefined}
              onClick={() => { if (!d.available) onUnavailable(d.label); else onNavigate(d.id); }} data-testid={`nav-${variant}-${d.id}`}>
              <d.icon size={variant === "bottom" ? 20 : 16} strokeWidth={1.8} aria-hidden /><span>{d.label}</span>
            </button>
          );
          return <li key={d.id}>{d.available ? item : <Tooltip label={`${d.label} is not available in this build yet`} side={variant === "bottom" ? "top" : "bottom"}>{item}</Tooltip>}</li>;
        })}
      </ul>
    </nav>
  );
}

/* ---------- MapControls ---------- */
export function MapControls({ onZoomIn, onZoomOut, onFit, onScanCentre, pickMode, onTogglePick, onLocate, locating, located = false, showScan = true }: {
  onZoomIn: () => void; onZoomOut: () => void; onFit: () => void; onScanCentre: () => void; pickMode: boolean; onTogglePick: () => void;
  onLocate: () => void; locating: boolean; located?: boolean; showScan?: boolean;
}) {
  return (
    <div className="map-controls" role="toolbar" aria-label="Map controls" aria-orientation="vertical">
      <div className="map-control-group">
        <IconButton icon={Plus} label="Zoom in" onClick={onZoomIn} variant="floating" tooltipSide="left" />
        <IconButton icon={Minus} label="Zoom out" onClick={onZoomOut} variant="floating" tooltipSide="left" />
      </div>
      <div className="map-control-group">
        <IconButton icon={MapIcon} label="Go to the cellular study area" onClick={onFit} variant="floating" tooltipSide="left" testId="fit-scope" />
        <IconButton icon={located ? LocateFixed : Navigation2} label={locating ? "Finding your location…" : located ? "Centre on my location" : "Show my location"} onClick={onLocate} variant="floating" tooltipSide="left" testId="locate" disabled={locating} pressed={located || undefined} />
      </div>
      {showScan && <div className="map-control-group">
        <IconButton icon={Scan} label={pickMode ? "Cancel point picking" : "Pick Area Scan centre on map"} pressed={pickMode} onClick={onTogglePick} variant="floating" tooltipSide="left" testId="pick-mode" />
        <IconButton icon={LocateFixed} label="Scan around map centre" onClick={onScanCentre} variant="floating" tooltipSide="left" testId="scan-centre-map" />
      </div>}
    </div>
  );
}

/* ---------- BottomSheet (mobile/tablet). On desktop the same element is the context sidebar. ---------- */
export type SheetState = "peek" | "half" | "full";
export function BottomSheet({ state, onState, title, children, enabled, resetKey }: { state: SheetState; onState: (s: SheetState) => void; title: string; children: ReactNode; enabled: boolean; resetKey: string }) {
  const ref = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; start: number; t: number; id: number } | null>(null);
  const id = useId();
  const next: Record<SheetState, SheetState> = { peek: "half", half: "full", full: "peek" };
  // A new view starts at its headline, not at the previous view's scroll offset.
  useEffect(() => { scroll.current?.scrollTo({ top: 0 }); }, [resetKey]);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!enabled || !ref.current || drag.current || !e.isPrimary) return; // ignore extra fingers mid-drag
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    drag.current = { y: e.clientY, start: new DOMMatrix(getComputedStyle(ref.current).transform).m42, t: performance.now(), id: e.pointerId };
    ref.current.style.transition = "none";
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current || e.pointerId !== drag.current.id) return;
    const pos = drag.current.start + (e.clientY - drag.current.y);
    // Friction past the top edge instead of a hard stop.
    ref.current.style.transform = `translateY(${pos < 0 ? pos * 0.2 : pos}px)`;
  };
  // A cancelled gesture (system swipe, alert) must release the drag, or the guard above would block every later drag.
  const onPointerCancel = () => {
    if (!drag.current || !ref.current) return;
    ref.current.style.transition = ""; ref.current.style.transform = "";
    drag.current = null;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current || e.pointerId !== drag.current.id) return;
    const dy = e.clientY - drag.current.y;
    const velocity = dy / Math.max(1, performance.now() - drag.current.t); // px/ms, signed
    ref.current.style.transition = ""; ref.current.style.transform = "";
    drag.current = null;
    if (Math.abs(dy) < 6) { onState(next[state]); return; } // a tap
    const order: SheetState[] = ["full", "half", "peek"];
    const i = order.indexOf(state);
    const down = dy > 40 || velocity > 0.3, up = dy < -40 || velocity < -0.3; // a quick flick counts even if short
    onState(down ? order[Math.min(i + 1, 2)] : up ? order[Math.max(i - 1, 0)] : state);
  };
  return (
    <aside ref={ref} className="context" data-sheet={enabled ? state : undefined} aria-label={title} data-testid="context-panel"
      onFocus={(e) => { if (enabled && state === "peek" && !(e.target as HTMLElement).classList.contains("sheet-handle")) onState("half"); }}>
      {enabled && (
        <button type="button" className="sheet-handle" aria-expanded={state !== "peek"} aria-controls={id} data-testid="sheet-handle"
          aria-label={state === "peek" ? `Expand ${title}` : state === "half" ? `Expand ${title} fully` : `Collapse ${title}`}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onLostPointerCapture={onPointerCancel}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onState(next[state]); } }}>
          <span className="sheet-grip" aria-hidden />
        </button>
      )}
      <div id={id} ref={scroll} className="context-scroll">{children}</div>
    </aside>
  );
}

/* ---------- Legend: marker meaning; floating on desktop, inline in the sheet on small screens ---------- */
export function MapLegend({ inline }: { inline?: boolean }) {
  return (
    <div className={`legend ${inline ? "legend--inline" : ""}`} role="group" aria-label="Map legend" data-testid={inline ? "legend-inline" : "legend"}>
      <span><span className="swatch swatch--cell" aria-hidden />Cell records at one reported point</span>
      <span><span className="swatch swatch--cluster" aria-hidden />Nearby points, grouped</span>
      <span><span className="swatch swatch--structure" aria-hidden />Tower or mast</span>
      <span><span className="swatch swatch--facility" aria-hidden />Telecom facility</span>
      <span><span className="legend-me" aria-hidden />You are here (after Locate me)</span>
      <span className="op-legend" data-testid="op-legend" aria-label="Operator label colours, shown when zoomed in">
        {[["jio", "Jio"], ["airtel", "Airtel"], ["vi", "Vi"], ["bsnl", "BSNL"], ["other", "Legacy and other"]].map(([k, l]) => <span key={k}><i className={`op-seg op--${k}`} />{l}</span>)}
      </span>
    </div>
  );
}

/* ---------- LayerSelector ---------- */
export function LayerSelector({ layers }: { layers: { id: string; label: string; detail: string; swatch: "cell" | "structure" | "scope"; checked: boolean; onChange: (v: boolean) => void; testId?: string }[] }) {
  return (
    <ul className="layer-list">
      {layers.map((l) => (
        <li key={l.id}>
          <label className="layer-row">
            <span className={`swatch swatch--${l.swatch}`} aria-hidden />
            <span className="layer-text"><span className="layer-label">{l.label}</span><span className="layer-detail">{l.detail}</span></span>
            <input type="checkbox" className="switch" checked={l.checked} onChange={(e) => l.onChange(e.target.checked)} data-testid={l.testId} />
          </label>
        </li>
      ))}
    </ul>
  );
}

/* ---------- FilterControl (labelled native select: robust on touch and with assistive tech) ---------- */
export function FilterControl({ label, value, options, onChange, testId, hint }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; testId?: string; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">{label}</label>
      <div className="select-wrap">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} aria-describedby={hint ? `${id}-h` : undefined}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden className="select-chevron" />
      </div>
      {hint && <div id={`${id}-h`} className="field-hint">{hint}</div>}
    </div>
  );
}

/* ---------- SourceAttribution ---------- */
export function SourceAttribution({ manifest }: { manifest: DatasetManifest | null }) {
  return (
    <footer className="attribution" data-testid="attribution">
      <span className="attribution-title">Sources</span>
      <ul>
        {manifest?.layers.map((l) => (
          <li key={l.id}>
            <a href={l.attribution.url} target="_blank" rel="noreferrer">{l.source === "opencellid" ? "OpenCelliD" : "© OpenStreetMap contributors"}</a>
            {" "}<a href={l.attribution.licenceUrl} target="_blank" rel="noreferrer" className="licence">{l.licence}</a>
          </li>
        ))}
        <li><a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> <span className="licence">© OpenMapTiles</span></li>
      </ul>
    </footer>
  );
}

/* ---------- About dialog: limitations and full attribution, one click away ---------- */
export function AboutDataButton({ onOpen }: { onOpen: () => void }) {
  return <IconButton icon={Info} label="About this data" onClick={onOpen} testId="about-button" />;
}
export function AboutDialog({ open, onClose, children, title = "About this data", testId = "about-dialog" }: { open: boolean; onClose: () => void; children: ReactNode; title?: string; testId?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="dialog" aria-labelledby={`${testId}-title`} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} data-testid={testId}>
      <div className="dialog-head">
        <h2 id={`${testId}-title`}>{title}</h2>
        <IconButton icon={X} label="Close" onClick={onClose} tooltip={false} />
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
