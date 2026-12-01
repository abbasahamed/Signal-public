/**
 * Offline regional basemap (Phase 08.4.3). Used while the map follows a device position, so the map keeps its
 * streets and place names without sending device-derived tile requests to any server.
 *
 * The pack (public/basemap/region.pack, built by scripts/build-basemap-pack.mjs) is downloaded whole, once, from
 * Signal's own origin. Nothing about where the map is looking is in that request. Tiles, glyphs and sprites are then
 * served from memory through the `signal-local://` protocol.
 *
 * Format: "SGB1", uint32 LE header length, JSON header ({ styles, index: { key: [offset, length] }, coverage }),
 * then gzipped entries. Keys: t/{z}/{x}/{y}, f/{fontstack}/{range}, s/sprite[.json|.png|@2x.json|@2x.png].
 */
import { addProtocol, type StyleSpecification } from "maplibre-gl";
import type { ResolvedTheme } from "./theme";

export const PACK_URL = "/basemap/region.pack";
export const LOCAL_SCHEME = "signal-local";

export interface PackCoverage { zooms: number[]; bbox: [number, number, number, number] }
export interface LocalPack {
  styles: Record<ResolvedTheme, StyleSpecification>;
  coverage: PackCoverage[];
  index: Record<string, [number, number]>;
  bytes: Uint8Array;
}

/** Parses a pack. Throws on anything malformed (wrong magic, bad header, entries outside the file). */
export function parsePack(buf: ArrayBuffer): LocalPack {
  const view = new DataView(buf);
  if (buf.byteLength < 8 || new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== "SGB1") throw new Error("Not a basemap pack");
  const len = view.getUint32(4, true);
  if (8 + len > buf.byteLength) throw new Error("Truncated basemap pack");
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, len))) as Omit<LocalPack, "bytes">;
  const bytes = new Uint8Array(buf, 8 + len);
  for (const [o, l] of Object.values(header.index)) if (o < 0 || l < 0 || o + l > bytes.length) throw new Error("Corrupt basemap pack index");
  if (!header.styles?.light || !header.styles?.dark) throw new Error("Basemap pack has no styles");
  return { styles: header.styles, coverage: header.coverage ?? [], index: header.index, bytes };
}

let pack: LocalPack | null = null;
let pending: Promise<LocalPack | null> | null = null;

/** The pack if it has already loaded (synchronous: lets the style switch happen before any camera move). */
export const loadedPack = () => pack;

/** Downloads the whole pack once. Resolves to null on failure (the caller falls back to a plain canvas). */
export function loadPack(): Promise<LocalPack | null> {
  if (pack) return Promise.resolve(pack);
  // same-origin: protected previews authenticate with a cookie; "omit" was redirected to the SSO login (Phase 08.4.4).
  pending ??= fetch(PACK_URL, { credentials: "same-origin" })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pack = parsePack(await res.arrayBuffer());
      return pack;
    })
    .catch(() => { pending = null; return null; });
  return pending;
}

async function entry(p: LocalPack, key: string): Promise<ArrayBuffer | null> {
  const e = p.index[key];
  if (!e) return null;
  const gz = p.bytes.slice(e[0], e[0] + e[1]);
  return new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

let registered = false;
/** Registers `signal-local://` with MapLibre once. Missing tiles are empty (outside the packed area). */
export function registerLocalProtocol() {
  if (registered || typeof window === "undefined") return;
  registered = true;
  addProtocol(LOCAL_SCHEME, async (params) => {
    const p = await loadPack();
    if (!p) throw new Error("Offline basemap unavailable");
    const key = decodeURIComponent(params.url.slice(LOCAL_SCHEME.length + 3));
    const data = await entry(p, key);
    if (params.type === "json") {
      if (!data) throw new Error(`Missing ${key}`);
      return { data: JSON.parse(new TextDecoder().decode(data)) };
    }
    return { data: data ?? new ArrayBuffer(0) };
  });
}

/** Zoom-14 (street-level) coverage of the pack, or null before it loads. */
export function streetCoverage(p: LocalPack | null = pack): [number, number, number, number] | null {
  return p?.coverage.find((c) => c.zooms.includes(14))?.bbox ?? null;
}
/** Deepest zoom the pack covers at a point (null before it loads or outside every coverage box). */
export function packZoomAt(lat: number, lon: number, p: LocalPack | null = pack): number | null {
  if (!p) return null;
  const zs = p.coverage.filter((c) => lon >= c.bbox[0] && lon <= c.bbox[2] && lat >= c.bbox[1] && lat <= c.bbox[3]).flatMap((c) => c.zooms);
  return zs.length ? Math.max(...zs) : null;
}
/** Whether the pack has street-level detail (zoom 13 or more) at a point. */
export function hasStreetDetail(lat: number, lon: number, p: LocalPack | null = pack): boolean | null {
  if (!p) return null;
  return p.coverage.some((c) => c.zooms.some((z) => z >= 13) && lon >= c.bbox[0] && lon <= c.bbox[2] && lat >= c.bbox[1] && lat <= c.bbox[3]);
}
