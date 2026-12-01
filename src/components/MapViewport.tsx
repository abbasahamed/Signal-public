"use client";

import circle from "@turf/circle";
import { AttributionControl, Map as MapLibreMap, Marker, setWorkerUrl, type GeoJSONSource, type MapMouseEvent, type StyleSpecification } from "maplibre-gl";
import { MAJOR_GROUPS, majorOf, type MajorGroup } from "@/lib/operator-identity";
import { useEffect, useRef } from "react";
import { groupsToGeoJSON, type LocationGroup } from "@/lib/aggregate";
import type { CompareLocation } from "@/lib/compare";
import { toFeatureCollection } from "@/lib/geojson";
import { loadedPack, loadPack, registerLocalProtocol } from "@/lib/local-basemap";
import { BASEMAPS, fallbackStyle, markerImage, readMapTokens, tuneBasemap, type MapTokens } from "@/lib/map-style";
import { metresToPixels, mix, type InsightsGeo } from "@/lib/insights-geo";
import { bboxPolygon } from "@/lib/scope";
import type { DevicePosition } from "@/lib/device-location";
import type { ResolvedTheme } from "@/lib/theme";
import type { BBox, SignalRecord } from "@/lib/types";

/** Static copy made by scripts/copy-maplibre-worker.mjs (bundling breaks MapLibre v6 worker resolution). */
const WORKER_URL = "/vendor/maplibre-gl-worker.mjs?v=6.20.0";
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const FONT = ["Noto Sans Regular"];
const INTERACTIVE = ["structure-clusters", "cell-groups", "cell-clusters", "structures", "compare-points", "route-waypoints", "route-seg-hit", "route-hits", "density-fill"];
const INSIGHT_SOURCES = ["route-line", "route-segments", "route-waypoints", "route-hits", "density", "density-labels", "outside-mask"] as const;

/** True when the browser can create a WebGL context (MapLibre needs one). */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export type MapSelection = { kind: "group"; key: string; lat: number; lon: number } | { kind: "record"; id: string; lat: number; lon: number } | null;

export interface MapViewportProps {
  theme: ResolvedTheme;
  privateCamera: { readonly current: boolean };
  locationSensitive: boolean;
  /** External basemap suppressed (device-centred camera without online-map consent): the offline regional map is used. */
  basemapPrivate: boolean;
  onLocalBasemap?: (state: "loading" | "ready" | "failed") => void;
  cellGroups: LocationGroup[];
  structures: SignalRecord[];
  visible: { cells: boolean; structures: boolean; scope: boolean };
  scopeBbox: BBox | null;
  scan: { centre: { lat: number; lon: number }; radiusM: number } | null;
  selection: MapSelection;
  pickMode: boolean;
  attribution: { cells: string | null; structures: string | null };
  clusterStructures?: boolean;
  cellMinZoom?: number;
  initialView: { center: [number, number]; zoom: number };
  mode: "explore" | "compare" | "insights";
  /** Insights overlay (Phase 05); null outside Insights. */
  insights: (Partial<InsightsGeo> & { kind: "route" | "density"; editing: boolean; halfWidthM: number; lat: number; density?: GeoJSON.FeatureCollection; densityLabels?: GeoJSON.FeatureCollection }) | null;
  onInsight: (e: { kind: "map"; lat: number; lon: number } | { kind: "segment"; index: number } | { kind: "cell"; id: string }) => void;
  onMoveWaypoint: (index: number, p: { lat: number; lon: number }) => void;
  /** Location Compare circles (Phase 05.1); null otherwise. */
  /** Colour for record markers when a single operator group is filtered (null = default cobalt). */
  markerGroup: MajorGroup | null;
  areas: { a: { lat: number; lon: number; radiusM: number; label: string } | null; b: { lat: number; lon: number; radiusM: number; label: string } | null; selected: "a" | "b" | null } | null;
  compareLocations: CompareLocation[];
  me: DevicePosition | null;
  onSelectCompare: (key: string) => void;
  onMove: (v: { lat: number; lon: number; zoom: number }) => void;
  onUnavailable: (reason: string) => void;
  onSelectGroup: (key: string) => void;
  onSelectRecord: (id: string) => void;
  onPick: (p: { lat: number; lon: number }) => void;
  onBasemapFailed: () => void;
  onReady: (map: MapLibreMap, pauseBasemap: () => void) => void;
}

declare global {
  interface Window { __signal?: { map: MapLibreMap; records: () => SignalRecord[]; allRecords: () => SignalRecord[] } }
}

