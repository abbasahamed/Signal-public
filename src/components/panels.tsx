"use client";

import { brandKey, EVIDENCE_LABEL, identify, MAJOR_GROUPS, majorOf, OPERATOR_DISCLOSURE, UNKNOWN_BRAND } from "@/lib/operator-identity";
import { fmtAccuracy, type DevicePosition } from "@/lib/device-location";
import { distanceMeters } from "@/lib/geo";

import { ArrowLeft, ChevronRight, Crosshair, MapPinOff, RadioTower, SearchX, Building2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { countBy, type RadiusHit } from "@/lib/geo";
import type { LocationGroup } from "@/lib/aggregate";
import type { ScopeStatus } from "@/lib/scope";
import type { SignalRecord } from "@/lib/types";
import { kindLabel } from "./controls";
import { DataBreakdown, EmptyState, Metric } from "./ui";

export const operatorLabel = (r: SignalRecord) => brandKey(r);
const fmtKm = (m: number) => (m >= 1000 ? `${(m / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km` : `${Math.round(m)} m`);
const fmtCoord = (lat: number, lon: number, dp = 2) => `${lat.toFixed(dp)}° N, ${lon.toFixed(dp)}° E`;

function rows(counts: Record<string, number>, mutedPrefix?: string) {
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count, muted: mutedPrefix ? label.startsWith(mutedPrefix) : false }));
}

/** Detail views move focus to their heading so keyboard and screen-reader users land on the new content. */
function ViewHeader({ title, subline, onBack, backLabel, testId }: { title: string; subline?: ReactNode; onBack: () => void; backLabel: string; testId?: string }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus({ preventScroll: true }); }, [title]);
  return (
    <header className="view-header">
      <button type="button" className="back-btn" onClick={onBack}><ArrowLeft size={16} strokeWidth={1.9} aria-hidden />{backLabel}</button>
      <h2 ref={h} tabIndex={-1} className="view-title" data-testid={testId}>{title}</h2>
      {subline && <p className="subline">{subline}</p>}
    </header>
  );
}

function Fields({ items, testId }: { items: [string, ReactNode][]; testId?: string }) {
  return (
    <dl className="fields" data-testid={testId}>
      {items.map(([k, v]) => (<div key={k} className="field-row"><dt>{k}</dt><dd>{v}</dd></div>))}
    </dl>
  );
}

const Unavailable = ({ children }: { children: ReactNode }) => <span className="unavailable">{children}</span>;

/** Brand first; the historical assignee, MCC/MNC and documented lineage as secondary detail. */
function OperatorDetail({ r }: { r: SignalRecord }) {
  const i = identify(r);
  return (
    <span data-testid="operator-detail">
      <span className="operator-brand">{i.brand}<span className={`ev-tag ev-tag--${i.evidence}`}>{EVIDENCE_LABEL[i.evidence]}</span></span>
      {i.assignee
        ? <span className="field-note">Historical assignee: {i.assignee} (ITU, 2018){i.serviceArea ? `, ${i.serviceArea}` : ""}</span>
        : i.evidence === "directory"
          ? <span className="field-note">Not in the 2018 ITU list. Named by three MCC/MNC directories{i.serviceArea ? ` for ${i.serviceArea}` : ""}.</span>
          : <span className="field-note">No assignment found for this code</span>}
      <span className="field-note num">MCC/MNC {i.code ?? "—"}</span>
      {i.identity?.successor && <span className="field-note">Later: {i.identity.successor.name}. {i.identity.successor.note}</span>}
      <span className="field-note">{i.identity?.limitation ?? "Shown as unknown rather than guessed."}</span>
    </span>
  );
}

