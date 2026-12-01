# Data contract (schema v1)

Source of truth: [`src/lib/types.ts`](../src/lib/types.ts). Normalisers: `src/lib/normalize-ocid.ts` and `src/lib/normalize-osm.ts`.

## `SignalRecord`

| Field | Type | OpenCelliD | OSM |
|---|---|---|---|
| `id` | string, stable | `ocid:{RADIO}:{mcc}-{mnc}-{area}-{cell}` | `osm:{node\|way\|relation}/{id}` |
| `lat`, `lon` | number (WGS84) | estimated position | node position or way/relation centre |
| `recordType` | `estimated_cell` \| `mapped_infrastructure` | `estimated_cell` | `mapped_infrastructure` |
| `mcc`, `mnc` | number \| null | from source | null |
| `networkOperator` | string \| null | only from the verified MCC/MNC table, otherwise null | null |
| `infrastructureOperator` | string \| null | null | `operator=*` tag (structure owner) |
| `infrastructureKind` | `communication_tower` \| `communication_mast` \| `telecom_facility` \| `other_tagged` \| null | null | from tags |
| `mobilePhoneTagged` | boolean \| null | null | `communication:mobile_phone=yes/no` |
| `radio` | GSM/UMTS/LTE/NR/CDMA/NBIOT \| null | from source | null |
| `cellId`, `areaCode`, `unit` | number \| null | cell, LAC/TAC/NID, PSC/PCI | null |
| `observationCount` | number \| null | `samples` (measurements, not users) | null |
| `sourceRangeMeters` | number \| null | `range` (not coverage) | null |
| `firstSeenAt`, `lastUpdatedAt` | ISO string \| null | `created` / `updated` | null / element last-edit time |
| `name` | string \| null | null | `name:en` or `name` |
| `uncertainty` | `{kind, meters, coordinatePrecisionDecimals}` | `source_range_estimate`, meters = range | `mapped_position` or `polygon_centroid`, meters = null |
| `provenance` | `{source, sourceRef, licence, acquiredAt}` | tuple, `CC-BY-SA-4.0` | element URL, `ODbL-1.0` |

Rules:
- Missing values are `null`. Nothing is inferred.
- Operators come only from `VERIFIED_OPERATORS` (`src/lib/operators.ts`), and each entry needs an ITU E.212 or DoT citation. It currently holds 9 entries from ITU OB 1162 (2018). Names are ITU assignees, not current brands.
- Since Phase 08.4.1 the UI shows brand names from `src/lib/operator-identity.ts`, a documented presentation layer, with the assignee and MCC/MNC as secondary detail. `networkOperator` in the data is unchanged. See `docs/OPERATOR_IDENTITY.md`.
- API path: `observationCount` is null when the API reports its placeholder `samples = 1`. Timestamps are null (not provided). `coordinatePrecisionDecimals = 2`.
- Manifest layers may carry `scope` (partial coverage bbox and description) and `coordinatePrecisionDecimals`.
- Records that share coordinates are kept, because several cells often sit on one site. Only identical `id` + identical content counts as a duplicate.
  The same `id` with different content keeps the most recently updated record, and the conflict is counted.

## Validation (rejection reasons)

OpenCelliD rows: `column_count_N`, `unknown_radio`, `non_numeric_coordinate`, `invalid_coordinate` (out of range or 0,0),
`invalid_mcc` (outside 1–999), `invalid_mnc`, `invalid_area`, `invalid_cell`, and `invalid_{unit,range,samples,created,updated}` for negative or non-integer values.
OSM elements: `malformed_element`, `not_telecom`, `invalid_coordinate`.

## Published files (`public/data/<region>/`)

- `<layer>.geojson`: a FeatureCollection of Point features. Properties are the record fields flattened: `uncertaintyKind`,
  `uncertaintyMeters`, `coordinatePrecisionDecimals`, `source`, `sourceRef`, `licence`, `acquiredAt`. The round trip is lossless (tested).
- `manifest.json`: `{schemaVersion, region{id,name,bbox}, generatedAt, layers[{id,file,source,recordType,licence,attribution,
  acquiredAt,sourceSnapshotAt,recordCount,dataBbox,sha256,bytes}], blocked[{source,reason,unblock}]}`.
  `validateLayer()` checks the hash, byte size, record count, unique IDs, in-region points and the source/recordType of every feature.
- `data/processed/<region>.validation.json`: per-layer pipeline statistics (raw rows, rejections, dedupe, missing-field counts, distributions).
