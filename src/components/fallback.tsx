"use client";

import { LocateFixed, MapPinOff, Navigation2, ScanSearch, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { LocationGroup } from "@/lib/aggregate";
import type { CompareLocation } from "@/lib/compare";
import type { DatasetManifest } from "@/lib/types";
import { fmtAccuracy, type DevicePosition } from "@/lib/device-location";
import { SideBadge } from "./compare";
import { operatorLabel } from "./panels";
import { EmptyState, SegmentedControl } from "./ui";

const coord = (lat: number, lon: number) => `${lat.toFixed(2)}° N, ${lon.toFixed(2)}° E`;

/** Shown in place of the map when WebGL can't start. Everything except the map keeps working. */
export function MapFallback({ reason, mode, groups, compareLocations, onGroup, onCompare, onScanAt, manifest }: {
  reason: string; mode: "explore" | "compare"; groups: LocationGroup[]; compareLocations: CompareLocation[];
  onGroup: (key: string) => void; onCompare: (key: string) => void; onScanAt: (p: { lat: number; lon: number }) => void; manifest: DatasetManifest | null;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shownGroups = useMemo(() => groups.filter((g) => !needle || `${coord(g.lat, g.lon)} ${g.records.map(operatorLabel).join(" ")} ${g.records.map((r) => r.radio).join(" ")}`.toLowerCase().includes(needle)), [groups, needle]);
  const shownCompare = useMemo(() => compareLocations.filter((l) => !needle || coord(l.lat, l.lon).toLowerCase().includes(needle)), [compareLocations, needle]);
  const count = mode === "compare" ? shownCompare.length : shownGroups.length;
  return (
    <div className="map-fallback" data-testid="map-fallback">
      <div className="map-fallback-inner">
        <EmptyState icon={MapPinOff} title="Map unavailable" tone="caution">
          {reason} Everything else still works: browse reported locations here, open records, run Area Scans and compare assignments.
        </EmptyState>
        <h2>Reported locations</h2>
        <div className="search">
          <Search size={16} strokeWidth={1.9} className="search-icon" aria-hidden />
          <input type="search" aria-label="Filter reported locations by coordinate, operator or radio" placeholder="Filter by coordinate, operator or radio"
            value={q} onChange={(e) => setQ(e.target.value)} data-testid="fallback-search" />
        </div>
        <p className="field-hint" role="status">{count} {count === 1 ? "location" : "locations"} shown. Panel filters apply.</p>
        {count === 0 ? <EmptyState icon={Search} title="No reported locations match">Clear the filter or the panel filters.</EmptyState> : (
          <ul className="fallback-list" data-testid="fallback-list">
            {mode === "compare" ? shownCompare.map((l) => (
              <li key={l.key} className="fallback-row">
                <button type="button" className="record-row" onClick={() => onCompare(l.key)}>
                  <SideBadge side={l.kind} />
                  <span className="record-main"><span className="record-title num">{coord(l.lat, l.lon)}</span></span>
                  <span className="cmp-counts num"><span>A {l.a}</span><span>B {l.b}</span></span>
                </button>
              </li>
            )) : shownGroups.map((g) => (
              <li key={g.key} className="fallback-row">
                <button type="button" className="record-row" onClick={() => onGroup(g.key)}>
                  <span className="record-main"><span className="record-title num">{g.records.length} cell records</span><span className="record-meta num">{coord(g.lat, g.lon)}</span></span>
                </button>
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => onScanAt({ lat: g.lat, lon: g.lon })} aria-label={`Area Scan around ${coord(g.lat, g.lon)}`}>
                  <ScanSearch size={14} aria-hidden />Scan here
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="footnote" data-testid="fallback-attribution">
          Sources: {manifest?.layers.map((l) => `${l.attribution.text.split(",")[0]} (${l.licence})`).join("; ")}. Positions are reported coordinates rounded to 0.01°, not towers.
        </p>
      </div>
    </div>
  );
}

export type LocStatus = "idle" | "pending" | "locating" | "ok" | "denied" | "unavailable" | "timeout" | "unsupported";

/** Explains the result of an explicit location request. The position never leaves this component tree. */
export function LocationNotice({ status, inside, distanceKm, canScanOutside = false, position, stale = false, watching = false, mapAvailable = true, onlineMap = false, localMap = "idle", streetDetail = null, onOnlineMap, onWatch, onRecentre, onScan, onStudyArea, onRetry, onClear }: {
  status: LocStatus; inside: boolean | null; distanceKm: number | null; canScanOutside?: boolean;
  onlineMap?: boolean; localMap?: "idle" | "loading" | "ready" | "failed"; streetDetail?: boolean | null; onOnlineMap?: (on: boolean) => void;
  position?: DevicePosition | null; stale?: boolean; watching?: boolean; mapAvailable?: boolean;
  onWatch?: (on: boolean) => void; onRecentre?: () => void;
  onScan: () => void; onStudyArea: () => void; onRetry: () => void; onClear: () => void;
}) {
  if (status === "idle") return null;
  if (status === "pending") {
    return (
      <EmptyState icon={Navigation2} title="Waiting for location permission" testId="loc-pending">
        Respond to your browser’s location prompt to continue. Signal uses the position only on this device.
        <span className="locate-actions">
          <button type="button" className="btn btn--secondary btn--sm" onClick={onClear}>Cancel</button>
        </span>
      </EmptyState>
    );
  }
  if (status === "locating") {
    return (
      <EmptyState icon={Navigation2} title="Acquiring your position…" testId="loc-locating">
        Waiting for a device fix. Signal uses the position only on this device.
        <span className="locate-actions">
          <button type="button" className="btn btn--secondary btn--sm" onClick={onClear}>Cancel</button>
        </span>
      </EmptyState>
    );
  }
  if (status !== "ok") {
    const text: Record<string, [string, string]> = {
      denied: ["Location access was denied", "Signal works without it. You can allow location for this site in your browser settings."],
      timeout: ["Finding your location took too long", "Try again, or explore the study area directly."],
      unavailable: ["Your device couldn’t determine a location", "Try again, or explore the study area directly."],
      unsupported: ["This browser doesn’t support location", "Explore the study area directly."],
    };
    const [title, body] = text[status];
    return (
      <EmptyState icon={MapPinOff} title={title} tone="caution" testId={`loc-${status}`}>
        {body}
        <span className="locate-actions">
          {status !== "denied" && status !== "unsupported" && <button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>Try again</button>}
          <button type="button" className="btn btn--secondary btn--sm" onClick={onStudyArea}>Go to study area</button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={onClear}>Dismiss</button>
        </span>
      </EmptyState>
    );
  }
  const approximate = !!position && position.accuracyM !== null && position.accuracyM > 150;
  return (
    <section className={`loc-panel ${inside ? "" : "loc-panel--caution"}`} role="status" aria-live="polite" data-testid={inside ? "loc-inside" : "loc-outside"}>
      <div className="loc-head">
        <span className="loc-title">
          <LocateFixed size={15} strokeWidth={2} aria-hidden className="loc-title-icon" />
          <span>{inside ? "In cellular study area" : "Outside available cellular dataset"}</span>
        </span>
        <span className={`loc-privacy-pill ${onlineMap ? "loc-privacy-pill--online" : ""}`} data-testid="loc-privacy-mode">
          {onlineMap ? "Online · OpenFreeMap" : "Offline · private"}
        </span>
      </div>
      {position && (
        <p className="loc-fix num" data-testid="loc-fix">
          <span className="loc-key" aria-hidden><i /></span>
          <b>You are here</b> · accuracy {fmtAccuracy(position.accuracyM)}{approximate && " (approximate)"} · cells, not towers
          {stale && <b className="loc-stale" data-testid="loc-stale"> · Over 2 min old</b>}
        </p>
      )}
      {!inside && <p className="loc-outside-note" data-testid="loc-outside-note">~{distanceKm?.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km from the study area. No cell records collected here (not the same as no coverage).</p>}
      <div className="locate-actions">
        {(inside || canScanOutside) && <button type="button" className="btn btn--primary btn--sm" onClick={onScan} data-testid="loc-scan">Scan around me</button>}
        {onRecentre && mapAvailable && <button type="button" className="btn btn--secondary btn--sm" onClick={onRecentre} data-testid="loc-recentre">Recentre</button>}
        <button type="button" className="btn btn--secondary btn--sm" onClick={onStudyArea} data-testid="loc-study-area">{canScanOutside ? "India overview" : inside ? "Study area" : "Return to study area"}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={onClear} data-testid="loc-clear">Clear</button>
      </div>
      {mapAvailable && onOnlineMap && (
        <div className="loc-map" data-testid="loc-map">
          <SegmentedControl label="Map near you" value={onlineMap ? "online" : "offline"} size="sm" testId="loc-map-mode"
            onChange={(v) => onOnlineMap(v === "online")} options={[{ value: "offline", label: "Offline map" }, { value: "online", label: "Online map" }]} />
          <p className="field-hint" data-testid="loc-map-note">
            {onlineMap
              ? "Online map on: OpenFreeMap receives tile requests for the area you view, which can reveal where you are. Switch back to stop them."
              : localMap === "loading" ? "Loading the offline map…"
              : localMap === "failed" ? "The offline map couldn’t load, so records are on a plain background. The online map would send the area you view to OpenFreeMap."
              : streetDetail === false ? "The offline map has street detail only around the cellular study area. The online map would show streets here, but sends the area you view to OpenFreeMap."
              : "No map requests leave this device. Online map sends the area you view to OpenFreeMap."}
          </p>
        </div>
      )}
      <details className="loc-more" data-testid="loc-more">
        <summary>Accuracy, privacy and updates</summary>
        {approximate && <span className="loc-desktop" data-testid="loc-accuracy-note">Computers estimate location from Wi-Fi or network data and can be hundreds of metres off; a phone with GPS is usually more precise. </span>}
        Your position stays in this tab. It is left out of links, saved reports and exports unless you choose to share it.
        {onWatch && <span className="locate-actions"><button type="button" className="btn btn--secondary btn--sm" aria-pressed={watching} onClick={() => onWatch(!watching)} data-testid="loc-watch">{watching ? "Stop updating" : "Keep updating"}</button></span>}
      </details>
    </section>
  );
}
