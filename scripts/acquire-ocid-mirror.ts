/**
 * Feasibility probe: third-party CC BY-SA 4.0 OpenCelliD mirror published by the
 * UN Smart Maps Group on Source Cooperative (PMTiles, snapshot of 15 Jun 2024).
 * Reads only the z14 tiles intersecting the region via HTTP range requests and writes
 * any features found to data/raw/ocid-mirror/. Phase 01 result: 0 features for this region.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PMTiles } from "pmtiles";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { gunzipSync } from "node:zlib";
import { CHENNAI_CHENGALPATTU as R } from "../src/lib/regions";
import { RAW, ensureDir, stamp } from "./common";

const URL = "https://data.source.coop/smartmaps/opencellid/cellid.pmtiles";
const pm = new PMTiles(URL);
const header = await pm.getHeader();
const z = header.maxZoom;
const n = 2 ** z;
const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
const ty = (lat: number) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
const [w, s, e, nn] = R.bbox;
const coords: [number, number][] = [];
for (let x = tx(w); x <= tx(e); x++) for (let y = ty(nn); y <= ty(s); y++) coords.push([x, y]);

const rows: unknown[] = [];
let present = 0;
for (let i = 0; i < coords.length; i += 16) {
  await Promise.all(coords.slice(i, i + 16).map(async ([x, y]) => {
    const t = await pm.getZxy(z, x, y);
    if (!t) return;
    present++;
    let buf = new Uint8Array(t.data);
    if (buf[0] === 0x1f) buf = gunzipSync(buf);
    const layer = new VectorTile(new PbfReader(buf)).layers["a"];
    for (let k = 0; k < (layer?.length ?? 0); k++) {
      const f = layer.feature(k);
      rows.push({ properties: f.properties, geometry: f.toGeoJSON(x, y, z).geometry });
    }
  }));
}
const dir = ensureDir(join(RAW, "ocid-mirror"));
const out = join(dir, `${R.id}-${stamp()}.json`);
const summary = { url: URL, sourceLastModified: "2024-06-15T22:20:30Z", zoom: z, tilesChecked: coords.length, tilesPresent: present, features: rows.length, acquiredAt: new Date().toISOString() };
writeFileSync(out, JSON.stringify({ summary, rows }));
console.log(JSON.stringify(summary));
