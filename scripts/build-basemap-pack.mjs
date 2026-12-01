// Builds the offline regional basemap pack used while the map is centred on a device position.
//
// Sources (official OpenFreeMap self-hosting / planet distribution archives, no public tile-service scraping):
// - Vector tiles: https://btrfs.openfreemap.com/areas/planet/<version>/tiles.pmtiles (HTTP Range extract via `pmtiles`)
// - Styles:       https://assets.openfreemap.com/styles/ofm.tar.gz
// - Sprites:      https://assets.openfreemap.com/sprites/ofm_f384.tar.gz
// - Fonts:        https://assets.openfreemap.com/fonts/ofm.tar.gz
//
// Data: © OpenStreetMap contributors (ODbL 1.0); schema & styles: © OpenMapTiles (BSD-3-Clause code / CC BY 4.0 design);
// sprites: Maki icons (CC0 1.0); fonts: Noto Sans (SIL OFL 1.1). See docs/BASEMAP.md and public/basemap/THIRD_PARTY_NOTICES.md.
//
// Usage: node scripts/build-basemap-pack.mjs              (full build from planet PMTiles + official asset archives)
//        node scripts/build-basemap-pack.mjs --styles-only (re-fetch styles only, keep packed tiles/fonts/sprites)
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { FetchSource, PMTiles } from "pmtiles";

const STYLES_ONLY = process.argv.includes("--styles-only");
const BTRFS_ORIGIN = "https://btrfs.openfreemap.com";
const ASSETS_ORIGIN = "https://assets.openfreemap.com";
const UA = "Signal-basemap-pack/2.0 (regional PMTiles extract; static hackathon app)";

// Coverage: coarse context for South India, the Chennai region, and street detail around the study area.
const COVERAGE = [
  { zooms: [0, 1, 2, 3, 4], bbox: [79.5, 12.3, 80.6, 13.6] }, // one tile per zoom over the region
  { zooms: [5, 6, 7], bbox: [76.0, 8.0, 80.6, 13.6] },        // Tamil Nadu
  { zooms: [8, 9], bbox: [79.2, 12.0, 80.6, 13.7] },          // northern Tamil Nadu
  { zooms: [10, 11], bbox: [79.85, 12.55, 80.4, 13.35] },     // dataset region (manifest region bbox)
  { zooms: [12], bbox: [79.85, 12.55, 80.32, 13.2] },          // region, Chennai city to Chengalpattu
  { zooms: [13], bbox: [79.88, 12.62, 80.22, 13.0] },         // study area + ~20 km
  { zooms: [14], bbox: [79.95, 12.72, 80.13, 12.92] },        // study area (80.006–80.074, 12.786–12.854) + ~7 km
];
const FONTS = ["Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"];
const RANGES = ["0-255", "256-511", "8192-8447"];

const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
const tiles = new Set();
for (const { zooms, bbox: [w, s, e, n] } of COVERAGE) for (const z of zooms) {
  for (let x = lon2x(w, z); x <= lon2x(e, z); x++) for (let y = lat2y(n, z); y <= lat2y(s, z); y++) tiles.add(`${z}/${x}/${y}`);
}

let downloadedBytes = 0;
async function getBuffer(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  downloadedBytes += buf.length;
  return buf;
}

class CountingFetchSource extends FetchSource {
  async getBytes(offset, length, signal, etag) {
    const r = await super.getBytes(offset, length, signal, etag);
    downloadedBytes += r.data.byteLength;
    return r;
  }
}

const tmp = mkdtempSync(join(tmpdir(), "signal-basemap-"));
const entries = new Map();
let sourceUrl = "";
let osmDate = "";

