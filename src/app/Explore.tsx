"use client";

import { loadIndiaOverview } from "@/lib/india-overview";
import { INDIA } from "@/lib/regions";
import { NationalData } from "@/components/national-data";
import type { Map as MapLibreMap } from "maplibre-gl";
import { ChevronDown, Crosshair, FileText, Link2, Radio } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { coordKey, groupByCoordinate } from "@/lib/aggregate";
import { countBy, distanceMeters, inBBox, isValidLatLon, recordsWithinRadius } from "@/lib/geo";
import { fromFeature, type SignalFeatureCollection } from "@/lib/geojson";
import { bboxAreaKm2, CELLULAR_MIN_ZOOM, distanceToBBox, isCellularStudyInView, scanScopeStatus } from "@/lib/scope";
import { compareOperators, operatorsByCount, type CompareLocation } from "@/lib/compare";
import { parseUrlState, serializeUrlState, type UrlState, type Workspace } from "@/lib/url-state";
import { CompareView } from "@/components/compare";
import { emptyDraft, EvidenceActions, PassportWorkspace, type PassportDraft } from "@/components/passport";
import { browserStorage, clearHistory, deleteEntry, loadHistory, saveEntry, toEntry, type LoadResult } from "@/lib/report/history";
import { LIMITS as REPORT_LIMITS, newId, snapDensity, snapDossier, snapLocationCompare, snapNetworkCompare, snapRoute, snapScan, type EvidenceSnapshot, type Passport } from "@/lib/report/passport";
import { LocationNotice, MapFallback, type LocStatus } from "@/components/fallback";
import { DiagnoseWorkspace } from "@/components/diagnose";
import { DensityPanel, InsightsFallback, RoutePanel, type InsightsMode } from "@/components/insights";
import { EvidenceInspector } from "@/components/evidence";
import { LocationCompareView, LocationTable } from "@/components/location-compare";
import { inspectEvidence, type Selection } from "@/lib/evidence";
import { clampRadius, compareLocations, DEFAULT_RADIUS_M, shareInsideBBox, type AreaSpec } from "@/lib/location-compare";
import { densityGrid, densityToGeoJSON, type GridSize } from "@/lib/density";
import { outsideMask, routeGeo } from "@/lib/insights-geo";
import { legacyOperatorParam, MAJOR_GROUPS, majorOf, OPERATOR_DISCLOSURE, type MajorGroup } from "@/lib/operator-identity";
import { classifyGeolocationError, fromGeolocation, isStale, type DevicePosition } from "@/lib/device-location";
import { hasStreetDetail, loadedPack, loadPack, packZoomAt } from "@/lib/local-basemap";
import { BUILD } from "@/lib/build-info";
import { analyseRoute, clampHalfWidth, DEFAULT_HALF_WIDTH_M, pathLengthM, ROUTE_LIMITS, validateRoute, type LatLon } from "@/lib/route";
import type { BBox, DatasetManifest, SignalRecord } from "@/lib/types";
import { SignalMark, Wordmark } from "@/components/Brand";
import {
  AboutDataButton, AboutDialog, BottomSheet, type Destination, FilterControl, KIND_LABELS, LayerSelector, MapControls, MapLegend, Navigation,
  SearchControl, SourceAttribution, ThemeControl, type SearchHit, type SheetState,
} from "@/components/controls";
import { useMediaQuery, useTheme } from "@/components/hooks";
import type { MapSelection } from "@/components/MapViewport";
import { GroupView, RecordView, ScanView, operatorLabel, type ScanResult } from "@/components/panels";
import { EmptyState, ErrorState, IconButton, LoadingState, Metric, Section, SegmentedControl } from "@/components/ui";

const MapViewport = dynamic(() => import("@/components/MapViewport"), { ssr: false });

/** Positions rounded to 0.01° can be ~0.8 km from the reported point: smaller scans would overstate precision. */
const MIN_RADIUS_ROUNDED_M = 1000;
const RADIUS_PRESETS = [1000, 2000, 5000, 10000];

type View = { kind: "overview" } | { kind: "group"; key: string } | { kind: "record"; id: string; from?: string } | { kind: "scan" };

