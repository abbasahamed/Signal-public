import { boundsOf } from "./geo";
import { NATIONAL_CELLS, NATIONAL_OSM, REGIONAL_CELLS } from "./national-analytics";
import { loadNationalManifest, loadSpatialPartition } from "./spatial-loader";
import type { SpatialDataset, SpatialPartition } from "./national-manifest";
import type { DatasetManifest, ManifestLayer, SignalRecord } from "./types";

export async function loadIndiaOverview(signal: AbortSignal, retry = false): Promise<{ manifest: DatasetManifest; records: SignalRecord[] }> {
  const index = await loadNationalManifest(fetch, signal);
  const osm = index.datasets.find((dataset) => dataset.id === NATIONAL_OSM);
  const cells = index.datasets.find((dataset) => dataset.id === REGIONAL_CELLS);
  const national = index.datasets.find((dataset) => dataset.id === NATIONAL_CELLS);
  if (!osm?.overview || !cells?.partitions[0] || !national) throw new Error("The India catalog is incomplete");
  const [structurePack, cellPack] = await Promise.all([
    loadSpatialPartition(osm, osm.overview, signal, fetch, undefined, retry).catch(() => {
      signal.throwIfAborted();
      throw new Error("India’s OpenStreetMap dataset could not be loaded.");
    }),
    loadSpatialPartition(cells, cells.partitions[0], signal, fetch, undefined, retry).catch(() => {
      signal.throwIfAborted();
      throw new Error("Kattankulathur cellular evidence could not be loaded.");
    }),
  ]);
  const structureRecords = structurePack.rows.map(({ record }) => record);
  const cellRecords = cellPack.rows.map(({ record }) => record);
  const describeLayer = (dataset: SpatialDataset, asset: SpatialPartition,
    records: SignalRecord[], recordType: ManifestLayer["recordType"]): ManifestLayer => ({
    id: dataset.id, file: asset.file, source: dataset.source, recordType,
    licence: dataset.licence, attribution: dataset.attribution, acquiredAt: dataset.acquiredAt ?? "",
    sourceSnapshotAt: dataset.sourceSnapshotAt, recordCount: records.length, dataBbox: boundsOf(records),
    sha256: asset.sha256, bytes: asset.bytes, coordinatePrecisionDecimals: dataset.precisionDecimals,
    scope: { description: dataset.scopeDescription, bbox: dataset.coverage[0] },
  });
  return {
    records: [...cellRecords, ...structureRecords],
    manifest: {
      schemaVersion: 1, region: { id: "india", name: "India", bbox: osm.coverage[0] },
      generatedAt: osm.acquiredAt ?? "",
      layers: [describeLayer(cells, cells.partitions[0], cellRecords, "estimated_cell"),
        describeLayer(osm, osm.overview, structureRecords, "mapped_infrastructure")],
      blocked: [{ source: "opencellid", reason: national.scopeDescription, unblock: "A verified nationwide export is pending." }],
    },
  };
}
