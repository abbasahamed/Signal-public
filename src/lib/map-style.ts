import type { StyleSpecification } from "maplibre-gl";
import type { ResolvedTheme } from "./theme";

export const BASEMAPS: Record<ResolvedTheme, string> = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

const TOKENS = [
  "map-bg", "map-water", "map-major-road", "map-cell", "map-cell-ink", "map-cell-ring", "map-cluster", "map-cluster-ink", "map-cluster-ring",
  "map-structure", "map-facility", "map-point-ring", "map-scope", "map-scan", "map-selection",
  "cmp-a", "cmp-a-ink", "cmp-b", "cmp-b-ink", "cmp-shared", "cmp-shared-ink", "map-me",
] as const;
export type MapTokens = Record<(typeof TOKENS)[number], string>;

/** Reads map colours from the CSS design tokens on <html>, so the map and UI share one palette. */
export function readMapTokens(): MapTokens {
  const cs = getComputedStyle(document.documentElement);
  return Object.fromEntries(TOKENS.map((t) => [t, cs.getPropertyValue(`--${t}`).trim()])) as MapTokens;
}

/**
 * Cartography palette (Phase 03.1). The OpenFreeMap styles are re-coloured layer by layer so roads and
 * place names stay legible: graphite (dark) and porcelain (light). Data overlays keep the CSS tokens.
 */
type Palette = {
  land: string; residential: string; park: string; wood: string; building: string; water: string; waterway: string;
  minor: string; path: string; majorCasing: string; majorInner: string; motorwayCasing: string; motorwayInner: string; rail: string;
  boundary: string; label: string; labelStrong: string; roadLabel: string; waterLabel: string; halo: string;
};
export const CARTOGRAPHY: Record<ResolvedTheme, Palette> = {
  dark: {
    land: "#15181C", residential: "#191C21", park: "#17201B", wood: "#17201B", building: "#1E2227", water: "#1C2836", waterway: "#22324A",
    minor: "#2B3139", path: "#232830", majorCasing: "#2B3139", majorInner: "#3A424C", motorwayCasing: "#323944", motorwayInner: "#4A5361", rail: "#2E343C",
    boundary: "#3A414A", label: "#A8B0BA", labelStrong: "#D5DAE0", roadLabel: "#7D8691", waterLabel: "#6F8AAA", halo: "#121417",
  },
  light: {
    land: "#E9EBEE", residential: "#E4E7EA", park: "#D8E3D3", wood: "#D3DECF", building: "#DCDFE4", water: "#BCD0E2", waterway: "#A9C2D9",
    minor: "#FFFFFF", path: "#F4F5F7", majorCasing: "#C3C9D1", majorInner: "#FFFFFF", motorwayCasing: "#B4BBC5", motorwayInner: "#FFFFFF", rail: "#C2C8D0",
    boundary: "#A7AEB8", label: "#3B424B", labelStrong: "#15171B", roadLabel: "#5B626C", waterLabel: "#3F6189", halo: "#F3F4F6",
  },
};

function lineColour(id: string, p: Palette): string | null {
  if (/casing/.test(id)) return /motorway/.test(id) ? p.motorwayCasing : p.majorCasing;
  if (/motorway/.test(id)) return /subtle/.test(id) ? p.majorCasing : p.motorwayInner;
  if (/major|trunk|primary/.test(id)) return /subtle/.test(id) ? p.majorCasing : p.majorInner;
  if (/minor/.test(id)) return p.minor;
  if (/path|pier/.test(id)) return p.path;
  if (/rail/.test(id)) return /dashline/.test(id) ? p.land : p.rail;
  if (/boundary/.test(id)) return p.boundary;
  if (/waterway/.test(id)) return p.waterway;
  if (/runway|taxiway/.test(id)) return p.majorCasing;
  return null;
}

/** Recolours the basemap into Signal's cartography so data overlays carry the weight without losing roads and names. */
export function tuneBasemap(style: StyleSpecification, t: MapTokens, theme: ResolvedTheme = "light"): StyleSpecification {
  const p = CARTOGRAPHY[theme];
  const layers = style.layers.map((l) => {
    const paint = { ...(l.paint as Record<string, unknown>) };
    if (l.type === "background") paint["background-color"] = p.land;
    else if (l.type === "fill") {
      paint["fill-color"] = /water/.test(l.id) ? p.water : /park/.test(l.id) ? p.park : /wood|glacier|ice/.test(l.id) ? p.wood
        : /residential/.test(l.id) ? p.residential : /building/.test(l.id) ? p.building : /aeroway|pier/.test(l.id) ? p.residential : paint["fill-color"];
    } else if (l.type === "line") {
      const c = lineColour(l.id, p);
      if (c) paint["line-color"] = c;
    } else if (l.type === "symbol" && paint["text-color"] !== undefined) {
      const strong = /city|town|label_country|place_city|state/.test(l.id);
      paint["text-color"] = /water/.test(l.id) ? p.waterLabel : /highway|road/.test(l.id) ? p.roadLabel : strong ? p.labelStrong : p.label;
      paint["text-halo-color"] = p.halo;
      paint["text-halo-width"] = 1.4;
      if (/^poi/.test(l.id)) { paint["text-opacity"] = 0.65; paint["icon-opacity"] = 0.65; }
    }
    return { ...l, paint } as typeof l;
  });
  void t;
  return { ...style, layers } as StyleSpecification;
}

/** Used when the basemap provider cannot be reached: data stays usable on a token-coloured canvas. */
export function fallbackStyle(t: MapTokens): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": t["map-bg"] } }] };
}

/** Square RGBA images for MapLibre icons: a filled diamond (towers and masts) and a hollow square (facilities). */
export function markerImage(kind: "diamond" | "square", fill: string, stroke: string, size = 28): { width: number; height: number; data: Uint8ClampedArray } {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const m = size / 2;
  g.lineJoin = "round";
  if (kind === "diamond") {
    const r = size * 0.36;
    g.beginPath(); g.moveTo(m, m - r); g.lineTo(m + r, m); g.lineTo(m, m + r); g.lineTo(m - r, m); g.closePath();
    g.fillStyle = fill; g.fill(); g.lineWidth = size * 0.09; g.strokeStyle = stroke; g.stroke();
  } else {
    const r = size * 0.24;
    g.fillStyle = stroke; g.fillRect(m - r - 2, m - r - 2, 2 * r + 4, 2 * r + 4);
    g.lineWidth = size * 0.11; g.strokeStyle = fill; g.strokeRect(m - r, m - r, 2 * r, 2 * r);
  }
  return { width: size, height: size, data: g.getImageData(0, 0, size, size).data };
}
