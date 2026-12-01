/** Evidence: geodesic radius counts over the generated dataset, cross-checked with an independent haversine. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { countBy, recordsWithinRadius } from "../src/lib/geo";
import { fromFeature, type SignalFeatureCollection } from "../src/lib/geojson";
import type { DatasetManifest } from "../src/lib/types";
import { PUBLIC_DATA } from "./common";

const dir = join(PUBLIC_DATA, "chennai-chengalpattu");
const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as DatasetManifest;
const recs = m.layers.flatMap((l) => (JSON.parse(readFileSync(join(dir, l.file), "utf8")) as SignalFeatureCollection).features.map(fromFeature));
const hav = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const R = 6371008.8, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
// Reference points (public landmarks; approximate coordinates used only as query centres).
const centres = [
  { name: "Kattankulathur (SRM campus area)", lat: 12.8231, lon: 80.0442 },
  { name: "Chennai Central area", lat: 13.0827, lon: 80.2757 },
  { name: "Chengalpattu town", lat: 12.6921, lon: 79.9707 },
  { name: "Guindy", lat: 13.0067, lon: 80.2206 },
];
for (const c of centres) for (const radius of [2000, 5000, 10000]) {
  const hits = recordsWithinRadius(recs, c, radius);
  const independent = recs.filter((r) => hav(c, r) <= radius).length;
  console.log(JSON.stringify({ centre: c.name, radius, count: hits.length, independentCount: independent, match: hits.length === independent, nearestM: hits[0] ? Math.round(hits[0].distanceM) : null, byKind: countBy(hits.map((h) => h.record), (r) => r.infrastructureKind ?? r.recordType) }));
}
