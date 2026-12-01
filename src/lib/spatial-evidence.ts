import type { DatasetState, SpatialResult } from "./spatial-loader";

export const DATA_STATES = ["unavailable", "outside", "not-loaded", "loading", "failed", "empty", "available", "partial"] as const;
export const DATA_STATE_LABEL: Record<DatasetState, string> = {
  unavailable: "Dataset unavailable", outside: "Outside supported scope", "not-loaded": "Partition not loaded",
  loading: "Loading partition", failed: "Download or validation failed", empty: "No recorded features",
  available: "Records available", partial: "Partially available data",
};

export function describeSpatialResult({ dataset, state, count }: SpatialResult) {
  return { dataset: dataset.id, version: dataset.version, source: dataset.source, licence: dataset.licence,
    attribution: dataset.attribution.text, snapshotAt: dataset.sourceSnapshotAt, precisionDecimals: dataset.precisionDecimals, state, count };
}
