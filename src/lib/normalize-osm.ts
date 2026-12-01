import { isValidLatLon } from "./geo";
import type { InfrastructureKind, NormaliseResult } from "./types";

/** Subset of an Overpass JSON element (`out center meta`). */
export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  timestamp?: string;
  tags?: Record<string, string>;
}

export function classifyOsm(tags: Record<string, string>): InfrastructureKind | null {
  const mm = tags["man_made"];
  const comm = tags["tower:type"] === "communication";
  if (mm === "tower" && comm) return "communication_tower";
  if (mm === "mast" && comm) return "communication_mast";
  if (tags["telecom"]) return "telecom_facility";
  if (tags["communication:mobile_phone"] === "yes") return "other_tagged";
  return null; // e.g. lighting masts: not telecom infrastructure
}

export function normaliseOsmElement(el: OverpassElement, acquiredAt: string): NormaliseResult {
  if (!el || !["node", "way", "relation"].includes(el.type) || !Number.isInteger(el.id)) {
    return { ok: false, reason: "malformed_element" };
  }
  const tags = el.tags ?? {};
  const kind = classifyOsm(tags);
  if (!kind) return { ok: false, reason: "not_telecom" };
  const lat = el.type === "node" ? el.lat : el.center?.lat;
  const lon = el.type === "node" ? el.lon : el.center?.lon;
  if (!isValidLatLon(lat, lon)) return { ok: false, reason: "invalid_coordinate" };
  const ref = `${el.type}/${el.id}`;
  const mp = tags["communication:mobile_phone"];
  return {
    ok: true,
    record: {
      id: `osm:${ref}`,
      lat: lat as number,
      lon: lon as number,
      recordType: "mapped_infrastructure",
      mcc: null, mnc: null, networkOperator: null,
      infrastructureOperator: tags["operator"]?.trim() || null,
      infrastructureKind: kind,
      mobilePhoneTagged: mp === "yes" ? true : mp === "no" ? false : null,
      radio: null, cellId: null, areaCode: null, unit: null,
      observationCount: null, sourceRangeMeters: null, firstSeenAt: null,
      lastUpdatedAt: el.timestamp && !Number.isNaN(Date.parse(el.timestamp)) ? new Date(el.timestamp).toISOString() : null,
      name: tags["name:en"]?.trim() || tags["name"]?.trim() || null,
      uncertainty: {
        kind: el.type === "node" ? "mapped_position" : "polygon_centroid",
        meters: null,
        coordinatePrecisionDecimals: null,
      },
      provenance: {
        source: "openstreetmap",
        sourceRef: `https://www.openstreetmap.org/${ref}`,
        licence: "ODbL-1.0",
        acquiredAt,
      },
    },
  };
}
