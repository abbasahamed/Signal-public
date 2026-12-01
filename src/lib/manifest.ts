import { createHash } from "node:crypto";
import { inBBox, isValidLatLon } from "./geo";
import type { SignalFeatureCollection } from "./geojson";
import type { DatasetManifest, ManifestLayer } from "./types";

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Returns a list of problems; empty means the layer file is consistent with the manifest. */
export function validateLayer(manifest: DatasetManifest, layer: ManifestLayer, fileText: string): string[] {
  const errs: string[] = [];
  if (sha256(fileText) !== layer.sha256) errs.push(`${layer.id}: sha256 mismatch`);
  if (Buffer.byteLength(fileText) !== layer.bytes) errs.push(`${layer.id}: byte size mismatch`);
  let fc: SignalFeatureCollection;
  try { fc = JSON.parse(fileText); } catch { return [...errs, `${layer.id}: invalid JSON`]; }
  if (fc.type !== "FeatureCollection" || !Array.isArray(fc.features)) return [...errs, `${layer.id}: not a FeatureCollection`];
  if (fc.features.length !== layer.recordCount) errs.push(`${layer.id}: recordCount ${layer.recordCount} != ${fc.features.length}`);
  const ids = new Set<string>();
  for (const f of fc.features) {
    const [lon, lat] = f.geometry?.coordinates ?? [];
    if (f.geometry?.type !== "Point" || !isValidLatLon(lat, lon)) { errs.push(`${layer.id}: bad geometry ${f.properties?.id}`); continue; }
    if (!inBBox(lat, lon, manifest.region.bbox)) errs.push(`${layer.id}: ${f.properties.id} outside region bbox`);
    if (ids.has(f.properties.id)) errs.push(`${layer.id}: duplicate id ${f.properties.id}`);
    ids.add(f.properties.id);
    if (f.properties.source !== layer.source) errs.push(`${layer.id}: ${f.properties.id} source mismatch`);
    if (f.properties.recordType !== layer.recordType) errs.push(`${layer.id}: ${f.properties.id} recordType mismatch`);
  }
  return errs;
}
