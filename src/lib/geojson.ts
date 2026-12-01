import type { SignalRecord } from "./types";

export interface SignalFeature {
  type: "Feature";
  id?: number;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: Omit<SignalRecord, "lat" | "lon" | "uncertainty" | "provenance"> & {
    uncertaintyKind: string;
    uncertaintyMeters: number | null;
    coordinatePrecisionDecimals: number | null;
    source: string;
    sourceRef: string;
    licence: string;
    acquiredAt: string;
  };
}

export interface SignalFeatureCollection {
  type: "FeatureCollection";
  features: SignalFeature[];
}

/** Flat properties so MapLibre expressions can filter on them. */
export function toFeature(r: SignalRecord): SignalFeature {
  const { lat, lon, uncertainty, provenance, ...rest } = r;
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      ...rest,
      uncertaintyKind: uncertainty.kind,
      uncertaintyMeters: uncertainty.meters,
      coordinatePrecisionDecimals: uncertainty.coordinatePrecisionDecimals,
      source: provenance.source,
      sourceRef: provenance.sourceRef,
      licence: provenance.licence,
      acquiredAt: provenance.acquiredAt,
    },
  };
}

export function fromFeature(f: SignalFeature): SignalRecord {
  const p = f.properties;
  const { uncertaintyKind, uncertaintyMeters, coordinatePrecisionDecimals, source, sourceRef, licence, acquiredAt, ...rest } = p;
  return {
    ...rest,
    lon: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    uncertainty: { kind: uncertaintyKind as SignalRecord["uncertainty"]["kind"], meters: uncertaintyMeters, coordinatePrecisionDecimals },
    provenance: { source: source as SignalRecord["provenance"]["source"], sourceRef, licence, acquiredAt },
  };
}

export function toFeatureCollection(records: readonly SignalRecord[]): SignalFeatureCollection {
  return { type: "FeatureCollection", features: records.map(toFeature) };
}