export default function Explore({ regionId }: { regionId: string }) {
  const national = regionId === INDIA.id;
  const { preference, resolved, setPreference } = useTheme();
  const isSheet = useMediaQuery("(max-width: 899px)");
  const mapRef = useRef<MapLibreMap | null>(null);

  // ---- data
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [manifest, setManifest] = useState<DatasetManifest | null>(null);
  const [records, setRecords] = useState<SignalRecord[]>([]);
  const [basemapFailed, setBasemapFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    (async () => {
      if (national) {
        const result = await loadIndiaOverview(AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]), attempt > 0);
        if (!request.signal.aborted) { setManifest(result.manifest); setRecords(result.records); setStatus("ready"); }
        return;
      }
      const base = `/data/${regionId}`;
      const mRes = await fetch(`${base}/manifest.json`, { signal: request.signal });
      if (!mRes.ok) throw new Error(`Manifest request failed (HTTP ${mRes.status})`);
      const m = (await mRes.json()) as DatasetManifest;
      if (m.schemaVersion !== 1 || !Array.isArray(m.layers)) throw new Error("Unsupported dataset manifest");
      const all: SignalRecord[] = [];
      for (const layer of m.layers) {
        const r = await fetch(`${base}/${layer.file}`, { signal: request.signal });
        if (!r.ok) throw new Error(`Layer “${layer.id}” request failed (HTTP ${r.status})`);
        const fc = (await r.json()) as SignalFeatureCollection;
        if (fc.type !== "FeatureCollection" || !Array.isArray(fc.features)) throw new Error(`Layer “${layer.id}” is not GeoJSON`);
        all.push(...fc.features.map(fromFeature));
      }
      if (!request.signal.aborted) { setManifest(m); setRecords(all); setStatus("ready"); }
    })().catch((e: Error) => { if (!request.signal.aborted) { setError(e.message); setStatus("error"); } });
    return () => request.abort();
  }, [regionId, attempt, national]);

  const cellLayer = manifest?.layers.find((l) => l.source === "opencellid") ?? null;
  const osmLayer = manifest?.layers.find((l) => l.source === "openstreetmap") ?? null;
  const scopeBbox: BBox | null = cellLayer?.scope?.bbox ?? null;
  const structureScope = national ? osmLayer?.scope?.bbox ?? INDIA.bbox : null;
  const cellsAll = useMemo(() => records.filter((r) => r.recordType === "estimated_cell"), [records]);
  const structuresAll = useMemo(() => records.filter((r) => r.recordType === "mapped_infrastructure"), [records]);
  const roundedCells = useMemo(() => cellsAll.some((r) => r.uncertainty.coordinatePrecisionDecimals !== null && r.uncertainty.coordinatePrecisionDecimals <= 2), [cellsAll]);

  // ---- filters & layers
  const [radio, setRadio] = useState("all");
  /** Consumer-level operator filter (Jio / Airtel / Vi / BSNL / legacy and other). */
  const [major, setMajor] = useState<"all" | MajorGroup>("all");
  const [operator, setOperator] = useState("all");
  const [kind, setKind] = useState("all");
  const [visible, setVisible] = useState({ cells: true, structures: true, scope: false });
  const radios = useMemo(() => Object.keys(countBy(cellsAll, (r) => r.radio)).sort(), [cellsAll]);
  const operators = useMemo(() => Object.entries(countBy(cellsAll, operatorLabel)).sort((a, b) => b[1] - a[1]), [cellsAll]);
  const kinds = useMemo(() => Object.entries(countBy(structuresAll, (r) => r.infrastructureKind)).sort((a, b) => b[1] - a[1]), [structuresAll]);
  const cells = useMemo(() => cellsAll.filter((r) => (radio === "all" || r.radio === radio) && (operator === "all" || operatorLabel(r) === operator) && (major === "all" || majorOf(r) === major)), [cellsAll, radio, operator, major]);
  const majorCounts = useMemo(() => Object.fromEntries(MAJOR_GROUPS.map((g) => [g.id, cellsAll.filter((r) => majorOf(r) === g.id).length])) as Record<MajorGroup, number>, [cellsAll]);
  const structures = useMemo(() => structuresAll.filter((r) => kind === "all" || r.infrastructureKind === kind), [structuresAll, kind]);
  const groups = useMemo(() => groupByCoordinate(cells), [cells]);
  const groupsAll = useMemo(() => groupByCoordinate(cellsAll), [cellsAll]);
  const filtersActive = radio !== "all" || operator !== "all" || kind !== "all" || major !== "all";
  const visibleRecords = useMemo(() => [...(visible.cells ? cells : []), ...(visible.structures ? structures : [])], [cells, structures, visible]);

  // ---- selection, scan, view
  const [view, setView] = useState<View>({ kind: "overview" });
  const [scan, setScan] = useState<{ centre: { lat: number; lon: number }; radiusM: number; origin?: "location" } | null>(null);
  const [radiusM, setRadiusM] = useState(2000);
  const [pickMode, setPickMode] = useState(false);
  const [sheet, setSheet] = useState<SheetState>("peek");
  /** Latest sheet state for callbacks that outlive a render (the geolocation fix arrives after the sheet opened). */
  const sheetRef = useRef<SheetState>("peek");
  useEffect(() => { sheetRef.current = sheet; }, [sheet]);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // ---- Connectivity Passport and local history (Phase 06): explicit saves only, this browser only
  const [ppOpen, setPpOpen] = useState(false);
  const closePassport = useCallback(() => setPpOpen(false), [setPpOpen]);
  const [ppTab, setPpTab] = useState<"report" | "history">("report");
  const [draft, setDraftState] = useState<PassportDraft>(emptyDraft);
  const setDraft = useCallback((f: (d: PassportDraft) => PassportDraft) => setDraftState(f), []);
  const [history, setHistory] = useState<LoadResult>({ status: "ok", entries: [], invalid: [] });
  useEffect(() => { setHistory(loadHistory(browserStorage())); }, []); // eslint-disable-line react-hooks/set-state-in-effect -- read browser storage once on the client
  const SAVE_ERR: Record<string, string> = {
    unavailable: "Browser storage is unavailable, so this couldn’t be saved. Export it instead.", blocked: "Saved history needs attention first (see History).",
    limit_entries: "History is full (100 entries). Delete some entries first.", limit_bytes: "History is too large. Delete some entries first.", quota: "Browser storage is full. Delete some entries or export them.",
  };
  const saveToHistory = (p: EvidenceSnapshot | Passport): string => {
    const r = saveEntry(browserStorage(), toEntry(p, new Date(), newId(), manifest));
    setHistory(loadHistory(browserStorage()));
    const msg = r.ok ? `Saved to history: ${p.title}` : SAVE_ERR[r.reason];
    setToast(msg);
    return msg;
  };
  const addToPassport = (e: EvidenceSnapshot) => {
    if (draft.items.length >= REPORT_LIMITS.maxEvidence) { setToast(`A Passport holds at most ${REPORT_LIMITS.maxEvidence} items.`); return; }
    setDraftState((d) => ({ ...d, items: [...d.items, e] }));
    setToast(`Added to Passport: ${e.title}`);
  };
  const openPassport = (tab: "report" | "history" = "report") => { setPpTab(tab); setPpOpen(true); };
  const [workspace, setWorkspace] = useState<Workspace>("explore");
  const [cmpA, setCmpA] = useState<string | null>(null);
  const [cmpB, setCmpB] = useState<string | null>(null);
  const [cmpScope, setCmpScope] = useState<"study" | "scan">("study");
  const [cmpSel, setCmpSel] = useState<string | null>(null);
  // ---- Location Compare (Phase 05.1): two user-chosen areas; never the device location
  const [cmpMode, setCmpMode] = useState<"network" | "location">("network");
  const [areaA, setAreaA] = useState<AreaSpec | null>(null);
  const [areaB, setAreaB] = useState<AreaSpec | null>(null);
  const [sharedRadius, setSharedRadius] = useState(true);
  const [locPick, setLocPick] = useState<"a" | "b" | null>(null);
  const [evidence, setEvidence] = useState<{ title: string; selections: Selection[] } | null>(null);
  const [mapUnavailable, setMapUnavailable] = useState<string | null>(null);
  const [camera, setCamera] = useState<{ lat: number; lon: number; zoom: number } | null>(null);
  // Geolocation: requested only by an explicit action, held in memory only, never persisted.
  const [me, setMe] = useState<DevicePosition | null>(null);
  /** Continuous updates run only after the user turns them on; the watcher is cleared on stop, clear and unmount. */
  const [watching, setWatching] = useState(false);
  const watchId = useRef<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [locStatus, setLocStatus] = useState<LocStatus>("idle");
  /** True while the camera was moved to the user's position: the view is then left out of the URL. */
  const [locationSensitive, setLocationSensitive] = useState(false);
  /** External basemap suppressed. True while device-centred unless the user consented to the online map. */
  const privateCamera = useRef(false);
  const [basemapPrivate, setBasemapPrivate] = useState(false);
  /** Explicit, session-only consent to the online map while device-centred (revoked on Clear location). */
  const [onlineMap, setOnlineMap] = useState(false);
  const [localMap, setLocalMap] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const pauseBasemap = useRef<(() => void) | null>(null);
  /** Switches the basemap mode. Turning privacy on swaps the style synchronously, before any camera move. */
  const setPrivateMap = useCallback((on: boolean) => {
    if (privateCamera.current === on) return;
    privateCamera.current = on;
    if (on) pauseBasemap.current?.();
    setBasemapPrivate(on);
  }, []);
  const permRef = useRef<{ status: PermissionStatus; handler: () => void } | null>(null);
  const acqTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanupLocationWait = useCallback(() => {
    if (acqTimerRef.current !== null) { clearTimeout(acqTimerRef.current); acqTimerRef.current = null; }
    if (permRef.current) {
      permRef.current.status.removeEventListener("change", permRef.current.handler);
      permRef.current = null;
    }
  }, []);
  const locationRequest = useRef(0);
  const [share, setShare] = useState<{ open: boolean; url: string | null }>({ open: false, url: null });
  const [link, setLink] = useState<ReturnType<typeof parseUrlState> | null>(null);
  const [linkApplied, setLinkApplied] = useState(false);
  const pendingView = useRef<{ lat: number; lon: number; zoom: number } | null>(null);
  // ---- Insights (Phase 05): own filters, kept in memory across workspace switches
  const [insMode, setInsMode] = useState<InsightsMode>("route");
  const [waypoints, setWaypoints] = useState<LatLon[]>([]);
  const [editing, setEditing] = useState(true);
  const [halfWidth, setHalfWidth] = useState(DEFAULT_HALF_WIDTH_M);
  const [selSeg, setSelSeg] = useState<number | null>(null);
  const [gridSize, setGridSize] = useState<GridSize>(1);
  const [selCell, setSelCell] = useState<string | null>(null);
  const [insRadio, setInsRadio] = useState("all");
  const [insOp, setInsOp] = useState("all");
  const minRadius = roundedCells && visible.cells ? MIN_RADIUS_ROUNDED_M : 0;
  const effectiveRadius = Math.max(radiusM, minRadius);

  const byId = useMemo(() => new Map(records.map((r) => [r.id, r])), [records]);
  const groupByKey = useMemo(() => new Map(groups.map((g) => [g.key, g])), [groups]);
  const selectedRecord = view.kind === "record" ? byId.get(view.id) ?? null : null;
  const selectedGroup = view.kind === "group" ? groupByKey.get(view.key) ?? groupsAll.find((g) => g.key === view.key) ?? null : null;
  const selection: MapSelection = selectedGroup ? { kind: "group", key: selectedGroup.key, lat: selectedGroup.lat, lon: selectedGroup.lon }
    : selectedRecord ? { kind: "record", id: selectedRecord.id, lat: selectedRecord.lat, lon: selectedRecord.lon } : null;

  const scanResult: ScanResult | null = (() => {
    if (!scan) return null;
    const r = Math.max(scan.radiusM, minRadius);
    const cellHits = visible.cells ? recordsWithinRadius(cells, scan.centre, r) : [];
    const structHits = visible.structures ? recordsWithinRadius(structures, scan.centre, r) : [];
    return {
      centre: scan.centre, requestedM: scan.radiusM, effectiveM: r, minM: minRadius,
      // "Around you" only when the scan is centred on the acquired position, not on a map centre moved elsewhere.
      fromLocation: scan.origin === "location" && !!me && distanceMeters(scan.centre, me) <= 5,
      me,
      cells: cellHits, structures: structHits, cellLocations: new Set(cellHits.map((h) => coordKey(h.record.lat, h.record.lon))).size,
      scope: scopeBbox ? scanScopeStatus(scan.centre, r, scopeBbox) : null,
      structureScope: structureScope ? scanScopeStatus(scan.centre, r, structureScope) : null,
      cellsVisible: visible.cells, structuresVisible: visible.structures, filtersActive,
      nearestGroups: groups.map((g) => ({ group: g, distanceM: distanceMeters(scan.centre, g) })).filter((x) => x.distanceM <= r).sort((a, b) => a.distanceM - b.distanceM).slice(0, 5),
    };
  })();

  // ---- insights: analysis only recomputes when the path, corridor, filters or data change (never on camera moves or drags)
  const inInsights = workspace === "insights";
  const insCells = useMemo(() => cellsAll.filter((r) => (insRadio === "all" || r.radio === insRadio) && (insOp === "all" || operatorLabel(r) === insOp)), [cellsAll, insRadio, insOp]);
  const insGroups = useMemo(() => groupByCoordinate(insCells), [insCells]);
  const hw = clampHalfWidth(halfWidth, roundedCells);
  const routeErrors = validateRoute(waypoints).errors;
  const routeOk = routeErrors.length === 0;
  // Memoised by the React Compiler on its inputs (path, corridor, filters, data): camera moves and drags don't recompute it.
  const analysis = !editing && routeOk ? analyseRoute({ waypoints, halfWidthM: hw, groups: insGroups, structures: structuresAll, scopeBbox, structureScope, operatorOf: operatorLabel }) : null;
  const routeError = !editing && waypoints.length > 0 && !routeOk
    ? routeErrors.includes("too_few") ? "A path needs at least two waypoints. Edit the path to add more."
      : routeErrors.includes("too_many") ? `A path can have at most ${ROUTE_LIMITS.maxWaypoints} waypoints.`
      : routeErrors.includes("zero_length") ? "A path needs at least two distinct positions. Edit or move a waypoint."
      : routeErrors.includes("too_long") ? `Paths are limited to ${ROUTE_LIMITS.maxLengthM / 1000} km.` : "One or more waypoints have invalid coordinates."
    : null;
  const [densitySource, setDensitySource] = useState<"structures" | "cells">(national ? "structures" : "cells");
  const mappedDensity = national && densitySource === "structures";
  const densityCells = !inInsights || insMode !== "density" ? [] : mappedDensity
    ? densityGrid(structuresAll, { size: gridSize, scopeBbox: structureScope, enumerateEmpty: false, operatorOf: (r) => r.infrastructureKind ?? "unknown" })
    : densityGrid(insCells, { size: gridSize, scopeBbox, operatorOf: operatorLabel });
  const insightsGeo = (() => {
    if (!inInsights) return null;
    const mask = inInsights && insMode === "density" && mappedDensity ? undefined : outsideMask(scopeBbox);
    const lat = waypoints.length ? waypoints.reduce((a, p) => a + p.lat, 0) / waypoints.length : 12.82;
    if (insMode === "route") return { kind: "route" as const, editing, halfWidthM: hw, lat, mask, ...routeGeo(waypoints, analysis, selSeg) };
    return {
      kind: "density" as const, editing: false, halfWidthM: hw, lat, mask,
      density: densityToGeoJSON(densityCells, selCell),
      densityLabels: { type: "FeatureCollection" as const, features: densityCells.filter((c) => c.records > 0).map((c) => ({ type: "Feature" as const, properties: { label: String(c.records) }, geometry: { type: "Point" as const, coordinates: [c.centre.lon, c.centre.lat] } })) },
    };
  })();
  const fitRoute = (pts: LatLon[] = waypoints) => {
    const map = mapRef.current;
    if (!map || pts.length === 0) return;
    const lons = pts.map((p) => p.lon), lats = pts.map((p) => p.lat);
    const pad = hw / 111_000;
    map.fitBounds([[Math.min(...lons) - pad, Math.min(...lats) - pad], [Math.max(...lons) + pad, Math.max(...lats) + pad]],
      { padding: isSheet ? { top: 80, bottom: Math.round(window.innerHeight * 0.45), left: 24, right: 24 } : 56, duration: 450, maxZoom: 15 });
  };
  const addWaypoint = (p: LatLon) => {
    if (waypoints.length >= ROUTE_LIMITS.maxWaypoints) { setToast(`A path can have at most ${ROUTE_LIMITS.maxWaypoints} waypoints.`); return; }
    const next = [...waypoints, { lat: Number(p.lat.toFixed(5)), lon: Number(p.lon.toFixed(5)) }];
    if (pathLengthM(next) > ROUTE_LIMITS.maxLengthM) { setToast(`Paths are limited to ${ROUTE_LIMITS.maxLengthM / 1000} km.`); return; }
    setWaypoints(next);
  };
  const finishRoute = () => { if (waypoints.length >= 2) { setEditing(false); setSelSeg(null); fitRoute(); if (isSheet) setSheet("half"); } };
  const editRoute = () => { setEditing(true); setSelSeg(null); if (isSheet) setSheet("peek"); };
  const clearRoute = () => { setWaypoints([]); setEditing(true); setSelSeg(null); };

  // ---- compare (always over all cell records; Explore filters do not apply)
  const opOptions = useMemo(() => operatorsByCount(cellsAll), [cellsAll]);
  const cmpAKey = cmpA ?? opOptions[0]?.key ?? "";
  const cmpBKey = cmpB ?? opOptions[1]?.key ?? cmpAKey;
  const cmpScanOn = cmpScope === "scan" && !!scan;
  const cmpRadius = scan ? Math.max(scan.radiusM, roundedCells ? MIN_RADIUS_ROUNDED_M : 0) : 0;
  // ~1k records: cheap enough to compute per render (the React compiler memoises it).
  const comparison = compareOperators(cellsAll, cmpAKey, cmpBKey, { scan: cmpScanOn && scan ? { centre: scan.centre, radiusM: cmpRadius } : null, scopeBbox });
  const inLocCompare = workspace === "compare" && cmpMode === "location";
  const locMinRadius = roundedCells ? 1000 : 250;
  const locResult = areaA && areaB ? compareLocations(areaA, areaB, cellsAll, structuresAll, scopeBbox, operatorLabel, undefined, structureScope) : null;
  const locLocations = locResult?.locations ?? [];
  const setArea = (side: "a" | "b", spec: AreaSpec | null) => {
    if (!spec) { (side === "a" ? setAreaA : setAreaB)(null); return; }
    const other = side === "a" ? areaB : areaA;
    const radiusM = clampRadius(sharedRadius && other ? other.radiusM : spec.radiusM, roundedCells);
    (side === "a" ? setAreaA : setAreaB)({ ...spec, radiusM });
  };
  const setLocRadius = (side: "a" | "b" | "both", m: number) => {
    const r = clampRadius(m, roundedCells);
    if (side !== "b") setAreaA((x) => (x ? { ...x, radiusM: r } : x));
    if (side !== "a") setAreaB((x) => (x ? { ...x, radiusM: r } : x));
  };
  const fitAreas = () => {
    const map = mapRef.current;
    const xs = [areaA, areaB].filter((x): x is AreaSpec => !!x);
    if (!map || !xs.length) return;
    const pad = (x: AreaSpec) => [x.radiusM / 111_000, x.radiusM / (111_000 * Math.cos((x.lat * Math.PI) / 180))];
    const w = Math.min(...xs.map((x) => x.lon - pad(x)[1])), e = Math.max(...xs.map((x) => x.lon + pad(x)[1]));
    const s = Math.min(...xs.map((x) => x.lat - pad(x)[0])), n = Math.max(...xs.map((x) => x.lat + pad(x)[0]));
    map.fitBounds([[w, s], [e, n]], { padding: isSheet ? { top: 80, bottom: Math.round(window.innerHeight * 0.5), left: 24, right: 24 } : 56, duration: 450 });
  };
  /** Evidence selection for a circle (used by Explore scans and Location Compare). */
  const circleSelection = (label: string, c: { lat: number; lon: number }, r: number): Selection => ({
    label, scope: scopeBbox ? scanScopeStatus(c, r, scopeBbox) : null, scopeShare: scopeBbox ? shareInsideBBox(c, r, scopeBbox) : null,
    inRegion: manifest ? inBBox(c.lat, c.lon, manifest.region.bbox) : false,
    cells: recordsWithinRadius(cellsAll, c, r).map((h) => h.record), structures: recordsWithinRadius(structuresAll, c, r).map((h) => h.record),
  });
  const datasetSelection = (label: string): Selection => ({ label, scope: null, scopeShare: null, inRegion: true, cells: cellsAll, structures: structuresAll });
  const selectedCompare: CompareLocation | null = cmpSel ? comparison.locations.find((l) => l.key === cmpSel) ?? null : null;
  const inCompare = workspace === "compare";

  /** On sheet layouts, keep the subject visible above the half-open sheet (camera offset via padding, zoom unchanged). */
  const revealAboveSheet = useCallback((lat: number, lon: number, radius?: number) => {
    const map = mapRef.current;
    if (!map || !isSheet) return;
    const padding = { top: 72, bottom: Math.round(window.innerHeight * 0.5), left: 16, right: 16 };
    if (radius) {
      const dLat = radius / 111_000, dLon = radius / (111_000 * Math.cos((lat * Math.PI) / 180));
      map.fitBounds([[lon - dLon, lat - dLat], [lon + dLon, lat + dLat]], { padding, duration: 400, maxZoom: map.getZoom() + 1 });
    } else map.easeTo({ center: [lon, lat], padding, duration: 400 });
  }, [isSheet]);
  const openOnSheet = useCallback(() => { if (isSheet) setSheet((s) => (s === "peek" ? "half" : s)); }, [isSheet]);
  const selectGroup = useCallback((key: string) => {
    setView({ kind: "group", key }); openOnSheet();
    const g = groupsAll.find((x) => x.key === key); if (g) revealAboveSheet(g.lat, g.lon);
  }, [openOnSheet, groupsAll, revealAboveSheet]);
  const selectRecord = useCallback((id: string, from?: string) => {
    setView({ kind: "record", id, from }); openOnSheet();
    const r = byId.get(id); if (r && !from) revealAboveSheet(r.lat, r.lon);
  }, [openOnSheet, byId, revealAboveSheet]);
  const runScan = useCallback((centre: { lat: number; lon: number }, r = radiusM, origin?: "location") => {
    const lon = ((centre.lon % 360 + 540) % 360) - 180;
    if (!isValidLatLon(centre.lat, lon)) { setToast("Choose a valid scan centre."); return; }
    if (centre.lon < -180 || centre.lon > 180) centre = { lat: centre.lat, lon };
    if (origin === "location") {
      if (!onlineMap) setPrivateMap(true);
      setLocationSensitive(true);
    }
    setScan({ centre, radiusM: r, origin }); setView({ kind: "scan" }); setPickMode(false); openOnSheet();
    if (workspace === "compare") setCmpScope("scan");
    revealAboveSheet(centre.lat, centre.lon, Math.max(r, minRadius));
  }, [radiusM, openOnSheet, revealAboveSheet, minRadius, workspace, setToast, setLocationSensitive, onlineMap, setPrivateMap]);
  const back = () => setView(view.kind === "record" && view.from ? { kind: "group", key: view.from } : scan && view.kind !== "scan" && view.kind !== "overview" ? { kind: "scan" } : { kind: "overview" });
  const clearScan = () => { setScan(null); setView({ kind: "overview" }); };

  // e2e/debug handle reads the latest records through a ref, whenever the map became ready
  const debugRef = useRef({ visible: [] as SignalRecord[], all: [] as SignalRecord[] });
  useEffect(() => { debugRef.current = { visible: visibleRecords, all: records }; }, [visibleRecords, records]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ppOpen || aboutOpen || share.open || evidence) return;
      if (e.key === "Escape" && !e.defaultPrevented && inCompare) { setCmpSel(null); setLocPick(null); return; }
      if (e.key === "Escape" && !e.defaultPrevented && inInsights) { setSelSeg(null); setSelCell(null); return; }
      if (e.key === "Escape" && !e.defaultPrevented && !aboutOpen && view.kind !== "overview" && !(e.target as HTMLElement)?.closest?.('input,[role="combobox"]')) back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toast]);

  const motionMs = (ms: number) => (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : ms);

  const fitScope = () => {
    const b = national ? INDIA.bbox : scopeBbox ?? cellLayer?.dataBbox ?? manifest?.region.bbox;
    const map = mapRef.current;
    if (!b || !map) return;
    const bounds: [[number, number], [number, number]] = [[b[0], b[1]], [b[2], b[3]]];
    const padding = national ? (isSheet ? { top: 54, bottom: 170, left: 20, right: 20 } : { top: 46, bottom: 46, left: 46, right: 46 }) :
      isSheet ? { top: 80, bottom: 200, left: 24, right: 24 } : { top: 48, bottom: 48, left: 48, right: 48 };
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); // MapLibre adds any padding left by an earlier camera move
    if (privateCamera.current || locationSensitive) {
      // Jump (no animation through the device area) before the online basemap is allowed back.
      const target = map.cameraForBounds(bounds, { padding });
      if (!target) return;
      map.jumpTo({ ...target, padding });
      const centre = map.getCenter();
      setPrivateMap(false);
      setCamera({ lat: centre.lat, lon: centre.lng, zoom: map.getZoom() });
      setLocationSensitive(false);
    } else map.fitBounds(bounds, { padding, duration: motionMs(450) });
  };
  /** Scan centre: the map centre, or (without a map) the last known view / the study-area centre. */
  const mapCentre = (): { lat: number; lon: number } => {
    const c = mapRef.current?.getCenter();
    if (c) return { lat: c.lat, lon: c.lng };
    if (camera) return { lat: camera.lat, lon: camera.lon };
    const b = national ? INDIA.bbox : scopeBbox ?? manifest?.region.bbox;
    return b ? { lat: (b[1] + b[3]) / 2, lon: (b[0] + b[2]) / 2 } : { lat: 12.82, lon: 80.04 };
  };
  const scanHere = () => runScan(mapCentre(), radiusM, locationSensitive ? "location" : undefined);

  /** Move the camera to the device without exposing it: the basemap pauses first (private camera). */
  const centreOnMe = (p: DevicePosition) => {
    if (!onlineMap) setPrivateMap(true);
    setLocationSensitive(true);
    // Offline map: stay within the zoom the pack covers here (tiles are 512 px, so zoom z.9 still draws z tiles).
    const packZoom = onlineMap ? null : packZoomAt(p.lat, p.lon);
    const currentZoom = mapRef.current?.getZoom() ?? 13.5;
    const zoom = packZoom !== null
      ? Math.min(Math.max(currentZoom, 13.2), packZoom + 0.9)
      : Math.min(Math.max(currentZoom, 13.8), 16);
    // Phones: centre the dot in the map area left visible above the sheet, not behind it.
    const padding = isSheet ? { top: 72, bottom: sheetRef.current === "peek" ? 140 : Math.round(window.innerHeight * 0.5), left: 16, right: 16 } : { top: 0, bottom: 0, left: 0, right: 0 };
    mapRef.current?.easeTo({ center: [p.lon, p.lat], zoom, padding, duration: motionMs(500) });
  };
  const onFix = (request: number, pos: GeolocationPosition, move: boolean) => {
    if (request !== locationRequest.current) return;
    cleanupLocationWait();
    const p = fromGeolocation(pos);
    if (!isValidLatLon(p.lat, p.lon)) { setLocStatus("unavailable"); return; }
    setMe(p); setLocStatus("ok"); setClock(Date.now());
    if (!move) return;
    // From the moment a position exists, the online map is off (unless consented): no window in which a pan could fetch it.
    if (!onlineMap) setPrivateMap(true);
    // Wait for the offline map (prefetched on click) so the first view already has streets; the camera stays put meanwhile.
    if (!onlineMap && !loadedPack()) void loadPack().then(() => { if (request === locationRequest.current) centreOnMe(p); });
    else centreOnMe(p);
  };
  const locate = () => {
    if (me && locStatus === "ok") { centreOnMe(me); return; } // the locate control recentres once a position is known
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) { setLocStatus("unsupported"); return; }
    cleanupLocationWait();
    setLocStatus("locating"); openOnSheet();
    void loadPack(); // the offline map is fetched whole, so the request says nothing about where you are
    const request = ++locationRequest.current;
    let permState: PermissionState | null = null;
    let geoInFlight = true;
    let settled = false;

    const armAcquisitionTimer = () => {
      if (acqTimerRef.current !== null) clearTimeout(acqTimerRef.current);
      acqTimerRef.current = setTimeout(() => {
        if (settled || request !== locationRequest.current) return;
        settled = true;
        locationRequest.current++;
        cleanupLocationWait();
        setLocStatus("timeout");
      }, 15_000);
    };

    const issuePosition = (withTimeout: boolean) => {
      const startedAt = Date.now();
      navigator.geolocation.getCurrentPosition(
        (pos) => { settled = true; onFix(request, pos, true); },
        (err) => {
          if (settled || request !== locationRequest.current) return;
          geoInFlight = false;
          const next = classifyGeolocationError(err.code, permState, Date.now() - startedAt);
          if (next === "pending") { setLocStatus("pending"); return; }
          settled = true;
          cleanupLocationWait();
          setLocStatus(next);
        },
        withTimeout ? { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 } : { enableHighAccuracy: false, maximumAge: 60_000 },
      );
    };

    // Call synchronously during the user click so browsers always preserve the activation and display the prompt.
    issuePosition(false);

    const perms = navigator.permissions;
    if (perms?.query) {
      perms.query({ name: "geolocation" }).then((ps) => {
        if (settled || request !== locationRequest.current) return;
        permState = ps.state;
        if (ps.state === "prompt") setLocStatus("pending");
        else if (ps.state === "granted") { setLocStatus("locating"); armAcquisitionTimer(); }
        else if (ps.state === "denied") {
          settled = true;
          locationRequest.current++;
          cleanupLocationWait();
          setLocStatus("denied");
          return;
        }
        const onPermChange = () => {
          if (settled || request !== locationRequest.current) return;
          permState = ps.state;
          if (ps.state === "granted") {
            setLocStatus("locating");
            armAcquisitionTimer();
            if (!geoInFlight) { geoInFlight = true; issuePosition(true); }
          } else if (ps.state === "denied") {
            settled = true;
            locationRequest.current++;
            cleanupLocationWait();
            setLocStatus("denied");
          }
        };
        ps.addEventListener("change", onPermChange);
        permRef.current = { status: ps, handler: onPermChange };
      }).catch(() => {
        if (!settled && request === locationRequest.current) armAcquisitionTimer();
      });
    } else {
      armAcquisitionTimer();
    }
  };
  const stopWatching = useCallback(() => {
    if (watchId.current !== null && typeof navigator !== "undefined" && navigator.geolocation) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setWatching(false);
  }, []);
  const startWatching = () => {
    if (watchId.current !== null || typeof navigator === "undefined" || !navigator.geolocation) return;
    const request = locationRequest.current;
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => onFix(request, pos, false),
      (err) => { if (err.code === 1) { stopWatching(); setLocStatus("denied"); } },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 },
    );
    setWatching(true);
  };
  useEffect(() => () => { cleanupLocationWait(); stopWatching(); }, [cleanupLocationWait, stopWatching]); // unmount: no watcher or listener survives
  // Age label for the last fix; ticks only while a position is held.
  useEffect(() => { if (!me) return; const t = setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(t); }, [me]);
  const clearLocation = () => {
    locationRequest.current++;
    cleanupLocationWait();
    stopWatching();
    setMe(null); setLocStatus("idle"); setOnlineMap(false);
    if (scan?.origin === "location") { setScan(null); if (view.kind === "scan") setView({ kind: "overview" }); }
    if (locationSensitive) fitScope();
  };
  /** Online map: an explicit choice while device-centred; revoking it returns to the offline map at once. */
  const chooseOnlineMap = (on: boolean) => {
    setOnlineMap(on);
    if (locationSensitive) setPrivateMap(!on);
  };
  /** The camera came from a shared link (validated view or scan), never from the device. */
  const fromLink = !!(link?.state.view || link?.state.scan);
  const meInside = me && scopeBbox ? distanceToBBox(me, scopeBbox) === 0 : null;
  const meDistanceKm = me && scopeBbox ? distanceToBBox(me, scopeBbox) / 1000 : null;

  // ---- URL state: parsed once after mount, validated against the data, then kept in sync with replaceState only
  useEffect(() => { setLink(parseUrlState(window.location.search)); }, []); // eslint-disable-line react-hooks/set-state-in-effect -- read the external URL once on the client
  const radiosKey = radios.join(","), opsKey = operators.map(([o]) => o).join("|"), kindsKey = kinds.map(([k]) => k).join("|");
  useEffect(() => {
    if (!link || linkApplied || status !== "ready") return;
    /* eslint-disable react-hooks/set-state-in-effect -- applying the validated link once, after the dataset it refers to has loaded */
    const opSet = new Set(opsKey.split("|"));
    // Links made before brand names (ITU assignee or "Unresolved MCC-MNC" values) still resolve.
    const opParam = (v: string | undefined) => (v === undefined || opSet.has(v) ? v : legacyOperatorParam(v) ?? v);
    const s: UrlState = { ...link.state, a: opParam(link.state.a), b: opParam(link.state.b), op: opParam(link.state.op) };
    const ignored = [...link.rejected];
    if (s.workspace) setWorkspace(s.workspace);
    if (s.a) { if (opSet.has(s.a)) setCmpA(s.a); else ignored.push("a"); }
    if (s.b) { if (opSet.has(s.b)) setCmpB(s.b); else ignored.push("b"); }
    if (s.op) { if (opSet.has(s.op)) setOperator(s.op); else ignored.push("op"); }
    if (s.radio) { if (radiosKey.split(",").includes(s.radio)) setRadio(s.radio); else ignored.push("radio"); }
    if (s.mo) setMajor(s.mo);
    if (s.kind) { if (kindsKey.split("|").includes(s.kind)) setKind(s.kind); else ignored.push("kind"); }
    if (s.scan) {
      setScan({ centre: { lat: s.scan.lat, lon: s.scan.lon }, radiusM: s.scan.r }); setRadiusM(s.scan.r);
      if (s.workspace === "compare" && s.area === "scan") setCmpScope("scan");
      else if (s.workspace !== "compare") setView({ kind: "scan" });
    }
    if (s.cm === "loc") setCmpMode("location");
    if (s.la) setAreaA({ ...s.la, radiusM: clampRadius(s.la.radiusM, true) });
    if (s.lb) setAreaB({ ...s.lb, radiusM: clampRadius(s.lb.radiusM, true) });
    if (s.la && s.lb && s.la.radiusM !== s.lb.radiusM) setSharedRadius(false);
    if (s.im) setInsMode(s.im);
    if (s.route) { setWaypoints(s.route); setEditing(false); }
    if (s.cw) setHalfWidth(s.cw);
    if (s.grid) setGridSize(s.grid);
    if (s.view) { pendingView.current = s.view; mapRef.current?.jumpTo({ center: [s.view.lon, s.view.lat], zoom: s.view.zoom }); }
    if (ignored.length) setToast("Some link settings weren’t recognised and were ignored.");
    setLinkApplied(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [link, linkApplied, status, opsKey, radiosKey, kindsKey]);

  const urlState = (includeLocation: boolean): UrlState => ({
    workspace,
    a: inCompare && !inLocCompare ? cmpAKey : undefined, b: inCompare && !inLocCompare ? cmpBKey : undefined,
    area: inCompare && !inLocCompare && cmpScope === "scan" && scan ? "scan" : undefined,
    op: operator !== "all" ? operator : undefined, radio: radio !== "all" ? radio : undefined, mo: major !== "all" && !inCompare && !inInsights ? major : undefined, kind: kind !== "all" ? kind : undefined,
    view: camera && (includeLocation || !locationSensitive) ? camera : undefined,
    scan: scan && !inInsights && (includeLocation || scan.origin !== "location") ? { lat: scan.centre.lat, lon: scan.centre.lon, r: scan.radiusM } : undefined,
    // Insights: only the user-drawn path (never device location), corridor and grid choices.
    im: inInsights && insMode === "density" ? "density" : undefined,
    route: inInsights && !editing && routeOk ? waypoints : undefined,
    cw: inInsights && hw !== DEFAULT_HALF_WIDTH_M ? hw : undefined,
    grid: inInsights && gridSize === 2 ? 2 : undefined,
    // Location Compare: only the two user-chosen areas.
    cm: inLocCompare ? "loc" : undefined,
    la: inLocCompare && areaA ? areaA : undefined,
    lb: inLocCompare && areaB ? areaB : undefined,
  });
  const query = serializeUrlState(urlState(false));
  useEffect(() => {
    if (!linkApplied) return;
    if (window.location.search !== query) window.history.replaceState(window.history.state, "", `${window.location.pathname}${query}${window.location.hash}`);
  }, [linkApplied, query]);
  const usesLocation = locationSensitive || scan?.origin === "location";
  const copyLink = async (includeLocation: boolean) => {
    const url = `${window.location.origin}${window.location.pathname}${serializeUrlState(urlState(includeLocation))}`;
    try {
      await navigator.clipboard.writeText(url);
      setShare({ open: false, url: null });
      setToast(includeLocation ? "Link copied, including your location" : "Link copied");
    } catch {
      setShare({ open: true, url }); // show it for manual copying
    }
  };
  const onShare = () => { if (usesLocation) setShare({ open: true, url: null }); else void copyLink(false); };
  const navigate = (d: Destination) => { setWorkspace(d); setPickMode(false); };
  const flyTo = (lat: number, lon: number, zoom = 14) => mapRef.current?.easeTo({ center: [lon, lat], zoom: Math.max(mapRef.current.getZoom(), zoom), duration: motionMs(450) });
  const onSearch = (h: SearchHit) => {
    const r = byId.get(h.id);
    if (!r) return;
    if (r.recordType === "estimated_cell") selectRecord(r.id, coordKey(r.lat, r.lon)); else selectRecord(r.id);
    flyTo(h.lat, h.lon);
  };

  const scopeArea = scopeBbox ? bboxAreaKm2(scopeBbox) : null;
  const precision = cellLayer?.coordinatePrecisionDecimals ?? null;

  // ---- overview panel (Precision Editorial dossier: heading → figures → scan → filters → disclosures)
  const advancedActive = [operator !== "all", kind !== "all"].filter(Boolean).length;
  const hiddenLayers = [!visible.cells, !visible.structures].filter(Boolean).length;
  const cellularInView = isCellularStudyInView(national, camera, scopeBbox, scan) || selectedRecord?.recordType === "estimated_cell" || selectedGroup !== null || meInside === true;
  const cellularFilterActive = radio !== "all" || operator !== "all" || major !== "all";
  const overview = (
    <div className="view" data-testid="overview">
      <header className="overview-head">
        <p className="view-eyebrow" data-testid="study-eyebrow">{national ? "Telecom infrastructure" : "Cellular study area"}</p>
        <h1 className="overview-title">{manifest ? (national ? "India" : "Kattankulathur") : status === "error" ? "Dataset unavailable" : "Loading region"}</h1>
        {manifest && <p className="overview-place" data-testid="study-place">{national ? "Nationwide OpenStreetMap extract" : "Chengalpattu, Tamil Nadu"}</p>}
        {national ? <p className="overview-sub" data-testid="study-sub">Mapped telecom infrastructure across India. Cellular observations are available only for Kattankulathur.</p>
          : !me && <p className="overview-sub" data-testid="study-sub">Opens on the ~{scopeArea ? Math.round(scopeArea) : 55} km² cellular study area, not on your location. Structures span Chennai–Chengalpattu.</p>}
      </header>
      {status === "loading" && <LoadingState label="Loading dataset" testId="loading" />}
      {status === "error" && <ErrorState title="Couldn’t load the dataset" message={error ?? ""} onRetry={() => { setStatus("loading"); setError(null); setAttempt((a) => a + 1); }} testId="error" />}
      {status === "ready" && records.length === 0 && <EmptyState icon={Radio} title="This dataset contains no records" testId="empty">The region manifest lists no data layers.</EmptyState>}
      {status === "ready" && records.length > 0 && (
        <>
          <section className="figures" data-testid="record-count" aria-label="Totals">
            {national ? <>
              <Metric hero label={kind !== "all" ? "filtered OSM features" : "mapped telecom features"} value={structures.length} testId="metric-structures" />
              <div className="figures-secondary">
                <Metric label="Kattankulathur cell records" value={cells.length} testId="metric-cells" />
                <Metric label="regional reported coordinates" value={groups.length} testId="metric-locations" />
              </div>
            </> : <>
            <Metric hero label={filtersActive ? `cell records, of ${cellsAll.length.toLocaleString("en-IN")}` : "cell records"} value={cells.length} testId="metric-cells" />
            <div className="figures-secondary">
              <Metric label="reported coordinates" value={groups.length} testId="metric-locations" />
              <Metric label={kind !== "all" ? `mapped structures, of ${structuresAll.length}` : "mapped structures"} value={structures.length} testId="metric-structures" />
            </div>
            </>}
          </section>
          {national && <p className="field-hint" data-testid="national-cell-unavailable">Nationwide cellular data unavailable. <Link className="link-btn" href="/regional">Open the Kattankulathur study</Link></p>}
          <p className="subline note">Open, crowdsourced records. Not coverage or signal.{" "}
            <button type="button" className="link-btn" onClick={() => setAboutOpen(true)} data-testid="limitations-link">About the data</button>
            {" · "}<span className="num" data-testid="build-tag" title="Release version and build">v{BUILD.version} · {BUILD.commit}</span>
            {" · "}<button type="button" className="link-btn" data-testid="evidence-open"
              onClick={() => setEvidence({ title: "Data confidence", selections: scan ? [circleSelection(`Area Scan, ${Math.max(scan.radiusM, minRadius) / 1000} km`, scan.centre, Math.max(scan.radiusM, minRadius)), datasetSelection("Whole dataset")] : [datasetSelection("Whole dataset")] })}>Data confidence</button>
          </p>
          {basemapFailed && <EmptyState icon={Radio} title="Basemap unavailable" testId="basemap-error" tone="caution">Records are shown on a plain background.</EmptyState>}
          {filtersActive && cells.length === 0 && visible.cells && <EmptyState icon={Radio} title="No cell records match these filters" testId="empty-filter" />}

          <Section title="Area Scan" id="sec-scan">
            <form className="scan-form" onSubmit={(e) => { e.preventDefault(); scanHere(); }}>
              <SegmentedControl label="Scan radius" value={String(RADIUS_PRESETS.includes(radiusM) ? radiusM : "custom")} onChange={(v) => v !== "custom" && setRadiusM(Number(v))}
                options={[...RADIUS_PRESETS.map((r) => ({ value: String(r), label: `${r / 1000} km` })), ...(RADIUS_PRESETS.includes(radiusM) ? [] : [{ value: "custom", label: "Custom" }])]} />
              <div className="scan-row">
                <button type="submit" className="btn btn--primary" data-testid="scan-centre"><Crosshair size={16} aria-hidden />Scan map centre</button>
                <button type="button" className="btn btn--secondary" aria-pressed={pickMode} data-testid="scan-mode" disabled={!!mapUnavailable} onClick={() => setPickMode((p) => !p)}>
                  {pickMode ? "Click the map…" : "Pick on map"}
                </button>
              </div>
              <label className="scan-custom" htmlFor="radius-input">Custom radius
                <input id="radius-input" className="num" type="number" inputMode="numeric" min={0} max={50000} step={100} value={radiusM} data-testid="radius"
                  onChange={(e) => setRadiusM(Math.max(0, Number(e.target.value) || 0))} aria-describedby="radius-hint" /> m
              </label>
              <p id="radius-hint" className="field-hint">{minRadius ? `At least ${minRadius / 1000} km: cell positions are rounded to 0.01°.` : "Geodesic radius."}</p>
              {scan && <button type="button" className="link-btn" onClick={() => setView({ kind: "scan" })}>Show last scan</button>}
            </form>
          </Section>

          {(!national || cellularInView) ? <>
            <Section title="Operator" id="sec-major" action={filtersActive ? <button type="button" className="link-btn" onClick={() => { setRadio("all"); setOperator("all"); setKind("all"); setMajor("all"); }}>Reset filters</button> : undefined}>
              <SegmentedControl label="Major operator" value={major} onChange={(v) => setMajor(v as "all" | MajorGroup)} testId="major-filter" size="sm"
                options={[{ value: "all", label: "All" }, ...MAJOR_GROUPS.map((g) => ({ value: g.id, label: g.short }))]} />
              <p className="field-hint" data-testid="major-hint">
                {major === "all" ? "Jio and Vi (legacy Idea) are directory matches. Vi includes historical Hutch/Vodafone records by corporate lineage. Other: Aircel, Tata Docomo, Reliance Communications (legacy)."
                  : `${(majorCounts[major] ?? 0).toLocaleString("en-IN")} records. ${major === "jio" ? "Directory match for code 405-869; not in the 2018 ITU list." : major === "vi" ? "Vi (legacy Idea, directory match) and Vodafone (historical Hutch assignments, Vi lineage)." : major === "other" ? "Historical assignments: Aircel, Tata Docomo and Reliance Communications (not Jio)." : "Official 2018 ITU assignment."}`}
              </p>
            </Section>

            {radios.length > 0 && (
              <Section title="Radio" id="sec-radio">
                <SegmentedControl label="Radio technology" value={radio} onChange={setRadio} testId="radio-filter"
                  options={[{ value: "all", label: "All" }, ...radios.map((r) => ({ value: r, label: r }))]} />
              </Section>
            )}

            <details className="more" data-testid="more-filters" {...(advancedActive ? { open: true } : {})}>
              <summary>Operator and structure type<span className="more-meta">{advancedActive ? `${advancedActive} active` : "All"}</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
              <div className="more-body">
                {operators.length > 0 && (
                  <FilterControl label="Network operator" hint={OPERATOR_DISCLOSURE} value={operator} onChange={setOperator} testId="operator-filter"
                    options={[{ value: "all", label: "All operators" }, ...operators.map(([o, n]) => ({ value: o, label: `${o} (${n})` }))]} />
                )}
                {kinds.length > 0 && (
                  <FilterControl label="Structure type" value={kind} onChange={setKind} testId="kind-filter"
                    options={[{ value: "all", label: "All structures" }, ...kinds.map(([k, n]) => ({ value: k, label: `${KIND_LABELS[k] ?? k} (${n})` }))]} />
                )}
              </div>
            </details>
          </> : <>
            {kinds.length > 0 && (
              <Section title="Structure type" id="sec-kind" action={kind !== "all" ? <button type="button" className="link-btn" onClick={() => setKind("all")}>Reset</button> : undefined}>
                <FilterControl label="OpenStreetMap structure" value={kind} onChange={setKind} testId="kind-filter"
                  options={[{ value: "all", label: "All structures" }, ...kinds.map(([k, n]) => ({ value: k, label: `${KIND_LABELS[k] ?? k} (${n})` }))]} />
              </Section>
            )}
            <details className="more" data-testid="cellular-filters-unavailable" {...(cellularFilterActive ? { open: true } : {})}>
              <summary>Cellular operator filters<span className="more-meta">Kattankulathur only</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
              <div className="more-body">
                <p className="field-hint" data-testid="cellular-filters-note">
                  Operator and radio filters apply only to the 1,021 Kattankulathur cellular records. Zoom to Kattankulathur or <Link className="link-btn" href="/regional">open the regional study</Link> to use them.
                </p>
                {cellularFilterActive && (
                  <button type="button" className="link-btn" onClick={() => { setRadio("all"); setOperator("all"); setMajor("all"); }}>Reset cellular filters</button>
                )}
                <fieldset disabled style={{ border: 0, margin: 0, padding: 0, opacity: 0.6 }}>
                  <SegmentedControl label="Major operator" value={major} onChange={() => {}} testId="major-filter" size="sm"
                    options={[{ value: "all", label: "All" }, ...MAJOR_GROUPS.map((g) => ({ value: g.id, label: g.short }))]} />
                  {radios.length > 0 && (
                    <SegmentedControl label="Radio technology" value={radio} onChange={() => {}} testId="radio-filter"
                      options={[{ value: "all", label: "All" }, ...radios.map((r) => ({ value: r, label: r }))]} />
                  )}
                  {operators.length > 0 && (
                    <FilterControl label="Network operator" value={operator} onChange={() => {}} testId="operator-filter"
                      options={[{ value: "all", label: "All operators" }, ...operators.map(([o, n]) => ({ value: o, label: `${o} (${n})` }))]} />
                  )}
                </fieldset>
              </div>
            </details>
          </>}

          <details className="more" data-testid="more-layers" open>
            <summary>Layers and key<span className="more-meta">{hiddenLayers ? `${hiddenLayers} hidden` : "All shown"}</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
            <div className="more-body">
              <LayerSelector layers={[
                { id: "cells", label: "Cell records", detail: `OpenCelliD, approximate${scopeArea ? `, ${Math.round(scopeArea)} km² study area` : ""}${national ? ` (zoom ≥ ${CELLULAR_MIN_ZOOM})` : ""}`, swatch: "cell", checked: visible.cells, onChange: (v) => setVisible((s) => ({ ...s, cells: v })), testId: "layer-cells" },
                { id: "structures", label: "Mapped structures", detail: "OpenStreetMap", swatch: "structure", checked: visible.structures, onChange: (v) => setVisible((s) => ({ ...s, structures: v })), testId: "layer-structures" },
                ...(scopeBbox ? [{ id: "scope", label: "Dataset boundary", detail: "Where cell records were collected", swatch: "scope" as const, checked: visible.scope, onChange: (v: boolean) => setVisible((s) => ({ ...s, scope: v })), testId: "layer-scope" }] : []),
              ]} />
              <MapLegend inline />
            </div>
          </details>

          {groupsAll.length > 0 && (
            <details className="more">
              <summary>Reported coordinates<span className="more-meta num">{groups.length}</span><ChevronDown size={16} className="more-chevron" aria-hidden /></summary>
              <ul className="record-list">
                {groups.map((g) => (
                  <li key={g.key}><button type="button" className="record-row" onClick={() => { selectGroup(g.key); flyTo(g.lat, g.lon, 13); }}>
                    <span className="record-main"><span className="record-title num">{g.lat.toFixed(2)}° N, {g.lon.toFixed(2)}° E</span></span>
                    <span className="record-trailing num">{g.records.length}</span>
                  </button></li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <SourceAttribution manifest={manifest} />
    </div>
  );

  const viewKey = inInsights ? "insights" : inCompare ? "compare" : view.kind + (view.kind === "group" ? view.key : view.kind === "record" ? view.id : "");
  let panel = overview;
  if (view.kind === "group" && selectedGroup) panel = <GroupView group={selectedGroup} onBack={back} onRecord={(id) => selectRecord(id, selectedGroup.key)} />;
  if (view.kind === "record" && selectedRecord) panel = <RecordView record={selectedRecord} onBack={back} backLabel={view.from ? "Location" : scan ? "Scan" : "Explore"} />;
  if (view.kind === "scan" && scanResult) panel = <ScanView scan={scanResult} onBack={clearScan} onGroup={(k) => { setView({ kind: "group", key: k }); }} onLocate={locate} locating={locStatus === "locating"}
    actions={<EvidenceActions testId="scan-actions" saveLabel="Save analysis" onAdd={addToPassport} onSave={saveToHistory}
      make={() => snapScan({ ...scanResult, centre: scan?.origin === "location" ? null : scanResult.centre /* device position never stored */ }, countBy(scanResult.cells.map((h) => h.record), operatorLabel), { now: new Date() })} />} />;
  const insFilters = { radio: insRadio, operator: insOp, radios, operators, onRadio: (v: string) => { setInsRadio(v); setSelSeg(null); }, onOperator: (v: string) => { setInsOp(v); setSelSeg(null); } };
  if (inInsights) panel = status !== "ready" ? overview : (
    <div className="view insights" data-testid="insights" data-mode={insMode}>
      <header className="overview-head ins-head">
        <h1 className="overview-title">Insights</h1>
        <SegmentedControl label="Analysis" value={insMode} onChange={(v) => setInsMode(v as InsightsMode)} testId="ins-mode"
          options={[{ value: "route", label: "Route" }, { value: "density", label: national ? "Density" : "Recorded-cell density" }]} />
        <h2 className="sr-only">{insMode === "route" ? "Route intelligence" : national ? "Density analysis" : "Recorded-cell density"}</h2>
      </header>
      {insMode === "route" ? (
        <RoutePanel waypoints={waypoints} editing={editing} halfWidthM={hw} minHalfWidthM={roundedCells ? ROUTE_LIMITS.minHalfWidthRoundedM : ROUTE_LIMITS.minHalfWidthM}
          analysis={analysis} error={routeError} selected={selSeg} mapAvailable={!mapUnavailable} filters={insFilters}
          onEdit={editRoute} onUndo={() => setWaypoints((w) => w.slice(0, -1))} onClear={clearRoute} onFinish={finishRoute} onFit={() => fitRoute()}
          onHalfWidth={(m) => setHalfWidth(m)} onSelect={(i) => {
            setSelSeg(i);
            const s = i !== null ? analysis?.segments[i] : null;
            if (s && mapRef.current && !isSheet) fitRoute(s.coords);
          }}
          onSetWaypoints={(pts) => { setWaypoints(pts); setSelSeg(null); }}
          actions={analysis ? <EvidenceActions testId="route-actions" saveLabel="Save analysis" onAdd={addToPassport} onSave={saveToHistory} make={() => snapRoute(waypoints, analysis, { now: new Date() })} /> : undefined} />
      ) : (
        <DensityPanel cells={densityCells} size={gridSize} selected={selCell} filters={insFilters} scopeAreaKm2={scopeArea} structureMode={mappedDensity}
          sourceControl={national ? <SegmentedControl label="Density data" value={densitySource} testId="density-source"
            onChange={(source) => { setDensitySource(source as typeof densitySource); setSelCell(null); }}
            options={[{ value: "structures", label: "Mapped telecom" }, { value: "cells", label: "Regional cells" }]} /> : undefined}
          actions={<EvidenceActions testId="density-actions" saveLabel="Save analysis" onAdd={addToPassport} onSave={saveToHistory} make={() => {
            const withRecords = densityCells.filter((c) => c.records > 0);
            return snapDensity({ size: gridSize, ...(mappedDensity ? { source: "openstreetmap" as const } : {}), filters: mappedDensity ? { radio: "all", operator: "all" } : { radio: insRadio, operator: insOp }, records: withRecords.reduce((a, c) => a + c.records, 0), cellsWithRecords: withRecords.length,
              emptyInScope: densityCells.filter((c) => c.records === 0 && c.coverage !== "outside").length,
              cells: withRecords.map((c) => ({ id: c.id, centre: c.centre, records: c.records, coordinates: c.coordinates, coverage: c.coverage })), selected: selCell }, { now: new Date() });
          }} />}
          onSize={(s) => { setGridSize(s); setSelCell(null); }} onSelect={setSelCell} />
      )}
      <p className="footnote"><button type="button" className="link-btn" data-testid="evidence-open" onClick={() => {
        if (insMode === "route" && analysis) setEvidence({ title: "Data confidence", selections: [{
          label: `Route corridor, ${hw / 1000} km`, scope: analysis.availability, scopeShare: null, inRegion: !!manifest && waypoints.every((w) => inBBox(w.lat, w.lon, manifest.region.bbox)),
          cells: analysis.hits.flatMap((h) => h.group.records), structures: analysis.structures.map((s) => s.record) }] });
        else {
          const c = selCell ? densityCells.find((x) => x.id === selCell) : null;
          const inCell = (r: SignalRecord) => !!c && r.lon >= c.bounds[0] && r.lon < c.bounds[2] && r.lat >= c.bounds[1] && r.lat < c.bounds[3];
          setEvidence({ title: "Data confidence", selections: [c ? {
            label: `Grid cell ${c.centre.lat.toFixed(3)}, ${c.centre.lon.toFixed(3)}`, scope: mappedDensity && scopeBbox ? scanScopeStatus(c.centre, 1, scopeBbox) : c.coverage, scopeShare: null, inRegion: true,
            cells: insCells.filter(inCell), structures: structuresAll.filter(inCell) } : datasetSelection("Whole dataset")] });
        }
      }}>Data confidence</button></p>
      <SourceAttribution manifest={manifest} />
    </div>
  );
  const cmpModeControl = (
    <SegmentedControl label="Compare" value={cmpMode} onChange={(v) => { setCmpMode(v as "network" | "location"); setCmpSel(null); setLocPick(null); }} testId="compare-mode"
      options={[{ value: "network", label: "Networks" }, { value: "location", label: "Locations" }]} />
  );
  if (inCompare && inLocCompare) panel = status !== "ready" ? overview : (
    <LocationCompareView modeControl={cmpModeControl} a={areaA} b={areaB} result={locResult} cellsAll={cellsAll} groups={groupsAll}
      sharedRadius={sharedRadius} minRadiusM={locMinRadius} picking={locPick} mapAvailable={!mapUnavailable} scopeAreaKm2={scopeArea}
      onPick={(s) => { setLocPick(s); if (s && isSheet) setSheet("peek"); }}
      onSet={setArea} onRadius={setLocRadius}
      onSharedRadius={(v) => { setSharedRadius(v); if (v && areaA) setLocRadius("both", areaA.radiusM); }}
      onSwap={() => { setAreaA(areaB); setAreaB(areaA); }}
      onClear={() => { setAreaA(null); setAreaB(null); setLocPick(null); }}
      onFit={fitAreas}
      onEvidence={() => areaA && areaB && setEvidence({ title: "Data confidence", selections: [circleSelection(`A · ${areaA.label}`, areaA, areaA.radiusM), circleSelection(`B · ${areaB.label}`, areaB, areaB.radiusM)] })}
      onDiagnose={() => navigate("diagnose")}
      actions={locResult ? <EvidenceActions testId="loc-actions" saveLabel="Save analysis" onAdd={addToPassport} onSave={saveToHistory} make={() => snapLocationCompare(locResult, { now: new Date() })} /> : undefined} />
  );
  else if (inCompare) panel = status !== "ready" ? overview : (
    <CompareView comparison={comparison} options={opOptions} modeControl={cmpModeControl}
      actions={<EvidenceActions testId="cmp-actions" saveLabel="Save analysis" onAdd={addToPassport} onSave={saveToHistory} make={() => snapNetworkCompare({ ...comparison, scope: { ...comparison.scope, centre: scan?.origin === "location" ? null : comparison.scope.centre } }, { now: new Date() })} />}
      onEvidence={() => setEvidence({ title: "Data confidence", selections: [cmpScanOn && scan ? circleSelection(`Area Scan, ${cmpRadius / 1000} km`, scan.centre, cmpRadius) : datasetSelection("Study area")] })}
      onChange={(side, k) => { (side === "a" ? setCmpA : setCmpB)(k); setCmpSel(null); }}
      onSwap={() => { setCmpA(cmpBKey); setCmpB(cmpAKey); }}
      scope={cmpScanOn ? "scan" : "study"} onScope={setCmpScope} scanAvailable={!!scan} onScanCentre={scanHere}
      onLocation={(l) => { setCmpSel(l.key); revealAboveSheet(l.lat, l.lon); }} selectedKey={cmpSel}
      scopeAreaKm2={scopeArea} />
  );
  const notice = (
    <div className="notice-slot">
      <LocationNotice status={locStatus} inside={meInside} distanceKm={meDistanceKm} canScanOutside={national}
        onlineMap={onlineMap} onOnlineMap={chooseOnlineMap} localMap={localMap} streetDetail={me && localMap === "ready" ? hasStreetDetail(me.lat, me.lon) : null}
        position={me} stale={!!me && !watching && isStale(me, clock)} watching={watching} onWatch={(on) => (on ? startWatching() : stopWatching())}
        onRecentre={() => me && centreOnMe(me)} mapAvailable={!mapUnavailable}
        onScan={() => me && runScan({ lat: me.lat, lon: me.lon }, radiusM, "location")} onStudyArea={fitScope} onRetry={locate} onClear={clearLocation} />
    </div>
  );

  return (
    <div className="app" data-layout={isSheet ? "sheet" : "sidebar"} data-workspace={workspace}>
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Signal home"><Wordmark /></Link>
        <span className="brand-compact" aria-hidden><SignalMark size={20} /></span>
        <Navigation variant="top" current={workspace} onNavigate={navigate} onUnavailable={(l) => setToast(`${l} isn’t available in this build yet.`)} />
        <SearchControl records={records} onChoose={onSearch} compact={isSheet} />
        <div className="topbar-actions">
          <button type="button" className="pp-launch" onClick={() => openPassport()} data-testid="passport-open"
            aria-label={`Connectivity Passport and history${draft.items.length ? `, ${draft.items.length} ${draft.items.length === 1 ? "item" : "items"} in the draft` : ""}`}>
            <FileText size={16} strokeWidth={1.8} aria-hidden /><span className="pp-launch-label">Passport</span>
            {draft.items.length > 0 && <span className="pp-launch-count num" aria-hidden>{draft.items.length}</span>}
          </button>
          <span className="topbar-divider" aria-hidden />
          <IconButton icon={Link2} label="Copy link to this view" onClick={onShare} testId="copy-link" />
          <AboutDataButton onOpen={() => setAboutOpen(true)} />
          <ThemeControl preference={preference} resolved={resolved} onChange={setPreference} />
        </div>
      </header>

      <main className="workspace">
        <DiagnoseWorkspace active={workspace === "diagnose"} onAdd={addToPassport} onSave={saveToHistory} />
        <BottomSheet state={sheet} onState={setSheet} title={inInsights ? "Insights panel" : inCompare ? "Compare panel" : "Explore panel"} enabled={isSheet} resetKey={viewKey}>
          {locStatus !== "idle" && notice}
          <div className="view-transition" key={viewKey}>{panel}</div>
        </BottomSheet>
        <section className="map-region" aria-label="Map">
          {mapUnavailable && inInsights ? (
            <InsightsFallback reason={mapUnavailable} mode={insMode} analysis={analysis} cells={densityCells} selectedSeg={selSeg} selectedCell={selCell} onSeg={setSelSeg} onCell={setSelCell} />
          ) : mapUnavailable && inLocCompare ? (
            <div className="map-fallback" data-testid="map-fallback"><div className="map-fallback-inner">
              <EmptyState icon={Radio} title="Map unavailable" tone="caution">{mapUnavailable} Location Compare still works: set A and B by coordinates or reported location in the panel.</EmptyState>
              {locResult ? <LocationTable c={locResult} /> : <p className="field-hint">Set both areas to see the comparison here.</p>}
            </div></div>
          ) : mapUnavailable ? (
            <MapFallback reason={mapUnavailable} mode={inCompare ? "compare" : "explore"} groups={groups} compareLocations={comparison.locations} manifest={manifest}
              onGroup={(k) => { setWorkspace("explore"); selectGroup(k); }} onCompare={(k) => setCmpSel(k)} onScanAt={(p) => runScan(p)} />
          ) : (<>
          <MapViewport
            privateCamera={privateCamera} locationSensitive={locationSensitive} basemapPrivate={basemapPrivate} onLocalBasemap={setLocalMap}
            theme={resolved} cellGroups={groups} visible={{ ...visible, scope: visible.scope || view.kind === "scan" || (inCompare && cmpMode === "location") || inInsights }} scopeBbox={scopeBbox}
            structures={inInsights ? (insMode === "route" && analysis ? analysis.structures.map((s) => s.record) : []) : structures}
            scan={scan && !inInsights && !inLocCompare && (!inCompare || cmpScanOn) ? { centre: scan.centre, radiusM: inCompare ? cmpRadius : effectiveRadius } : null}
            selection={inInsights || inLocCompare ? null : inCompare ? (selectedCompare ? { kind: "group", key: selectedCompare.key, lat: selectedCompare.lat, lon: selectedCompare.lon } : null) : selection} pickMode={(pickMode && !inInsights && !inLocCompare) || (inLocCompare && !!locPick)}
            mode={inCompare ? "compare" : inInsights ? "insights" : "explore"} compareLocations={inLocCompare ? locLocations : comparison.locations} me={me}
            areas={inLocCompare ? { a: areaA, b: areaB, selected: locPick } : null}
            markerGroup={!inCompare && !inInsights && major !== "all" ? major : null}
            insights={insightsGeo}
            onInsight={(e) => {
              if (e.kind === "map") addWaypoint(e);
              else if (e.kind === "segment") { setSelSeg(e.index); openOnSheet(); }
              else { setSelCell(e.id); openOnSheet(); }
            }}
            onMoveWaypoint={(i, p) => { setWaypoints((w) => w.map((x, j) => (j === i ? { lat: Number(p.lat.toFixed(5)), lon: Number(p.lon.toFixed(5)) } : x))); setSelSeg(null); }}
            onSelectCompare={(k) => { setCmpSel(k); openOnSheet(); }}
            onMove={(v) => {
              setCamera({ lat: v.lat, lon: v.lon, zoom: v.zoom });
            }}
            onUnavailable={(reason) => { setMapUnavailable(reason); setPickMode(false); mapRef.current = null; pauseBasemap.current = null; }}
            attribution={{ cells: cellLayer ? `<a href="https://opencellid.org" target="_blank" rel="noreferrer">© OpenCelliD</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a> · filtered and normalised` : null, structures: osmLayer ? `<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> ODbL` : null }}
            clusterStructures={national}
            cellMinZoom={national ? CELLULAR_MIN_ZOOM : undefined}
            initialView={national ? { center: INDIA.center, zoom: isSheet ? 3.1 : 3.8 } : { center: [80.04, 12.82], zoom: isSheet ? 11.9 : 12.3 }}
            onSelectGroup={selectGroup} onSelectRecord={(id) => selectRecord(id)} onPick={(p) => {
              if (inLocCompare && locPick) {
                const prev = locPick === "a" ? areaA : areaB;
                setArea(locPick, { lat: Number(p.lat.toFixed(5)), lon: Number(p.lon.toFixed(5)), radiusM: prev?.radiusM ?? (locPick === "a" ? areaB : areaA)?.radiusM ?? DEFAULT_RADIUS_M, label: prev?.label ?? locPick.toUpperCase() });
                setLocPick(!prev && locPick === "a" && !areaB ? "b" : null);
                if (isSheet && (locPick === "b" ? areaA : areaB)) setSheet("half");
                return;
              }
              runScan(p, radiusM, locationSensitive ? "location" : undefined);
            }}
            onBasemapFailed={() => setBasemapFailed(true)}
            onReady={(m, pause) => {
              mapRef.current = m;
              pauseBasemap.current = pause;
              if (pendingView.current) m.jumpTo({ center: [pendingView.current.lon, pendingView.current.lat], zoom: pendingView.current.zoom });
              else if (national && !locationSensitive) {
                const [w, s, e, n] = INDIA.bbox;
                m.fitBounds([[w, s], [e, n]], { duration: 0, padding: isSheet ? { top: 48, bottom: 150, left: 15, right: 15 } : 44 });
              }
              window.__signal = { map: m, records: () => debugRef.current.visible, allRecords: () => debugRef.current.all };
            }}
          />
          {/* Labelled, always-visible location action (the map-control icon alone was easy to miss) */}
          <div className="map-locbar">
          <button type="button" className="locate-pill" data-testid="locate-me" data-state={me && locStatus === "ok" ? "located" : locStatus}
            onClick={locate} disabled={locStatus === "locating" || locStatus === "pending"}
            aria-label={me && locStatus === "ok" ? "You are here: centre the map on your location" : locStatus === "pending" ? "Waiting for location permission" : locStatus === "locating" ? "Acquiring your location" : "Locate me: show your location on the map"}>
            <span className="locate-pill-dot" aria-hidden />
            {me && locStatus === "ok" ? <>You are here<span className="locate-pill-sub">Recentre</span></> : locStatus === "pending" ? "Waiting for permission…" : locStatus === "locating" ? "Locating…" : locStatus === "denied" ? "Location blocked" : "Locate me"}
          </button>
          {basemapPrivate && localMap === "loading" && (
            <span className="map-context" role="status" data-testid="map-offline-loading">Loading the offline map…<span className="map-context-sub"> · streets appear in a moment</span></span>
          )}
          {basemapPrivate && localMap === "failed" && (
            <span className="map-context" role="alert" data-testid="map-offline-failed">Offline map didn’t load<span className="map-context-sub"> · records on a plain background </span>
              <button type="button" className="link-btn" data-testid="map-offline-retry" onClick={() => { setLocalMap("loading"); pauseBasemap.current?.(); }}>Retry</button></span>
          )}
          {locationSensitive && basemapPrivate && me && localMap === "ready" && hasStreetDetail(me.lat, me.lon) === false && (
            <span className="map-context" data-testid="map-no-detail">Offline map: limited detail here<span className="map-context-sub"> · see Online map</span></span>
          )}
          {!locationSensitive && !(me && locStatus === "ok") && (
            <span className="map-context" data-testid="map-context" data-source={fromLink ? "link" : "dataset"}>
              {fromLink ? "Shared link view" : national ? "India dataset overview" : "Dataset study area"}<span className="map-context-sub"> · not your location</span>
            </span>
          )}
          </div>
          <MapControls onZoomIn={() => mapRef.current?.zoomIn()} onZoomOut={() => mapRef.current?.zoomOut()} onFit={fitScope}
            onScanCentre={scanHere} pickMode={pickMode} onTogglePick={() => setPickMode((p) => !p)} onLocate={locate} locating={locStatus === "locating" || locStatus === "pending"} located={!!me && locStatus === "ok"} showScan={!inInsights && !inLocCompare} />
          </>)}
          {inInsights && insMode === "route" && editing && !mapUnavailable && <div className="map-hint" role="status" data-testid="route-hint">Click or tap the map to add waypoints · Finish in the panel</div>}
          {inLocCompare && locPick && !mapUnavailable && <div className="map-hint" role="status" data-testid="loc-hint">Click the map to place area {locPick.toUpperCase()} · <kbd>Esc</kbd> to cancel</div>}
          {pickMode && !inInsights && !inLocCompare && <div className="map-hint" role="status">Click the map to set the scan centre · <kbd>Esc</kbd> to cancel</div>}
          <div className="toast" role="status" aria-live="polite" data-open={!!toast}>{toast}</div>
        </section>
      </main>

      <Navigation variant="bottom" current={workspace} onNavigate={navigate} onUnavailable={(l) => setToast(`${l} isn’t available in this build yet.`)} />

      <AboutDialog open={share.open} onClose={() => setShare({ open: false, url: null })} title="Share this view" testId="share-dialog">
        {share.url ? (
          <>
            <p className="field-hint">Your browser didn’t allow automatic copying. Select the link and copy it.</p>
            <input className="share-url" readOnly value={share.url} aria-label="Link to this view" onFocus={(e) => e.currentTarget.select()} data-testid="share-url" />
          </>
        ) : (
          <>
            <p className="view-lede">This view is centred on your device’s location. Links leave it out unless you choose to include it. Anyone with the link would see where you were.</p>
            <div className="button-row">
              <button type="button" className="btn btn--primary" onClick={() => void copyLink(false)} data-testid="share-without" autoFocus>Copy without my location</button>
              <button type="button" className="btn btn--secondary" onClick={() => void copyLink(true)} data-testid="share-with">Include my location</button>
            </div>
          </>
        )}
      </AboutDialog>

      <AboutDialog open={!!evidence} onClose={() => setEvidence(null)} title={evidence?.title ?? "Data confidence"} testId="evidence-dialog">
        {evidence && <EvidenceInspector dossiers={evidence.selections.map((s) => inspectEvidence(manifest, s, new Date()))} onAdd={(d) => addToPassport(snapDossier(d, { now: new Date() }))} />}
      </AboutDialog>

      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)}>
        <ul className="limits">
          {cellLayer && <li><b>Cell records are not towers.</b> {cellLayer.recordCount.toLocaleString("en-IN")} OpenCelliD records are logical radio cells. Many cells share one site, and positions are estimates from crowdsourced measurements.</li>}
          {cellLayer?.scope && <li><b>Limited area.</b> {cellLayer.scope.description} About {scopeArea ? Math.round(scopeArea) : "—"} km². Elsewhere, cell data is unavailable, which is not the same as no coverage.</li>}
          {precision !== null && precision !== undefined && <li><b>Rounded positions.</b> Coordinates are reported to {precision} decimal places (0.01°), so {cellLayer?.recordCount.toLocaleString("en-IN")} records share {groupsAll.length} points. Area Scan uses a minimum radius of {MIN_RADIUS_ROUNDED_M / 1000} km.</li>}
          <li><b>Operators.</b> Each brand shows its evidence: official ITU E.212 assignment (2018), directory match (Jio, Vi legacy Idea) or historical lineage (Vodafone, Aircel, Tata Docomo, Reliance Communications). None confirms who operates a recorded cell today.</li>
          <li><b>No timestamps, signal strength or coverage.</b> The source provides none of these for these records. Signal never infers them.</li>
          {national && <li><b>Nationwide cellular data is unavailable.</b> Kattankulathur observations retain their original collection boundary.</li>}
          {osmLayer && <li><b>Mapped structures.</b> {osmLayer.recordCount} OpenStreetMap features: towers, masts and telecom facilities (buildings, not radio sites). OSM snapshot {osmLayer.sourceSnapshotAt?.slice(0, 10) ?? "unknown"}.</li>}
        </ul>
        <h3 className="dialog-subtitle">Attribution</h3>
        <ul className="limits">
          {manifest?.layers.map((l) => <li key={l.id}><a href={l.attribution.url} target="_blank" rel="noreferrer">{l.attribution.text}</a> · <a href={l.attribution.licenceUrl} target="_blank" rel="noreferrer">{l.licence}</a> · acquired {l.acquiredAt.slice(0, 10)}</li>)}
          <li>Basemap: <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> © OpenMapTiles, data © OpenStreetMap contributors (ODbL). The offline map used near your location is a regional extract of the same data, served by Signal itself.</li>
        </ul>
        <NationalData onAdd={addToPassport} />
        <p className="field-hint num" data-testid="app-version">Signal {BUILD.version} · build {BUILD.commit}</p>
      </AboutDialog>
      <PassportWorkspace open={ppOpen} tab={ppTab} onTab={setPpTab} onClose={closePassport} draft={draft} setDraft={setDraft} manifest={manifest}
        history={history} onSave={saveToHistory} onAdd={addToPassport}
        onDelete={(id) => { const r = deleteEntry(browserStorage(), id); setHistory(loadHistory(browserStorage())); setToast(r.ok ? "Entry deleted" : SAVE_ERR[r.reason]); }}
        onClear={() => { const r = clearHistory(browserStorage(), new Date()); setHistory(loadHistory(browserStorage())); setToast(r.ok ? "History cleared" : SAVE_ERR[r.reason]); }} />
    </div>
  );
}
