/**
 * Signal normalised data contract (schema v1). See docs/DATA_CONTRACT.md.
 * Every attribute a source does not provide is `null` — never inferred.
 */

/** `estimated_cell`: a logical radio cell whose position is estimated from crowdsourced
 *  measurements (OpenCelliD). It is NOT a physical tower; several cells can share one site.
 *  `mapped_infrastructure`: a physical structure or facility mapped by OSM contributors. */
export type RecordType = "estimated_cell" | "mapped_infrastructure";

export type SourceId = "opencellid" | "openstreetmap";

export type Radio = "GSM" | "UMTS" | "LTE" | "NR" | "CDMA" | "NBIOT";
export const RADIOS: readonly Radio[] = ["GSM", "UMTS", "LTE", "NR", "CDMA", "NBIOT"];

export type InfrastructureKind =
  | "communication_tower" // man_made=tower + tower:type=communication
  | "communication_mast" // man_made=mast + tower:type=communication
  | "telecom_facility" // telecom=* (exchange, data centre, ...) — not a radio site
  | "other_tagged" // carries communication:mobile_phone but no structure tag
  | "telecom_cable_or_line"; // tagged non-radio lines or equipment

export type UncertaintyKind =
  | "source_range_estimate" // OpenCelliD `range`: approximation around estimated position, metres
  | "mapped_position" // OSM: contributor-placed position, no stated accuracy
  | "geometry_representative_point" // published point representing a non-point geometry
  | "polygon_centroid"; // OSM way/relation reduced to its centre

export interface LocationUncertainty {
  kind: UncertaintyKind;
  /** Metres, only when the source states a value. Never a coverage radius. */
  meters: number | null;
  /** Decimal places of the coordinate as delivered, when known to be rounded. */
  coordinatePrecisionDecimals: number | null;
}

export interface Provenance {
  source: SourceId;
  /** Stable reference into the source (OSM element URL, OpenCelliD cell tuple). */
  sourceRef: string;
  licence: string; // SPDX-like id, e.g. "ODbL-1.0", "CC-BY-SA-4.0"
  acquiredAt: string; // ISO 8601 — when Signal pulled the raw file
}

export interface SignalRecord {
  id: string;
  lat: number;
  lon: number;
  recordType: RecordType;
  mcc: number | null;
  mnc: number | null;
  /** Original code text when the source supplies it, including leading zeroes. */
  mncRaw?: string;
  /** Network operator resolved only from the verified MCC/MNC table; else null. */
  networkOperator: string | null;
  /** Owner/operator of a physical structure as tagged in OSM (e.g. a tower company). */
  infrastructureOperator: string | null;
  infrastructureKind: InfrastructureKind | null;
  /** OSM explicitly tags `communication:mobile_phone=yes`. null for non-OSM records. */
  mobilePhoneTagged: boolean | null;
  radio: Radio | null;
  cellId: number | null;
  /** LAC / TAC / NID depending on radio. */
  areaCode: number | null;
  /** PSC (UMTS) or PCI (LTE). */
  unit: number | null;
  /** Number of contributed measurements (OpenCelliD `samples`). Not traffic or users. */
  observationCount: number | null;
  /** Source-provided range in metres. Not a guaranteed coverage radius. */
  sourceRangeMeters: number | null;
  firstSeenAt: string | null;
  /** OpenCelliD: last observation. OSM: last edit of the map element (not a site survey). */
  lastUpdatedAt: string | null;
  name: string | null;
  uncertainty: LocationUncertainty;
  provenance: Provenance;
}

export type Rejection = { ok: false; reason: string };
export type Accepted = { ok: true; record: SignalRecord };
export type NormaliseResult = Accepted | Rejection;

/** [west, south, east, north] */
export type BBox = [number, number, number, number];

export interface Attribution {
  text: string;
  url: string;
  licenceUrl: string;
}

export interface ManifestLayer {
  id: string;
  file: string;
  source: SourceId;
  recordType: RecordType;
  licence: string;
  attribution: Attribution;
  acquiredAt: string;
  /** Source-side snapshot time (e.g. Overpass osm_base). */
  sourceSnapshotAt: string | null;
  recordCount: number;
  /** Actual bounds of the records, or null if empty. */
  dataBbox: BBox | null;
  sha256: string;
  bytes: number;
  /** Present when the layer covers only part of the region (e.g. an API study area). */
  scope?: { description: string; bbox: BBox } | null;
  /** Coordinate rounding of the delivered positions, when known (decimal places). */
  coordinatePrecisionDecimals?: number | null;
}

export interface BlockedLayer {
  source: SourceId;
  reason: string;
  unblock: string;
}

export interface DatasetManifest {
  schemaVersion: 1;
  region: { id: string; name: string; bbox: BBox };
  generatedAt: string;
  layers: ManifestLayer[];
  blocked: BlockedLayer[];
}