/** Mirrors the cell-groups circle-radius step so the selection ring always hugs the selected marker. */
/** Disc area grows with the record count (radius ∝ √n), so markers never exaggerate quantity. */
export const groupRadius = (count: number) => Math.min(20, 8 + (Math.sqrt(Math.max(1, count)) - 1) * 0.8);
const STRUCTURE_RADIUS = 8;
export const compareRadius = (total: number) => Math.min(20, 9 + (Math.sqrt(Math.max(1, total)) - 1) * 0.75);
/** Per-operator record counts on each reported coordinate, summed by clusters, for map labels. */
function withMajorCounts(fc: GeoJSON.FeatureCollection<GeoJSON.Point>, groups: readonly LocationGroup[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const byKey = new Map(groups.map((g) => [g.key, g]));
  return { ...fc, features: fc.features.map((f) => {
    const g = byKey.get(f.properties!.key as string);
    const counts = Object.fromEntries(MAJOR_GROUPS.map((m) => [`m_${m.id}`, 0])) as Record<string, number>;
    for (const r of g?.records ?? []) counts[`m_${majorOf(r)}`]++;
    return { ...f, properties: { ...f.properties, ...counts } };
  }) };
}
const SQRT_RADIUS = (prop: string, base: number, k: number) =>
  ["min", 20, ["+", base, ["*", ["-", ["sqrt", ["max", 1, ["get", prop]]], 1], k]]] as unknown as number;

function sourceData(p: MapViewportProps) {
  const sel = p.selection;
  const compareSel = p.mode === "compare" && sel?.kind === "group" ? p.compareLocations.find((l) => l.key === sel.key) : undefined;
  const selRadius = !sel ? 0 : compareSel ? compareRadius(compareSel.a + compareSel.b)
    : sel.kind === "group" ? groupRadius(p.cellGroups.find((g) => g.key === sel.key)?.records.length ?? 1) : STRUCTURE_RADIUS;
  return {
    cells: p.visible.cells && p.mode === "explore" ? withMajorCounts(groupsToGeoJSON(p.cellGroups), p.cellGroups) : EMPTY,
    structures: p.visible.structures && p.mode !== "compare" ? (toFeatureCollection(p.structures) as GeoJSON.FeatureCollection) : EMPTY,
    compare: p.mode === "compare" ? ({ type: "FeatureCollection", features: p.compareLocations.map((l) => ({
      type: "Feature", properties: { key: l.key, kind: l.kind, total: l.a + l.b, label: l.kind === "shared" ? "A+B" : l.kind.toUpperCase() },
      geometry: { type: "Point", coordinates: [l.lon, l.lat] } })) } as GeoJSON.FeatureCollection) : EMPTY,
    me: p.me ? ({ type: "Feature", properties: { heading: p.me.headingDeg ?? 0, hasHeading: p.me.headingDeg !== null }, geometry: { type: "Point", coordinates: [p.me.lon, p.me.lat] } } as GeoJSON.Feature) : EMPTY,
    // Accuracy ring: the browser-reported radius in metres, drawn as a geodesic circle (local data, no request).
    "me-accuracy": p.me?.accuracyM ? circle([p.me.lon, p.me.lat], p.me.accuracyM, { steps: 96, units: "meters" }) : EMPTY,
    scope: p.visible.scope && p.scopeBbox ? bboxPolygon(p.scopeBbox) : EMPTY,
    scan: p.scan ? circle([p.scan.centre.lon, p.scan.centre.lat], p.scan.radiusM, { steps: 128, units: "meters" }) : EMPTY,
    "loc-areas": p.areas ? ({ type: "FeatureCollection", features: (["a", "b"] as const).flatMap((s) => { const x = p.areas![s]; return x ? [{ ...circle([x.lon, x.lat], x.radiusM, { steps: 128, units: "meters" }), properties: { side: s, selected: p.areas!.selected === s } }] : []; }) } as GeoJSON.FeatureCollection) : EMPTY,
    "loc-centres": p.areas ? ({ type: "FeatureCollection", features: (["a", "b"] as const).flatMap((s) => { const x = p.areas![s]; return x ? [{ type: "Feature", properties: { side: s, label: x.label === s.toUpperCase() ? s.toUpperCase() : `${s.toUpperCase()} · ${x.label}` }, geometry: { type: "Point", coordinates: [x.lon, x.lat] } }] : []; }) } as GeoJSON.FeatureCollection) : EMPTY,
    "route-line": p.insights?.line ?? EMPTY,
    "route-segments": p.insights?.segments ?? EMPTY,
    "route-waypoints": p.insights?.waypoints ?? EMPTY,
    "route-hits": p.insights?.hits ?? EMPTY,
    density: p.insights?.density ?? EMPTY,
    "density-labels": p.insights?.densityLabels ?? EMPTY,
    "outside-mask": p.insights?.mask ?? EMPTY,
    selection: sel ? ({ type: "Feature", properties: { kind: sel.kind, r: selRadius }, geometry: { type: "Point", coordinates: [sel.lon, sel.lat] } } as GeoJSON.Feature) : EMPTY,
  };
}

/** Adds Signal's sources and layers to whatever basemap is loaded. Called on every style load (theme switch). */
function install(map: MapLibreMap, p: MapViewportProps, t: MapTokens) {
  const d = sourceData(p);
  const glyphs = !!map.getStyle().glyphs;
  map.addSource("scope", { type: "geojson", data: d.scope });
  map.addSource("scan", { type: "geojson", data: d.scan });
  map.addSource("structures", { type: "geojson", data: d.structures, cluster: p.clusterStructures, clusterRadius: 28, clusterMaxZoom: 9, promoteId: "id", attribution: p.attribution.structures ?? undefined });
  map.addSource("cells", {
    type: "geojson", data: d.cells, cluster: true, clusterRadius: 36, clusterMaxZoom: 11,
    clusterProperties: { records: ["+", ["get", "count"]], ...Object.fromEntries(MAJOR_GROUPS.map((g) => [`m_${g.id}`, ["+", ["get", `m_${g.id}`]]])) }, promoteId: "key", attribution: p.attribution.cells ?? undefined,
  });
  map.addSource("selection", { type: "geojson", data: d.selection });
  map.addSource("compare", { type: "geojson", data: d.compare, promoteId: "key", attribution: p.attribution.cells ?? undefined });
  map.addSource("me", { type: "geojson", data: d.me });
  map.addSource("me-accuracy", { type: "geojson", data: d["me-accuracy"] });

  for (const id of INSIGHT_SOURCES) map.addSource(id, { type: "geojson", data: d[id] });
  map.addSource("loc-areas", { type: "geojson", data: d["loc-areas"] });
  map.addSource("loc-centres", { type: "geojson", data: d["loc-centres"] });
  // Location Compare: A solid, B dashed (never colour alone); the lens shows where the translucent fills overlap.
  map.addLayer({ id: "loc-fill", type: "fill", source: "loc-areas", paint: { "fill-color": ["match", ["get", "side"], "a", t["cmp-a"], t["cmp-b"]], "fill-opacity": 0.07 } });
  map.addLayer({ id: "loc-line-a", type: "line", source: "loc-areas", filter: ["==", ["get", "side"], "a"],
    paint: { "line-color": t["cmp-a"], "line-width": ["case", ["get", "selected"], 3.5, 2] } });
  map.addLayer({ id: "loc-line-b", type: "line", source: "loc-areas", filter: ["==", ["get", "side"], "b"],
    paint: { "line-color": t["cmp-b"], "line-width": ["case", ["get", "selected"], 3.5, 2], "line-dasharray": [3, 2] } });
  installInsights(map, p, t);

  if (!map.hasImage("sig-diamond")) map.addImage("sig-diamond", markerImage("diamond", t["map-structure"], t["map-point-ring"]), { pixelRatio: 2 });
  if (!map.hasImage("sig-square")) map.addImage("sig-square", markerImage("square", t["map-facility"], t["map-point-ring"]), { pixelRatio: 2 });
  // Study area: subtle neutral dashed boundary when toggled on or shown contextually.
  map.addLayer({ id: "scope-line", type: "line", source: "scope", paint: { "line-color": t["map-scope"], "line-width": 1, "line-opacity": 0.55, "line-dasharray": [4, 4] } });
  // Selection halo sits under the markers; the ring is drawn on top (see end).
  map.addLayer({ id: "selection-halo", type: "circle", source: "selection",
    paint: { "circle-radius": ["+", ["get", "r"], 9], "circle-color": t["map-cell"], "circle-opacity": 0.16, "circle-blur": 0.15 } });
  map.addLayer({ id: "scan-fill", type: "fill", source: "scan", paint: { "fill-color": t["map-scan"], "fill-opacity": 0.08 } });
  map.addLayer({ id: "scan-line", type: "line", source: "scan", paint: { "line-color": t["map-scan"], "line-width": 1.75 } });

  if (p.clusterStructures) {
    map.addLayer({ id: "structure-clusters", type: "circle", source: "structures", filter: ["has", "point_count"], paint: {
      "circle-color": t["map-structure"], "circle-opacity": 0.85, "circle-stroke-color": t["map-point-ring"],
      "circle-stroke-width": 1, "circle-radius": SQRT_RADIUS("point_count", 7, 0.75),
    } });
    if (glyphs) map.addLayer({ id: "structure-cluster-count", type: "symbol", source: "structures", filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Regular"], "text-size": 10 },
      paint: { "text-color": "#fff" } });
  }
  // Physical structures (OSM): diamonds for towers and masts, hollow squares for facilities (not radio sites).
  map.addLayer({
    id: "structures", type: "symbol", source: "structures", filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["match", ["get", "infrastructureKind"], "telecom_facility", "sig-square", "sig-diamond"],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.7, 13, 1, 16, 1.25],
      "icon-allow-overlap": true, "icon-ignore-placement": true,
    },
  });
  const cellZoom = p.cellMinZoom ? { minzoom: p.cellMinZoom } : {};
  // Spatial clusters of several reported locations: neutral disc + ring.
  map.addLayer({
    id: "cell-clusters", type: "circle", source: "cells", filter: ["has", "point_count"], ...cellZoom,
    paint: {
      "circle-color": t["map-cluster"], "circle-stroke-color": t["map-cluster-ring"], "circle-stroke-width": 1.5,
      "circle-radius": SQRT_RADIUS("records", 11, 0.45),
    },
  });
  // One reported (rounded) coordinate shared by N cell records: accent disc sized by N.
  map.addLayer({
    id: "cell-groups", type: "circle", source: "cells", filter: ["!", ["has", "point_count"]], ...cellZoom,
    paint: {
      "circle-color": t["map-cell"], "circle-stroke-color": t["map-cell-ring"],
      "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 3.5, 2],
      "circle-radius": SQRT_RADIUS("count", 8, 0.8),
    },
  });
  if (glyphs) {
    map.addLayer({ id: "cell-cluster-label", type: "symbol", source: "cells", filter: ["has", "point_count"], ...cellZoom,
      layout: { "text-field": ["to-string", ["get", "records"]], "text-font": FONT, "text-size": 11.5, "text-allow-overlap": true },
      paint: { "text-color": t["map-cluster-ink"] } });
    map.addLayer({ id: "cell-group-label", type: "symbol", source: "cells", filter: ["!", ["has", "point_count"]], ...cellZoom,
      layout: { "text-field": ["to-string", ["get", "count"]], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["sqrt", ["get", "count"]], 1, 10, 15, 12.5], "text-allow-overlap": true },
      paint: { "text-color": t["map-cell-ink"] } });
  }
  // Compare: one marker per reported coordinate; colour AND letter identify A, B or both.
  map.addLayer({ id: "compare-points", type: "circle", source: "compare",
    paint: {
      "circle-radius": SQRT_RADIUS("total", 9, 0.75),
      "circle-color": ["match", ["get", "kind"], "a", t["cmp-a"], "b", t["cmp-b"], t["cmp-shared"]],
      "circle-stroke-color": t["map-cell-ring"],
      "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 3.5, 2],
    } });
  if (glyphs) {
    map.addLayer({ id: "compare-label", type: "symbol", source: "compare",
      layout: { "text-field": ["get", "label"], "text-font": FONT, "text-size": ["match", ["get", "kind"], "shared", 9.5, 11], "text-allow-overlap": true },
      paint: { "text-color": ["match", ["get", "kind"], "a", t["cmp-a-ink"], "b", t["cmp-b-ink"], t["cmp-shared-ink"]] } });
  }
  // The user's position (only ever held in memory).
  map.addLayer({ id: "loc-centre", type: "circle", source: "loc-centres",
    paint: { "circle-radius": 4, "circle-color": t["map-bg"], "circle-stroke-width": 2.5, "circle-stroke-color": ["match", ["get", "side"], "a", t["cmp-a"], t["cmp-b"]] } });
  if (glyphs) {
    map.addLayer({ id: "loc-centre-label", type: "symbol", source: "loc-centres",
      layout: { "text-field": ["get", "label"], "text-font": FONT, "text-size": 12, "text-anchor": "bottom", "text-offset": [0, -0.8], "text-allow-overlap": true },
      paint: { "text-color": ["match", ["get", "side"], "a", t["cmp-a"], t["cmp-b"]], "text-halo-color": t["map-bg"], "text-halo-width": 2 } });
  }
  map.addLayer({ id: "selection-ring", type: "circle", source: "selection",
    paint: { "circle-radius": ["+", ["get", "r"], 5], "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": t["map-selection"], "circle-stroke-width": 2.25 } });
  // The device position sits above every overlay (routes, areas, density): accuracy ring, white disc, cobalt dot.
  map.addLayer({ id: "me-accuracy-fill", type: "fill", source: "me-accuracy", paint: { "fill-color": t["map-me"], "fill-opacity": 0.14 } });
  map.addLayer({ id: "me-accuracy-line", type: "line", source: "me-accuracy", paint: { "line-color": t["map-me"], "line-opacity": 0.8, "line-width": 1.5, "line-dasharray": [2, 2] } });
  if (!map.hasImage("sig-heading")) map.addImage("sig-heading", headingImage(t["map-me"]), { pixelRatio: 2 });
  map.addLayer({ id: "me-heading", type: "symbol", source: "me", filter: ["==", ["get", "hasHeading"], true],
    layout: { "icon-image": "sig-heading", "icon-rotate": ["get", "heading"], "icon-rotation-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true } });
  // Soft drop shadow + thick white ring set the device apart from cobalt record markers, even without labels.
  // The dot and its "You are here" label are a DOM marker (see MapViewport): always on top and legible even
  // while the basemap is paused, when the local style has no font glyphs.
}

/** A soft wedge pointing up (north before rotation): shown only when the browser reports a heading while moving. */
function headingImage(colour: string, size = 64): { width: number; height: number; data: Uint8ClampedArray } {
  const c = document.createElement("canvas"); c.width = size; c.height = size;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(size / 2, size / 2, size / 2, 0);
  grad.addColorStop(0, colour); grad.addColorStop(1, "rgba(0,0,0,0)");
  g.globalAlpha = 0.55; g.fillStyle = grad;
  g.beginPath(); g.moveTo(size / 2, size / 2); g.arc(size / 2, size / 2, size / 2, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); g.closePath(); g.fill();
  const img = g.getImageData(0, 0, size, size);
  return { width: size, height: size, data: img.data };
}

/**
 * Insights layers. Corridor and density fills go beneath the basemap's roads and labels so the street
 * network stays readable; the path, waypoints and counted markers sit on top of everything.
 */
function installInsights(map: MapLibreMap, p: MapViewportProps, t: MapTokens) {
  const firstRoad = map.getStyle().layers.find((l) => l.type === "line" && /road|highway|transport|tunnel|bridge/.test(l.id))?.id;
  const hw = p.insights?.halfWidthM ?? 1000, lat = p.insights?.lat ?? 12.8;
  // Dim outside the loaded data: darken a light basemap, mute a dark one.
  const darkBase = parseInt((t["map-bg"].replace("#", "") || "fff").slice(0, 2), 16) < 0x80;
  map.addLayer({ id: "outside-mask", type: "fill", source: "outside-mask",
    paint: { "fill-color": darkBase ? t["map-bg"] : t["map-facility"], "fill-opacity": darkBase ? 0.55 : 0.16 } }, firstRoad);
  // Corridor: an exact ground-distance band (round caps and joins = the geodesic buffer at this scale). Opaque by design.
  map.addLayer({ id: "corridor-edge", type: "line", source: "route-line", layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": mix(t["map-bg"], t["map-scan"], 0.5), "line-width": metresToPixels(2 * hw, lat, 3) as number } }, firstRoad);
  map.addLayer({ id: "corridor-fill", type: "line", source: "route-line", layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": mix(t["map-bg"], t["map-scan"], 0.075), "line-width": metresToPixels(2 * hw, lat) as number } }, firstRoad);
  map.addLayer({ id: "density-fill", type: "fill", source: "density",
    paint: { "fill-color": t["map-cell"], "fill-opacity": ["match", ["get", "bin"], 1, 0.14, 2, 0.3, 3, 0.46, 4, 0.64, 0.02] } }, firstRoad);
  map.addLayer({ id: "density-line", type: "line", source: "density", filter: ["!=", ["get", "coverage"], "partial"],
    paint: { "line-color": t["map-scan"], "line-opacity": 0.45, "line-width": 1 } });
  map.addLayer({ id: "density-line-partial", type: "line", source: "density", filter: ["==", ["get", "coverage"], "partial"],
    paint: { "line-color": t["map-scan"], "line-opacity": 0.6, "line-width": 1, "line-dasharray": [3, 2] } });
  map.addLayer({ id: "density-selected", type: "line", source: "density", filter: ["==", ["get", "selected"], true],
    paint: { "line-color": t["map-selection"], "line-width": 2.5 } });
  if (map.getStyle().glyphs) {
    map.addLayer({ id: "density-label", type: "symbol", source: "density-labels",
      layout: { "text-field": ["get", "label"], "text-font": FONT, "text-size": 11, "text-allow-overlap": false },
      paint: { "text-color": t["map-selection"], "text-halo-color": t["map-bg"], "text-halo-width": 1.4 } });
  }
  // Path: drawn per analysis segment. Line style encodes dataset availability (solid / dashed / dotted), not only colour.
  map.addLayer({ id: "route-draft", type: "line", source: "route-line", filter: ["==", ["literal", !!p.insights?.segments?.features.length], false],
    layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": t["map-scan"], "line-width": 2.5, "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: "route-selected", type: "line", source: "route-segments", filter: ["==", ["get", "selected"], true],
    layout: { "line-cap": "round" }, paint: { "line-color": t["map-selection"], "line-width": 9, "line-opacity": 0.9 } });
  map.addLayer({ id: "route-inside", type: "line", source: "route-segments", filter: ["==", ["get", "availability"], "inside"],
    layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": t["map-scan"], "line-width": 3.5 } });
  map.addLayer({ id: "route-partial", type: "line", source: "route-segments", filter: ["==", ["get", "availability"], "partial"],
    layout: { "line-join": "round" }, paint: { "line-color": t["map-scan"], "line-width": 3.5, "line-dasharray": [2.2, 1.2] } });
  map.addLayer({ id: "route-outside", type: "line", source: "route-segments", filter: ["==", ["get", "availability"], "outside"],
    layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": t["map-facility"], "line-width": 3, "line-dasharray": [0.1, 1.8] } });
  map.addLayer({ id: "route-seg-hit", type: "line", source: "route-segments", paint: { "line-color": "#000", "line-opacity": 0, "line-width": 18 } });
  // Counted reported coordinates (real positions, sized by √records like Explore).
  map.addLayer({ id: "route-hits", type: "circle", source: "route-hits",
    paint: { "circle-color": t["map-cell"], "circle-stroke-color": ["case", ["get", "selected"], t["map-selection"], t["map-cell-ring"]],
      "circle-stroke-width": ["case", ["get", "selected"], 3, 2], "circle-radius": SQRT_RADIUS("count", 7, 0.7) } });
  if (map.getStyle().glyphs) {
    map.addLayer({ id: "route-seg-label", type: "symbol", source: "route-segments", minzoom: 12.5,
      layout: { "symbol-placement": "line-center", "text-field": ["get", "label"], "text-font": FONT, "text-size": 10.5, "text-offset": [0, -1.1] },
      paint: { "text-color": t["map-selection"], "text-halo-color": t["map-bg"], "text-halo-width": 1.6 } });
  }
  map.addLayer({ id: "route-waypoints", type: "circle", source: "route-waypoints",
    paint: {
      "circle-radius": ["match", ["get", "role"], "mid", 5, 8],
      "circle-color": ["match", ["get", "role"], "end", t["map-selection"], "mid", "rgba(0,0,0,0)", t["map-bg"]],
      "circle-stroke-color": ["match", ["get", "role"], "end", t["map-bg"], t["map-scan"]],
      "circle-stroke-width": ["match", ["get", "role"], "mid", 2, 3],
    } });
  if (map.getStyle().glyphs) {
    map.addLayer({ id: "route-waypoint-label", type: "symbol", source: "route-waypoints", filter: ["!=", ["get", "label"], ""],
      layout: { "text-field": ["get", "label"], "text-font": FONT, "text-size": 11.5, "text-anchor": "left", "text-offset": [1.1, 0], "text-allow-overlap": true },
      paint: { "text-color": t["map-selection"], "text-halo-color": t["map-bg"], "text-halo-width": 1.8 } });
    // Record counts stay readable even where a waypoint sits on a reported coordinate.
    map.addLayer({ id: "route-hits-label", type: "symbol", source: "route-hits",
      layout: { "text-field": ["to-string", ["get", "count"]], "text-font": FONT, "text-size": 10.5, "text-allow-overlap": true }, paint: { "text-color": t["map-cell-ink"] } });
  }
}

/** Corridor width depends on the half-width and latitude; update without re-installing layers. */
function updateCorridor(map: MapLibreMap, p: MapViewportProps) {
  if (!map.getLayer("corridor-fill")) return;
  const hw = p.insights?.halfWidthM ?? 1000, lat = p.insights?.lat ?? 12.8;
  map.setPaintProperty("corridor-edge", "line-width", metresToPixels(2 * hw, lat, 3) as never);
  map.setPaintProperty("corridor-fill", "line-width", metresToPixels(2 * hw, lat) as never);
  map.setFilter("route-draft", ["==", ["literal", !!p.insights?.segments?.features.length], false]);
}

const credits = (a: { cells: string | null; structures: string | null }) => [a.structures, a.cells].filter((x): x is string => !!x);

export default function MapViewport(props: MapViewportProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const latest = useRef(props);
  useEffect(() => { latest.current = props; });

  const styleRequest = useRef<AbortController | null>(null);
  /** Fetches the basemap style ourselves so a provider failure never leaves MapLibre half-loaded. */
  const applied = useRef<string | null>(null);
  const loadBasemap = useRef(async (map: MapLibreMap, theme: ResolvedTheme) => {
    const key = `${latest.current.privateCamera.current ? "local" : "online"}:${theme}`;
    if (applied.current === key) return; // already showing (or loading) this basemap
    applied.current = key;
    styleRequest.current?.abort();
    const req = new AbortController();
    styleRequest.current = req;
    if (latest.current.privateCamera.current) {
      registerLocalProtocol(); // lazily: only once the offline map is first needed
      // Private: the offline regional pack (one whole-file download from this origin), never the online provider.
      // The switch is synchronous when the pack is loaded, so it happens before any camera move that follows.
      const ready = loadedPack();
      if (ready) { map.setStyle(tuneBasemap(ready.styles[theme], readMapTokens(), theme), { diff: false }); latest.current.onLocalBasemap?.("ready"); return; }
      map.setStyle(fallbackStyle(readMapTokens()), { diff: false });
      latest.current.onLocalBasemap?.("loading");
      const pack = await loadPack();
      if (req.signal.aborted || mapRef.current !== map || !latest.current.privateCamera.current) return;
      if (pack) { map.setStyle(tuneBasemap(pack.styles[theme], readMapTokens(), theme), { diff: false }); latest.current.onLocalBasemap?.("ready"); }
      else { applied.current = null; latest.current.onLocalBasemap?.("failed"); } // a retry may load it
      return;
    }
    let style: StyleSpecification | null = null;
    try {
      const res = await fetch(BASEMAPS[theme], { credentials: "omit", signal: AbortSignal.any([req.signal, AbortSignal.timeout(15_000)]) });
      if (res.ok) style = (await res.json()) as StyleSpecification;
    } catch { /* handled below */ }
    if (req.signal.aborted || mapRef.current !== map || latest.current.privateCamera.current) return;
    if (style) map.setStyle(tuneBasemap(style, readMapTokens(), theme), { diff: false });
    else {
      latest.current.onBasemapFailed();
      map.setStyle(fallbackStyle(readMapTokens()), { diff: false });
    }
  });

  const attribControl = useRef<AttributionControl | null>(null);
  // Create the map once on a token-coloured canvas (data is visible immediately), then load the basemap.
  useEffect(() => {
    if (!container.current) return;
    if (!webglAvailable()) { latest.current.onUnavailable("This browser or device can’t create a WebGL context, which the map needs."); return; }
    setWorkerUrl(WORKER_URL);
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
      container: container.current,
      style: fallbackStyle(readMapTokens()),
      center: latest.current.initialView.center, zoom: latest.current.initialView.zoom,
      attributionControl: false, // added below with the dataset credits, which arrive after the map is created
      dragRotate: false, pitchWithRotate: false,
      });
    } catch (e) {
      latest.current.onUnavailable(`The map couldn’t start: ${(e as Error).message}`);
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.getCanvas().addEventListener("webglcontextlost", () => latest.current.onUnavailable("The map’s graphics context was lost."));
    map.on("moveend", () => { const c = map.getCenter(); latest.current.onMove({ lat: c.lat, lon: c.lng, zoom: map.getZoom() }); });
    mapRef.current = map;
    attribControl.current = new AttributionControl({ compact: false, customAttribution: credits(latest.current.attribution) });
    map.addControl(attribControl.current);
    map.on("style.load", () => install(map, latest.current, readMapTokens()));
    map.on("error", (e) => console.warn("map error", e.error?.message));
    // Waypoint dragging: only the overlay moves while dragging; the analysis is recomputed once, on release.
    let drag: number | null = null;
    let suppressClick = false;
    const dragTo = (lng: number, lat: number) => {
      const p = latest.current.insights;
      const wp = p?.waypoints as GeoJSON.FeatureCollection<GeoJSON.Point> | undefined;
      if (drag === null || !wp) return;
      const features = wp.features.map((f, i) => (i === drag ? { ...f, geometry: { type: "Point" as const, coordinates: [lng, lat] } } : f));
      (map.getSource("route-waypoints") as GeoJSONSource).setData({ ...wp, features });
      (map.getSource("route-line") as GeoJSONSource).setData({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: features.map((f) => f.geometry.coordinates) } }] });
    };
    const startDrag = (e: MapMouseEvent & { features?: GeoJSON.Feature[] }) => {
      if (latest.current.mode !== "insights" || latest.current.insights?.kind !== "route") return;
      const f = e.features?.[0];
      if (!f) return;
      e.preventDefault();
      drag = Number(f.properties?.index);
      map.dragPan.disable();
      map.getCanvas().style.cursor = "grabbing";
    };
    const endDrag = (e: MapMouseEvent) => {
      if (drag === null) return;
      const i = drag; drag = null; suppressClick = true;
      map.dragPan.enable();
      map.getCanvas().style.cursor = "";
      latest.current.onMoveWaypoint(i, { lat: e.lngLat.lat, lon: e.lngLat.lng });
      setTimeout(() => { suppressClick = false; }, 0);
    };
    map.on("mousedown", "route-waypoints", startDrag);
    map.on("touchstart", "route-waypoints", startDrag as never);
    map.on("mousemove", (e) => { if (drag !== null) dragTo(e.lngLat.lng, e.lngLat.lat); });
    map.on("touchmove", (e) => { if (drag !== null) dragTo(e.lngLat.lng, e.lngLat.lat); });
    map.on("mouseup", endDrag);
    map.on("touchend", endDrag as never);

    map.on("click", (e: MapMouseEvent) => {
      const layers = INTERACTIVE.filter((l) => map.getLayer(l));
      const f = map.queryRenderedFeatures(e.point, { layers })[0];
      const p = latest.current;
      // Placing a Location Compare area takes precedence over selecting markers.
      if (p.mode === "compare" && p.pickMode) return p.onPick({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      if (f?.layer.id === "cell-clusters" || f?.layer.id === "structure-clusters") {
        (map.getSource(f.source) as GeoJSONSource).getClusterExpansionZoom(f.properties.cluster_id as number)
          .then((z) => map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: z + 0.25, duration: 320 }));
        return;
      }
      if (f?.layer.id === "cell-groups") return p.onSelectGroup(f.properties.key as string);
      if (f?.layer.id === "structures") return p.onSelectRecord(f.properties.id as string);
      if (f?.layer.id === "compare-points") return p.onSelectCompare(f.properties.key as string);
      if (p.mode === "insights" && p.insights) {
        if (suppressClick) { suppressClick = false; return; }
        if (f?.layer.id === "route-waypoints") return;
        if (p.insights.kind === "density") { if (f?.layer.id === "density-fill") p.onInsight({ kind: "cell", id: f.properties.id as string }); return; }
        if (p.insights.editing) return p.onInsight({ kind: "map", lat: e.lngLat.lat, lon: e.lngLat.lng });
        if (f?.layer.id === "route-seg-hit" || f?.layer.id === "route-hits") return p.onInsight({ kind: "segment", index: Number(f.properties.index ?? f.properties.segment) });
        return;
      }
      if (p.pickMode) p.onPick({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });
    // Hover feedback: thicker marker stroke via feature-state (cells keyed by coordinate, structures by id).
    let hovered: { source: string; id: string | number } | null = null;
    const clearHover = () => { if (hovered && map.getSource(hovered.source)) map.setFeatureState(hovered, { hover: false }); hovered = null; };
    for (const l of INTERACTIVE) {
      map.on("mousemove", l, (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f || f.id === undefined || (l === "cell-clusters" || l === "structure-clusters")) { clearHover(); return; }
        if (hovered?.id === f.id) return;
        clearHover();
        hovered = { source: f.source, id: f.id };
        map.setFeatureState(hovered, { hover: true });
      });
      map.on("mouseleave", l, () => { clearHover(); map.getCanvas().style.cursor = latest.current.pickMode || latest.current.insights?.editing ? "crosshair" : ""; });
    }
    latest.current.onReady(map, () => { void loadBasemap.current(map, latest.current.theme); });
    return () => { styleRequest.current?.abort(); applied.current = null; map.remove(); mapRef.current = null; };
  }, []);

  // Dataset credits as custom attribution: shown whenever the data is, independent of when sources were installed
  // (a source installed before the manifest loaded would otherwise never carry its credit).
  const { cells: cellsCredit, structures: structuresCredit } = props.attribution;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (attribControl.current) map.removeControl(attribControl.current);
    attribControl.current = new AttributionControl({ compact: false, customAttribution: credits({ cells: cellsCredit, structures: structuresCredit }) });
    map.addControl(attribControl.current);
  }, [cellsCredit, structuresCredit]);

  // Theme switch: swap only the basemap (layers are re-installed on style.load); camera, filters and selection are untouched.
  useEffect(() => {
    const map = mapRef.current;
    if (map) void loadBasemap.current(map, props.theme);
  }, [props.theme, props.basemapPrivate]);

  // Push data changes.
  const { cellGroups, structures, visible, scopeBbox, scan, selection, pickMode, mode, compareLocations, me, insights, areas } = props;

  // ---- "You are here": a DOM marker (dot, white ring, label). Local only; no request is made for it.
  const meMarker = useRef<Marker | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!me) { meMarker.current?.remove(); meMarker.current = null; return; }
    if (!meMarker.current) {
      const el = document.createElement("div");
      el.className = "me-marker"; el.dataset.testid = "me-marker";
      el.setAttribute("role", "img"); el.setAttribute("aria-label", "You are here");
      el.innerHTML = '<span class="me-label">You are here</span><span class="me-pin"></span>';
      meMarker.current = new Marker({ element: el, anchor: "center" }).setLngLat([me.lon, me.lat]).addTo(map);
    } else meMarker.current.setLngLat([me.lon, me.lat]);
  }, [me]);
  useEffect(() => () => { meMarker.current?.remove(); meMarker.current = null; }, []);

  // ---- Operator labels beside reported coordinates (Explore, zoom ≥ 10). DOM, so they render without glyphs.
  const labels = useRef(new Map<string, Marker>());
  // Reads only refs (map, latest props, label cache), so one stable function serves every render.
  const refreshLabels = useRef(() => {
    const map = mapRef.current;
    if (!map) return;
    const p = latest.current;
    const z = map.getZoom();
    const want = new Set<string>();
    if (p.mode === "explore" && p.visible.cells && z >= Math.max(10, p.cellMinZoom ?? 0) && map.getSource("cells")) {
      const bounds = map.getBounds();
      const highZoom = z >= 13.5;
      const medZoom = z >= 12;
      const seen = new Set<string>();
      type Cand = {
        key: string; isCluster: boolean; lon: number; lat: number;
        parts: [MajorGroup, number][]; total: number;
        isSelected: boolean; matchesFilter: boolean; showFull: boolean;
      };
      const candidates: Cand[] = [];
      for (const f of map.querySourceFeatures("cells")) {
        const props = f.properties as Record<string, unknown>;
        const isCluster = props.cluster === true || props.point_count !== undefined;
        const key = isCluster ? `cluster-${props.cluster_id}` : String(props.key);
        if (seen.has(key)) continue; // a feature can appear in several tiles
        seen.add(key);
        const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
        if (!bounds.contains([lon, lat])) continue;
        const parts = MAJOR_GROUPS.map((g) => [g.id, Number(props[`m_${g.id}`] ?? 0)] as [MajorGroup, number]).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]);
        if (!parts.length) continue;
        const total = parts.reduce((s2, [, n]) => s2 + n, 0);
        const isSelected = !isCluster && p.selection?.kind === "group" && p.selection.key === key;
        const matchesFilter = !!p.markerGroup && parts.some(([m]) => m === p.markerGroup);
        candidates.push({ key, isCluster, lon, lat, parts, total, isSelected, matchesFilter, showFull: highZoom && !isCluster });
      }
      // Priority: selected group -> filtered operator -> non-cluster at med/high zoom -> larger record count
      candidates.sort((a, b) =>
        Number(b.isSelected) - Number(a.isSelected) ||
        Number(b.matchesFilter) - Number(a.matchesFilter) ||
        (medZoom ? Number(a.isCluster) - Number(b.isCluster) : 0) ||
        b.total - a.total
      );

      // Measure container and UI exclusion boxes once per pass (no per-marker reflow)
      const cRect = container.current?.getBoundingClientRect();
      const vw = cRect?.width ?? 1024;
      const vh = cRect?.height ?? 768;
      type Box = { x1: number; y1: number; x2: number; y2: number };
      const occupied: Box[] = [];
      const padBox = (b: Box, gap: number): Box => ({ x1: b.x1 - gap, y1: b.y1 - gap, x2: b.x2 + gap, y2: b.y2 + gap });
      const hits = (a: Box, b: Box) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
      if (cRect && container.current) {
        for (const sel of ['[data-testid="me-marker"]', ".map-locbar", ".map-controls", ".maplibregl-ctrl-attrib"]) {
          const el = (container.current.parentElement ?? container.current).querySelector(sel);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) occupied.push(padBox({ x1: r.left - cRect.left, y1: r.top - cRect.top, x2: r.right - cRect.left, y2: r.bottom - cRect.top }, 6));
        }
      }
      if (p.me) {
        const mp = map.project([p.me.lon, p.me.lat]);
        occupied.push({ x1: mp.x - 48, y1: mp.y - 46, x2: mp.x + 48, y2: mp.y + 22 });
      }

      const gap = highZoom ? 3 : medZoom ? 6 : 12;
      const maxLowZoom = vw < 520 ? 4 : 6;
      let placedCount = 0;

      for (const c of candidates) {
        if (!medZoom && !c.isSelected && !c.matchesFilter && placedCount >= maxLowZoom) continue;
        const pt = map.project([c.lon, c.lat]);
        const r = c.isCluster ? Math.min(20, 11 + (Math.sqrt(Math.max(1, c.total)) - 1) * 0.45) : groupRadius(c.total);
        const estW = c.showFull ? Math.min(132, 36 + Math.min(c.parts.length, 2) * 38) : medZoom ? 68 : 54;
        const estH = c.showFull ? 24 : 21;
        const box: Box = c.showFull
          ? { x1: pt.x + r + 5, y1: pt.y - estH / 2, x2: pt.x + r + 5 + estW, y2: pt.y + estH / 2 }
          : { x1: pt.x - estW / 2, y1: pt.y + r + 3, x2: pt.x + estW / 2, y2: pt.y + r + 3 + estH };
        if (box.x1 < 8 || box.y1 < 8 || box.x2 > vw - 8 || box.y2 > vh - 8) continue;
        if (!c.isSelected && occupied.some((o) => hits(padBox(box, gap), o))) continue;
        occupied.push(box);
        placedCount++;

        const id = `${c.key}|${c.showFull ? "f" : medZoom ? "m" : "c"}|${c.isSelected ? 1 : 0}|${c.parts.map(([m, n]) => `${m}${n}`).join(",")}`;
        want.add(id);
        if (labels.current.has(id)) continue;
        const name = (m: MajorGroup) => MAJOR_GROUPS.find((x) => x.id === m)!.short;
        const el = document.createElement("button");
        el.type = "button"; el.tabIndex = -1; el.setAttribute("aria-hidden", "true");
        el.className = `op-label ${c.showFull ? "op-label--full" : "op-label--compact"}${c.isSelected ? " op-label--selected" : ""}`;
        el.dataset.testid = "op-label";
        el.dataset.key = c.isCluster ? "" : c.key; el.dataset.cluster = String(c.isCluster); el.dataset.mixed = String(c.parts.length > 1);
        const bar = `<span class="op-bar">${c.parts.map(([m, n]) => `<i class="op-seg op--${m}" style="flex-grow:${n}"></i>`).join("")}</span>`;
        const text = c.showFull
          ? c.parts.slice(0, 2).map(([m, n]) => `<b class="op-name op--${m}">${name(m)}</b> ${n}`).join(" · ") + (c.parts.length > 2 ? ` <span class="op-more">+${c.parts.length - 2}</span>` : "")
          : medZoom
            ? `<b class="op-name op--${c.parts[0][0]}">${name(c.parts[0][0])}</b> ${c.parts[0][1]}${c.parts.length > 1 ? `<span class="op-more">+${c.parts.length - 1}</span>` : ""}`
            : `<b class="op-name op--${c.parts[0][0]}">${name(c.parts[0][0])}</b>${c.parts.length > 1 ? `<span class="op-more">+${c.parts.length - 1}</span>` : ""}`;
        el.innerHTML = `${bar}<span class="op-text">${text}</span>`;
        if (!c.isCluster) el.addEventListener("click", (e) => { e.stopPropagation(); latest.current.onSelectGroup(c.key); });
        else el.style.pointerEvents = "none";
        const m = c.showFull
          ? new Marker({ element: el, anchor: "left", offset: [r + 5, 0] })
          : new Marker({ element: el, anchor: "top", offset: [0, r + 3] });
        labels.current.set(id, m.setLngLat([c.lon, c.lat]).addTo(map));
      }
    }
    for (const [id, m] of labels.current) if (!want.has(id)) { m.remove(); labels.current.delete(id); }
  });
  useEffect(() => { refreshLabels.current(); }, [cellGroups, mode, visible, selection, props.markerGroup, me]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const run = () => refreshLabels.current();
    const cache = labels.current;
    const onData = (e: { sourceId?: string; isSourceLoaded?: boolean }) => { if (e.sourceId === "cells" && e.isSourceLoaded) run(); };
    map.on("moveend", run);
    map.on("sourcedata", onData);
    map.on("idle", run); // safety net: the last refresh always sees the settled data (a filter can land after "sourcedata")
    return () => { map.off("moveend", run); map.off("sourcedata", onData); map.off("idle", run); for (const m of cache.values()) m.remove(); cache.clear(); };
  }, []);

  // ---- Filtered operator: tint record markers in that operator's colour (all of them belong to it).
  const { markerGroup } = props;
  useEffect(() => {
    const map = mapRef.current;
    const apply = () => {
      if (!map?.getLayer("cell-groups")) return;
      const colour = markerGroup ? getComputedStyle(document.documentElement).getPropertyValue(`--op-${markerGroup}`).trim() : "";
      map.setPaintProperty("cell-groups", "circle-color", colour || readMapTokens()["map-cell"]);
    };
    apply();
    map?.on("style.load", apply);
    return () => { map?.off("style.load", apply); };
  }, [markerGroup]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("cells")) return;
    const d = sourceData(latest.current);
    for (const [id, data] of Object.entries(d)) (map.getSource(id) as GeoJSONSource | undefined)?.setData(data as GeoJSON.GeoJSON);
    updateCorridor(map, latest.current);
  }, [cellGroups, structures, visible, scopeBbox, scan, selection, mode, compareLocations, me, insights, areas]);

  const editing = !!insights?.editing && mode === "insights";
  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = pickMode || editing ? "crosshair" : "";
  }, [pickMode, editing]);

  return <div ref={container} className="map-canvas" data-testid="map" aria-label="Map of recorded cellular infrastructure" role="region" />;
}
