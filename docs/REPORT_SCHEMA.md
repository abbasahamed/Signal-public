# Connectivity Passport and history schema (Phase 06)

Code: `src/lib/report/passport.ts` (contract, snapshots, validation, privacy), `src/lib/report/history.ts` (local store) and `src/lib/report/export.ts` (JSON, CSV). Unit-tested in `tests/unit/report.test.ts`.

## `Passport` (`schema: "signal.passport"`, `version: 1`)

| Field | Type | Notes |
|---|---|---|
| `schema`, `version` | `"signal.passport"`, `1` | Anything else is rejected (`wrong_schema`, `unsupported_version`) |
| `id` | string | Random UUID |
| `createdAt` | ISO string | When the report was built or saved |
| `title` | string ≤ 120 | Control characters stripped. Default "Connectivity Passport" |
| `summary` | string ≤ 1,000 \| null | User text |
| `declaredContext` | string ≤ 300 \| null | Printed as "user-declared, not independently verified" |
| `options.excludeLocation` | boolean | `true` means selected coordinates, place labels and user-authored report text were removed |
| `options.sections` | `{summary, findings, limitations, methodology}`: booleans | Which fixed sections to show |
| `evidence` | `EvidenceSnapshot[]` (≤ 30) | Only the items the user included, in their order |
| `sources` | `SourceMeta[]` | From the dataset manifest |
| `methodology`, `limitations` | string[] | Fixed text at creation time |

`SourceMeta` fields are `source`, `name`, `licence`, `licenceUrl`, `attribution`, `attributionUrl`, `acquiredAt`, `snapshotAt`, `recordCount`, `scopeBbox`, `scopeDescription` and `precisionDecimals`.
- Unknown values are `null`.

## `EvidenceSnapshot`

**Common fields:** `{ id, kind, title, capturedAt, testData }`. `testData` is true when the evidence came from the automated mock provider; the report then labels it "TEST DATA".

| `kind` | Payload | Built from |
|---|---|---|
| `throughput` | `result: MeasurementResult`, `findings: Finding[]` | Connection test and Doctor |
| `stability` | `session: StabilitySession`, `findings` | Stability Monitor |
| `readiness` | `assessments: ActivityAssessment[]`, `throughputAt`, `stabilityAt` | Activity Readiness (sessions kept separate) |
| `scan` | `centre \| null`, `radiusM`, `scope`, `records`, `coordinates`, `radios`, `operators`, `structures`, `filtersActive` | Area Scan |
| `network-compare` | `a`, `b` `{key, records, coordinates, radios}`, `shared`, `onlyA`, `onlyB`, `scope` | Network Compare |
| `location-compare` | `LocationComparison` without `locations`, and areas without `cellIds` | Location Compare |
| `route` | `waypoints`, `halfWidthM`, `lengthM`, counts, `radios`, `operators`, `availability`, `insideM`, `nearestM`, `segments[]` | Route Intelligence |
| `density` | `size`, `filters`, `records`, `cellsWithRecords`, `emptyInScope`, non-empty `cells[]`, `selected` | Density |
| `dossier` | `dossier: EvidenceDossier` | Data Confidence |

**Immutability.**
- A snapshot is a JSON deep copy taken at click time, then deep-frozen.
- Later filter, session, dataset or map changes cannot alter a draft or a saved report.
- Renaming a section creates a new copy with the new title.

**Validation.** `parsePassport` and `parseEvidence` check the schema, version, size bounds and nested fields of every evidence kind. The parser enforces stored exclusion before rendering or export. Invalid structures are never rendered.

## Privacy rules

- **Device location** is held in memory. Area Scan and Network Compare snapshots omit device-derived centres, including when Scan map centre uses the device camera. Waypoints and comparison areas come from explicit user selection.
- **`stripSensitive`** runs on every export. It recursively drops `ip`, `clientIp`, `cf-meta*`, `token`, `apiKey`, `secret`, `password`, `credential*`, `authorization`, `cookie` and `deviceLocation` keys.
  - Signal never reads provider location headers, so none should ever be present.
- **`withoutLocation`** ("Exclude location details") removes:
  - scan centres;
  - waypoints;
  - area A/B coordinates and labels;
  - the selected density cell;
  - dossier selection labels and Network Compare scan centres;
  - report and evidence titles, summary, and declared context. Generic titles replace user text for the redacted report.

  Counts and public dataset positions are kept.
- **Warning.** The UI warns when an export would contain selected coordinates or place labels.
- **No link sharing.** Reports are never put in URLs, and nothing is uploaded.

## History store (`localStorage["signal.history"]`)

**Shape.** `{ schema: "signal.history", version: 1, entries: HistoryEntry[] }`. Each `HistoryEntry` is `{ id, savedAt, kind: "throughput" | "stability" | "analysis" | "passport", title, summary, testData, payload, sources? }`. New standalone snapshots keep source metadata from the time of save. Older standalone snapshots without per-entry metadata open with their unchanged evidence and an empty source list.

**Writes.** Entries are written only on an explicit Save.

**Limits.** 100 entries and 2,000,000 UTF-8 bytes. Saving past a limit is refused with a message; nothing is evicted.

**Failure handling:**

| Condition | Behaviour |
|---|---|
| Unparseable data, or wrong schema | Status `corrupt`. Data left untouched, saves blocked. Reset copies it to `signal.history.backup-<ISO>` first |
| Version ≠ 1 | Status `unsupported`. Same handling: never overwritten silently |
| Individual invalid entries | Kept and written back untouched. Counted in the UI |
| Quota exceeded | Save refused (`quota`) |
| Storage unavailable | Status `unavailable`. Exports still work |

**Migration.** None is needed yet. A future version must migrate explicitly; it must not drop unknown data.

## Exports

**JSON.** `passportJson` produces the validated `Passport` after `forExport` (sensitive keys stripped, optional location exclusion). File name: `signal-passport-YYYYMMDD-HHMM.json`.

**History.** `historyJson` produces `{ schema: "signal.history.export", version: 1, exportedAt, entries }`.

**CSV.** `csvTables` produces one file per meaningful table:
- measurement summary;
- stability samples;
- location comparison;
- route segments;
- network comparison.

Cells are quoted per RFC 4180. Text with spreadsheet formula prefixes, including whitespace-prefixed and full-width variants, is prefixed with `'`, so it can't run as a spreadsheet formula. Numbers stay numeric.

**Print.** "Print or save as PDF…" opens the browser's print dialog. An A4 print stylesheet shows only the document, in a light theme, with page-break rules and source credits even when the methodology section is hidden. Signal does not generate a PDF file itself.
