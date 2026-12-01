# Basemap and location privacy (Phase 08.4.3)

Signal has two basemaps:

| Mode | When | Requests | What a third party can learn |
|---|---|---|---|
| **Online** (OpenFreeMap) | Default while browsing; while device-centred only after explicit consent | `tiles.openfreemap.org`: style, TileJSON, vector tiles, fonts, sprites, Natural Earth raster | The tiles requested reveal the area being viewed. While the map follows you, that is roughly where you are |
| **Offline regional** (`public/basemap/region.pack`) | Automatically whenever the camera is device-centred, unless online consent is on | One whole-file `GET /basemap/region.pack` from Signal's own origin, then nothing | Signal's host sees that the pack was downloaded (also on a Locate click that is later denied), not where the map looks. No third party is contacted |

## Behaviour
- Before any position: the online map, centred on the dataset's study area (a fixed default, never derived from the visitor). The map shows "Dataset study area · not your location" (or "Shared link view" for a validated `at=`/`scan=` link).
- Locate me: the pack is prefetched on the click. When the position arrives, the style switches to the offline map **synchronously, before the camera moves**, so no online tile for the device area is ever requested.
- Online map consent: a separate control in the location status ("Offline map | Online map"), with the disclosure visible before switching. It is held in memory for the current location session only: Clear location, a reload or a new tab resets it to offline. Revoking swaps the style back immediately (removing the online source cancels pending tile requests), so no further OpenFreeMap requests follow.
- Returning to the study area jumps the camera first and only then restores the online map.
- Proxying the online map through Signal was rejected: it would move the same location signal to Signal's host rather than remove it.

## Coverage (pack built 1 Dec 2026 from OpenFreeMap build `20261122_124456_pt`)
| Zooms | Area |
|---|---|
| 0–4 | one tile per zoom over the region |
| 5–7 | Tamil Nadu (76.0–80.6 E, 8.0–13.6 N) |
| 8–9 | northern Tamil Nadu (79.2–80.6 E, 12.0–13.7 N) |
| 10–11 | dataset region (79.85–80.40 E, 12.55–13.35 N) |
| 12 | Chennai city to Chengalpattu (79.85–80.32 E, 12.55–13.20 N) |
| 13 | study area + ~20 km (79.88–80.22 E, 12.62–13.00 N) |
| 14 | study area + ~7 km (79.95–80.13 E, 12.72–12.92 N); MapLibre over-zooms beyond 14 |

Size: 307 tiles, 3 Noto Sans fonts × 3 Latin glyph ranges, the sprite at 1× and 2×, two styles: **9.5 MB** (individually gzipped). It is downloaded only after a Locate me click and cached by the browser. Outside the covered area the offline map is blank at street zooms; Signal says so on the map and in the location status, and offers the online map with consent. Place labels show Latin names only (only Latin glyph ranges are packed).

## Licences and terms (checked 1 Dec 2026)
- **Archive provenance:** `public/basemap/region.pack` is built from OpenFreeMap's official downloadable planet PMTiles archive (`https://btrfs.openfreemap.com/areas/planet/20261122_124456_pt/tiles.pmtiles`, `osm_date=2026-11-16`, extracted via HTTP Range requests using `pmtiles`) and OpenFreeMap's official static asset archives (`https://assets.openfreemap.com/styles/ofm.tar.gz`, `sprites/ofm_f384.tar.gz`, `fonts/ofm.tar.gz`), with zero requests to `tiles.openfreemap.org`.
- **Map data:** © OpenStreetMap contributors, **ODbL 1.0**. The regional extract in `region.pack` is a derived database redistributed under ODbL 1.0 with attribution; anyone can rebuild it with `scripts/build-basemap-pack.mjs`.
- **OpenMapTiles schema and styles** (Positron and Dark Matter forks): code **BSD-3-Clause**, design **CC BY 4.0** (derived from CartoDB Basemaps, **CC BY 3.0**); OpenFreeMap repository tooling **MIT**. Attribution `© OpenMapTiles` stays in the map corner.
- **Fonts:** Noto Sans, **SIL Open Font License 1.1** (`Copyright 2022 The Noto Project Authors`). **Sprites:** OpenFreeMap `ofm_f384` sprite set (includes Maki icons, **CC0 1.0**).
- **Attribution shown in both modes:** "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", plus the dataset credits.
- **Bundled notices:** [Regional basemap third-party notices](../public/basemap/THIRD_PARTY_NOTICES.md).

## Rebuilding
```bash
node scripts/build-basemap-pack.mjs
```
Use `--styles-only` to refresh only the two styles. The format is described in `src/lib/local-basemap.ts`; `tests/unit/local-basemap.test.ts` checks that every URL in the styles is local, entries decompress, attribution is present, coverage matches this table, and the size stays under 12 MB.
