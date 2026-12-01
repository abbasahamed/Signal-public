/**
 * Fallback source: OpenStreetMap telecom infrastructure via the public Overpass API.
 * Licence: ODbL-1.0 — "© OpenStreetMap contributors". Usage policy: keep requests light.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHENNAI_CHENGALPATTU as R } from "../src/lib/regions";
import { RAW, USER_AGENT, ensureDir, stamp } from "./common";

// Public instances listed at https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
const ENDPOINTS = process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const ATTEMPTS = 3;
const [w, s, e, n] = R.bbox;
const query = `[out:json][timeout:120][bbox:${s},${w},${n},${e}];
(
  nwr["man_made"~"^(tower|mast)$"]["tower:type"="communication"];
  nwr["communication:mobile_phone"];
  nwr["telecom"];
);
out center meta;`;

const dir = ensureDir(join(RAW, "osm"));
const acquiredAt = new Date().toISOString();
let lastErr = "";
for (const url of ENDPOINTS) for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(150_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (!Array.isArray(body.elements)) throw new Error("Unexpected Overpass response");
    const base = join(dir, `${R.id}-${stamp(new Date(acquiredAt))}`);
    writeFileSync(`${base}.json`, JSON.stringify(body));
    writeFileSync(`${base}.meta.json`, JSON.stringify({ endpoint: url, query, acquiredAt, osmBase: body.osm3s?.timestamp_osm_base ?? null, elements: body.elements.length }, null, 2));
    console.log(`OSM: ${body.elements.length} elements from ${url} (osm_base ${body.osm3s?.timestamp_osm_base}) -> ${base}.json`);
    process.exit(0);
  } catch (err) {
    lastErr = `${url}: ${(err as Error).message}`;
    console.warn(`Overpass attempt ${attempt}/${ATTEMPTS} failed — ${lastErr}`);
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
}
console.error(`All Overpass endpoints failed. Last error: ${lastErr}`);
process.exit(1);