try {
  // 1. Official styles tarball
  const stylesTgz = join(tmp, "styles.tar.gz");
  writeFileSync(stylesTgz, await getBuffer(`${ASSETS_ORIGIN}/styles/ofm.tar.gz`));
  execFileSync("tar", ["-xzf", stylesTgz, "-C", tmp, "ofm/positron.json", "ofm/dark.json"]);
  const styles = {
    light: JSON.parse(readFileSync(join(tmp, "ofm/positron.json"), "utf8")),
    dark: JSON.parse(readFileSync(join(tmp, "ofm/dark.json"), "utf8")),
  };

  if (STYLES_ONLY) {
    const old = readFileSync("public/basemap/region.pack");
    const len = old.readUInt32LE(4);
    const base = 8 + len;
    const prev = JSON.parse(old.subarray(8, base));
    sourceUrl = prev.source ?? "";
    for (const [k, [o, l]] of Object.entries(prev.index)) entries.set(k, gunzipSync(old.subarray(base + o, base + o + l)));
  } else {
    // 2. Official planet PMTiles archive (latest version from files.txt) via HTTP Range requests
    const filesTxt = (await getBuffer(`${BTRFS_ORIGIN}/files.txt`)).toString("utf8");
    const planetPath = filesTxt.split(/\r?\n/).filter((l) => /^areas\/planet\/.*\/tiles\.pmtiles$/.test(l)).sort().pop();
    if (!planetPath) throw new Error("No planet tiles.pmtiles found in files.txt");
    sourceUrl = `${BTRFS_ORIGIN}/${planetPath}`;
    osmDate = (await getBuffer(`${BTRFS_ORIGIN}/${planetPath.replace("tiles.pmtiles", "osm_date")}`)).toString("utf8").trim();

    const pmtiles = new PMTiles(new CountingFetchSource(sourceUrl, new Headers({ "User-Agent": UA })));
    const header = await pmtiles.getHeader();
    console.log(`PMTiles source: ${sourceUrl} (osm_date=${osmDate}, maxZoom=${header.maxZoom})`);

    const queue = [...tiles];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let key = queue.shift(); key; key = queue.shift()) {
        const [z, x, y] = key.split("/").map(Number);
        const res = await pmtiles.getZxy(z, x, y);
        if (res?.data && res.data.byteLength > 0) entries.set(`t/${key}`, Buffer.from(res.data));
      }
    }));

    // 3. Official sprites tarball
    const spritesTgz = join(tmp, "sprites.tar.gz");
    writeFileSync(spritesTgz, await getBuffer(`${ASSETS_ORIGIN}/sprites/ofm_f384.tar.gz`));
    execFileSync("tar", ["-xzf", spritesTgz, "-C", tmp, "ofm_f384/ofm.json", "ofm_f384/ofm.png", "ofm_f384/ofm@2x.json", "ofm_f384/ofm@2x.png"]);
    for (const suffix of [".json", ".png", "@2x.json", "@2x.png"]) {
      entries.set(`s/sprite${suffix}`, readFileSync(join(tmp, `ofm_f384/ofm${suffix}`)));
    }

    // 4. Official fonts tarball (extract only the 9 Noto Sans Latin glyph PBFs)
    const fontsTgz = join(tmp, "fonts.tar.gz");
    writeFileSync(fontsTgz, await getBuffer(`${ASSETS_ORIGIN}/fonts/ofm.tar.gz`));
    const fontMembers = FONTS.flatMap((f) => RANGES.map((r) => `ofm/${f}/${r}.pbf`));
    execFileSync("tar", ["-xzf", fontsTgz, "-C", tmp, ...fontMembers]);
    for (const f of FONTS) for (const r of RANGES) {
      entries.set(`f/${f}/${r}`, readFileSync(join(tmp, `ofm/${f}/${r}.pbf`)));
    }
  }

  // Local styles: same layers, sources replaced by the pack, raster hillshade (not packed) removed.
  const local = (style) => {
    const raster = new Set(Object.entries(style.sources).filter(([, s]) => s.type !== "vector").map(([k]) => k));
    const layers = style.layers.filter((l) => !raster.has(l.source)).map((l) => {
      if (l.type !== "symbol" || !JSON.stringify(l.layout?.["text-field"] ?? "").includes("name:nonlatin")) return l;
      return { ...l, layout: { ...l.layout, "text-field": ["coalesce", ["get", "name:latin"], ["get", "name_en"], ["get", "name"]] } };
    });
    return {
      ...style, layers, glyphs: "signal-local://f/{fontstack}/{range}", sprite: "signal-local://s/sprite",
      sources: { openmaptiles: { type: "vector", tiles: ["signal-local://t/{z}/{x}/{y}"], minzoom: 0, maxzoom: 14, attribution: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" } },
    };
  };

  const index = {};
  const chunks = [];
  let offset = 0;
  for (const [k, v] of [...entries].sort(([a], [b]) => a.localeCompare(b))) {
    const gz = gzipSync(v, { level: 9 });
    index[k] = [offset, gz.length];
    chunks.push(gz);
    offset += gz.length;
  }
  const header = Buffer.from(JSON.stringify({
    version: 1, builtAt: new Date().toISOString(), source: sourceUrl, osmDate: osmDate || undefined, coverage: COVERAGE,
    attribution: "© OpenMapTiles · Data from OpenStreetMap contributors (ODbL)", styles: { light: local(styles.light), dark: local(styles.dark) }, index,
  }));
  const head = Buffer.alloc(8);
  head.write("SGB1", 0, "ascii");
  head.writeUInt32LE(header.length, 4);
  mkdirSync("public/basemap", { recursive: true });
  const out = Buffer.concat([head, header, ...chunks]);
  writeFileSync("public/basemap/region.pack", out);
  console.log(`entries: ${entries.size}, downloaded ${(downloadedBytes / 1e6).toFixed(2)} MB, pack ${(out.length / 1e6).toFixed(2)} MB`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