/* ---------- Same-coordinate group ---------- */
export function GroupView({ group, onBack, onRecord }: { group: LocationGroup; onBack: () => void; onRecord: (id: string) => void }) {
  const recs = group.records;
  return (
    <div className="view" data-testid="group-view">
      <ViewHeader title={`${recs.length.toLocaleString("en-IN")} cell record${recs.length === 1 ? "" : "s"}`} onBack={onBack} backLabel="Explore" testId="group-title"
        subline={<>Reported at <span className="num">{fmtCoord(group.lat, group.lon)}</span>, rounded to 0.01°. One shared point, not one tower.</>} />
      <DataBreakdown title="Radio" rows={rows(countBy(recs, (r) => r.radio))} />
      <DataBreakdown title="Network operators" rows={rows(countBy(recs, operatorLabel), UNKNOWN_BRAND)} />
      <p className="field-hint" data-testid="operator-disclosure">{OPERATOR_DISCLOSURE}</p>
      <div className="list-head">Records</div>
      <ul className="record-list" data-testid="group-records">
        {recs.map((r) => (
          <li key={r.id}>
            <button type="button" className="record-row" onClick={() => onRecord(r.id)}>
              <span className="record-radio">{r.radio}</span>
              <span className="record-main"><span className="record-title num">Cell {r.cellId}</span><span className="record-meta">{operatorLabel(r)}</span></span>
              <ChevronRight size={16} aria-hidden className="record-chevron" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Single record ---------- */
export function RecordView({ record: r, onBack, backLabel }: { record: SignalRecord; onBack: () => void; backLabel: string }) {
  if (r.recordType === "estimated_cell") {
    return (
      <div className="view" data-testid="record-view">
        <ViewHeader title={`${r.radio} cell ${r.cellId}`} onBack={onBack} backLabel={backLabel} testId="record-title" subline={`OpenCelliD record, ${operatorLabel(r)}`} />
        <Fields testId="selected" items={[
          ["Network operator", <OperatorDetail key="o" r={r} />],
          ["MCC-MNC", <span key="m" className="num">{r.mcc}-{r.mnc}</span>],
          ["Radio", r.radio],
          [r.radio === "LTE" ? "TAC" : "LAC", <span key="a" className="num">{r.areaCode}</span>],
          ["Cell ID", <span key="c" className="num">{r.cellId}</span>],
          ["Reported position", <><span className="num">{fmtCoord(r.lat, r.lon)}</span><span className="field-note">Rounded to 0.01° by the source (approximate)</span></>],
          ["Source range", r.sourceRangeMeters !== null ? <><span className="num">{fmtKm(r.sourceRangeMeters)}</span><span className="field-note">Position uncertainty, not coverage</span></> : <Unavailable>Not provided</Unavailable>],
          ["Observations", r.observationCount !== null ? <span className="num">{r.observationCount}</span> : <Unavailable>Not reported</Unavailable>],
          ["First / last seen", r.lastUpdatedAt ?? <Unavailable>Not provided by source</Unavailable>],
          ["Record type", "estimated_cell"],
          ["Licence", <a key="l" href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">{r.provenance.licence}</a>],
        ]} />
        <p className="footnote">One logical radio cell at an estimated, crowdsourced position. Not coverage, signal or the cell a device would use.</p>
      </div>
    );
  }
  return (
    <div className="view" data-testid="record-view">
      <ViewHeader title={r.name ?? kindLabel(r.infrastructureKind)} onBack={onBack} backLabel={backLabel} testId="record-title" subline={`OpenStreetMap ${kindLabel(r.infrastructureKind).toLowerCase()}`} />
      <Fields testId="selected" items={[
        ["Type", <>{kindLabel(r.infrastructureKind)}{r.infrastructureKind === "telecom_facility" && <span className="field-note">Building or exchange, not a radio site</span>}</>],
        ["Operator tag", r.infrastructureOperator ?? <Unavailable>Not tagged</Unavailable>],
        ["Mobile equipment tag", r.mobilePhoneTagged === null ? <Unavailable>Not tagged</Unavailable> : r.mobilePhoneTagged ? "Yes" : "No"],
        ["Position", <span key="p" className="num">{fmtCoord(r.lat, r.lon, 5)}</span>],
        ["Last edited", r.lastUpdatedAt ? <span className="num">{r.lastUpdatedAt.slice(0, 10)}</span> : <Unavailable>Unknown</Unavailable>],
        ["Record", <a key="o" href={r.provenance.sourceRef} target="_blank" rel="noreferrer" className="num">{r.id}</a>],
        ["Licence", <a key="l" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">{r.provenance.licence}</a>],
      ]} />
      <p className="footnote">Volunteer-mapped structure. OSM has no radio, network or coverage information for it.</p>
    </div>
  );
}

/* ---------- Area Scan results ---------- */
export interface ScanResult {
  centre: { lat: number; lon: number };
  requestedM: number; effectiveM: number; minM: number;
  cells: RadiusHit[]; structures: RadiusHit[]; cellLocations: number;
  scope: ScopeStatus | null; structureScope?: ScopeStatus | null; cellsVisible: boolean; structuresVisible: boolean; filtersActive: boolean;
  nearestGroups: { group: LocationGroup; distanceM: number }[];
  /** Centred on the device position: distances are from the user's reported position. */
  fromLocation?: boolean;
  /** The device position, if acquired (shown on every scan, never assumed from the scan centre). */
  me?: DevicePosition | null;
}
/** "You are here" context for any scan: the acquired position, or a clear way to acquire it. */
function ScanLocation({ scan, onLocate, locating }: { scan: ScanResult; onLocate?: () => void; locating?: boolean }) {
  if (scan.me) {
    const d = distanceMeters(scan.me, scan.centre);
    return (
      <p className="scan-you" data-testid="scan-you"><span className="loc-key" aria-hidden><i /></span>
        {scan.fromLocation ? "Centred on you" : `You are ${fmtKm(d)} from this scan centre`}{scan.me.accuracyM ? ` (accuracy ${fmtAccuracy(scan.me.accuracyM)})` : ""}.
      </p>
    );
  }
  return onLocate ? (
    <p className="scan-you scan-you--none" data-testid="scan-you">
      Your location isn’t shown.{" "}
      <button type="button" className="btn btn--secondary btn--sm" onClick={onLocate} disabled={locating} data-testid="scan-locate">{locating ? "Locating…" : "Locate me"}</button>
    </p>
  ) : null;
}

export function ScanView({ scan, onBack, onGroup, actions, onLocate, locating }: { scan: ScanResult; onBack: () => void; onGroup: (key: string) => void; actions?: ReactNode; onLocate?: () => void; locating?: boolean }) {
  const cellRecs = scan.cells.map((h) => h.record);
  return (
    <div className="view" data-testid="scan-result">
      <ViewHeader title={scan.fromLocation ? `Area Scan around you, ${fmtKm(scan.effectiveM)}` : `Area Scan, ${fmtKm(scan.effectiveM)} radius`} onBack={onBack} backLabel="Explore" testId="scan-title"
        subline={<span className="num" data-testid="scan-centre">Centre {scan.centre.lat.toFixed(5)}, {scan.centre.lon.toFixed(5)}, radius {scan.effectiveM} m</span>} />
      <ScanLocation scan={scan} onLocate={onLocate} locating={locating} />
      {scan.effectiveM > scan.requestedM && (
        <EmptyState icon={Crosshair} title={`Radius raised to ${fmtKm(scan.minM)}`} testId="radius-clamped" tone="caution">
          Cell positions are rounded to 0.01° (up to ~0.8 km off), so smaller scans would suggest precision the data does not have.
        </EmptyState>
      )}

      <section className="scan-block" aria-labelledby="scan-cells">
        <h3 id="scan-cells" className="block-title"><span className="swatch swatch--cell" aria-hidden />Cell records</h3>
        {!scan.cellsVisible ? (
          <EmptyState icon={MapPinOff} title="Layer hidden">Turn on the cell records layer to include them.</EmptyState>
        ) : scan.scope === "outside" ? (
          <EmptyState icon={MapPinOff} title="Outside available cellular dataset" testId="scan-outside">
            Cell records were only collected for the study area around Kattankulathur. This is missing data, not a lack of coverage.
          </EmptyState>
        ) : (
          <>
            {scan.scope === "partial" && <p className="inline-note" data-testid="scan-partial">Part of this circle lies outside the cellular study area; counts cover only the overlap.</p>}
            {scan.cells.length === 0 ? (
              <EmptyState icon={SearchX} title="No cell records match within this radius" testId="scan-zero">
                {scan.filtersActive ? "Inside the study area, but none match the current filters." : "Inside the study area, but none were reported here."}
              </EmptyState>
            ) : (
              <>
                <div className="figures-secondary">
                  <Metric hero label="cell records" value={scan.cells.length} testId="scan-cell-count" />
                  <Metric label="reported coordinates" value={scan.cellLocations} />
                </div>
                <DataBreakdown title="Major operators" testId="scan-major"
                  rows={MAJOR_GROUPS.map((g) => ({ label: g.label, count: cellRecs.filter((r) => majorOf(r) === g.id).length, tone: g.id })).filter((x) => x.count > 0)} />
                <p className="field-hint">Jio and Vi (legacy Idea) are directory matches; Vi also includes historical Hutch/Vodafone records by corporate lineage. Counts are recorded cells, not towers or measured signal.</p>
                <details className="more" data-testid="scan-all-operators">
                  <summary>All operators and historical names<ChevronRight size={16} className="more-chevron" aria-hidden /></summary>
                  <div className="more-body">
                    <DataBreakdown title="Network operators" rows={rows(countBy(cellRecs, operatorLabel), UNKNOWN_BRAND)} testId="scan-operators" />
                    <p className="field-hint" data-testid="operator-disclosure">{OPERATOR_DISCLOSURE}</p>
                    <DataBreakdown title="Radio" rows={rows(countBy(cellRecs, (r) => r.radio))} />
                  </div>
                </details>
              </>
            )}
          </>
        )}
      </section>

      <section className="scan-block" aria-labelledby="scan-structures">
        {scan.structureScope === "partial" && <p className="field-hint">Only the portion inside the OSM extract is counted.</p>}
        <h3 id="scan-structures" className="block-title"><span className="swatch swatch--structure" aria-hidden />Mapped structures</h3>
        {!scan.structuresVisible ? (
          <EmptyState icon={MapPinOff} title="Layer hidden">Turn on the structures layer to include them.</EmptyState>
        ) : scan.structureScope === "outside" ? (
          <EmptyState icon={MapPinOff} title="Outside the supported OSM extract" testId="scan-osm-outside">Mapped telecom data is unavailable for this area.</EmptyState>
        ) : scan.structures.length === 0 ? (
          <EmptyState icon={Building2} title="No mapped structures within this radius">OpenStreetMap telecom mapping in this region is sparse.</EmptyState>
        ) : (
          <>
            <div className="metric-row"><Metric label="mapped structures" value={scan.structures.length} testId="scan-structure-count" /></div>
            <DataBreakdown title="Type" rows={rows(countBy(scan.structures.map((h) => h.record), (r) => kindLabel(r.infrastructureKind)))} />
          </>
        )}
      </section>

      {scan.nearestGroups.length > 0 && (
        <>
          <div className="list-head">{scan.fromLocation ? "Nearest reported cell coordinates to you" : "Nearest reported cell locations"}</div>
          {scan.fromLocation && <p className="field-hint" data-testid="scan-nearest-note">Straight-line estimates from your reported position to rounded (0.01°) record coordinates. Not distances to towers, and not the cell serving your device.</p>}
          <ul className="record-list">
            {scan.nearestGroups.map(({ group, distanceM }) => (
              <li key={group.key}>
                <button type="button" className="record-row" onClick={() => onGroup(group.key)}>
                  <RadioTower size={16} aria-hidden className="record-icon" />
                  <span className="record-main"><span className="record-title num">{group.records.length} records</span><span className="record-meta num">{fmtCoord(group.lat, group.lon)}</span></span>
                  <span className="record-trailing num">{fmtKm(distanceM)}</span>
                  <ChevronRight size={16} aria-hidden className="record-chevron" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {actions}
      <p className="footnote">Records, not towers. Not a measure of coverage or signal.</p>
    </div>
  );
}
