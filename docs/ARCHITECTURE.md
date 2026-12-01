# Architecture (Phase 01)

## Shape

```
scripts/acquire-*.ts ──► data/raw/<source>/ (git-ignored, timestamped, + .meta.json)
scripts/build-dataset.ts ──► normalise → validate → region filter → dedupe
        ├─► public/data/<region>/<layer>.geojson + manifest.json   (static, CDN-cached)
        └─► data/processed/<region>.validation.json                (statistics/evidence)
Next.js static page ──► fetch manifest + layers ──► MapLibre GeoJSON source (clustered)
                                                 └─► Turf geodesic radius query (in browser)
```

There is no database and no runtime call to a cellular API. Both sources allow redistribution of a derived snapshot, and a regional snapshot is small enough to ship as a static file.
A database becomes worth it only if snapshots grow to multi-region or millions of rows (see "Revisit when" below).

## Stack evaluation

| Item | Version checked | Decision | Notes |
|---|---|---|---|
| Next.js (App Router, Turbopack) | 16.4.6 | **Use** | Static prerender of `/`. Node ≥ 20.9 required (local: Node 26). |
| TypeScript | 5.9.3 | **Use 5.9** | npm `latest` is 7.0 (the native port). 5.9 is pinned to stay on the proven Next.js type-check path. Revisit in Phase 02. |
| MapLibre GL JS | 6.20.0 | **Use** | Named ESM exports (no default export in v6). Built-in GeoJSON clustering, so no supercluster dependency. |
| OpenFreeMap (`liberty` style) | n/a | **Use** | No key, no request limits, no cookies. No uptime warranty (ToS), so the app falls back to a blank style and keeps the data usable (e2e-tested). |
| Turf (`@turf/distance`, `@turf/circle`) | 7.4.0 | **Use** | Geodesic distance (haversine, mean radius 6,371,008.8 m) and the radius polygon. Cross-checked against an independent haversine in unit tests (< 1 mm). |
| Vitest | 5.1.2 | **Use** | Unit tests. |
| Playwright | 1.65.1 | **Use** | Runs against the system Google Chrome (`channel: "chrome"`), so no browser download. Desktop and Pixel 7 projects. |
| ESLint + eslint-config-next | 9.39 / 16.4.6 | **Use** | Flat config. |
| Vercel | n/a | **Suitable** | Static page and datasets, a generated local MapLibre worker and a dynamic empty latency route. Node 24 and npm lockfile installation were verified in Phase 07. See [Deployment checklist](DEPLOYMENT_CHECKLIST.md). The OpenCelliD key is used only by the offline acquisition script. |
| Tailwind CSS, Zustand, Recharts, Motion, Lucide | n/a | **Deferred to Phase 02** | Not needed for an unstyled PoC. None of them conflict with React 19 / Next 16 (to be confirmed at install). |

## Performance and compatibility notes

- **Rendering:** WebGL via MapLibre. Clustering (`clusterRadius 40`, `clusterMaxZoom 13`) keeps draw calls bounded.
  The OSM snapshot is tiny. A full Tamil Nadu OpenCelliD extract would be tens of thousands of points, and MapLibre GeoJSON clustering handles about 10⁵ points in a worker.
  Beyond about 10⁵–10⁶ points, switch to pre-tiled PMTiles that the pipeline generates.
- **Radius query:** O(n) over in-memory records, with a degree-box prefilter, then exact geodesic distance. The boundary is inclusive. For about 10⁵ records this is a few ms per query.
  Add an index (kdbush/flatbush) only if measurements show a need.
- **Memory:** records are held twice, as JS objects and in the MapLibre worker. Fine at the current scale. Measure again with OpenCelliD data.
- **Mobile:** a bottom sheet replaces the desktop sidebar under 900 px. The Pixel 7 Playwright project runs the same smoke suite.
- **WebGL unavailable:** the app switches to a list or tabular fallback on unavailable WebGL or context loss.
- **Provider failure:** basemap style errors switch to a local blank style.
- **Offline basemap (08.4.3):** `src/lib/local-basemap.ts` loads `public/basemap/region.pack` whole and serves tiles, glyphs and sprites to MapLibre through the `signal-local://` protocol. Used while device-centred; see `docs/BASEMAP.md`. Dataset fetch errors show an error state with Retry.
  Overpass outages affect only data refresh, never the deployed app.

## Revisit when

- An OpenCelliD export is acquired. Measure feature count, GeoJSON size and load time. If the GeoJSON is over about 5 MB gzipped, generate PMTiles at build time.
- Multiple regions or user-defined areas are added. Consider per-region manifests (already the layout) before adding any database.

## Phase 02 additions

- UI is token-driven (`globals.css`). The map reads `--map-*` tokens at runtime (`lib/map-style.ts`).
- `MapViewport` creates the map once on a token-coloured canvas and fetches the basemap style JSON itself (positron or dark). A theme change calls `setStyle(object)`, and overlays are reinstalled on `style.load`.
  The camera, React state and data survive the swap. A failed style fetch keeps the fallback canvas.
- Cell records are drawn as same-coordinate groups (`lib/aggregate.ts`). MapLibre clusters the groups, summing their counts through `clusterProperties`.
- Study-area status for scans is computed in `lib/scope.ts`: inside, partial or outside.
- Dependencies added: `lucide-react`, `@fontsource-variable/inter`, dev `@axe-core/playwright`. Tailwind, Zustand, Recharts and Motion are still not needed.

## Phase 03 additions

- `lib/compare.ts`: pure, deterministic comparison of two assignments (optionally inside a scan). `lib/url-state.ts`: strict parse and serialise.
- URL flow: parse once on mount → validate against the dataset after load → apply → `replaceState` sync. Never `pushState`, so there are no navigation loops. Location-derived view and scan are excluded from the URL unless the user consents at share time.
- `MapViewport` gains `mode` (explore or compare), a compare source and layers, a `me` source, `moveend` camera reporting, and WebGL detection with `onUnavailable`. The same map instance serves both workspaces and theme swaps.

## India spatial engine baseline (Phase 09.3)

The Phase 09.3 engine introduced a versioned national index at **/data/india/manifest.json**. Three dataset entries identify the Geofabrik/OSM India extract, the existing Kattankulathur OpenCelliD study, and the unavailable nationwide OpenCelliD export. Each entry declares source, version, scope rectangles, acquisition completeness, provenance dates, precision, licence and partition descriptors with SHA-256, encoded and decoded size, and record count. Partition search uses measured record bounds when present. The OSM envelope describes the supported search area of the acquired extract. It is an approximation and makes no claim about national borders, mapped infrastructure completeness or radio coverage.

**Storage and query flow.** **scripts/stage-india-spatial.ts** copies the retained Phase 09.2 files locally and verifies their hashes. The 97 lossless gzip shards serve analytical queries. The PMTiles file is an independent visual artifact with its own checksum and versioned path. It thins points at low zoom and is unsuitable for exact counts. The current browser never opens that archive or issues range requests for it. Future work can add a consented visual retrieval path without changing the analytical loader.

**Network boundary.** The About dialog opens the index on demand and asks the user to select a named coarse grid region before a download. Only same-origin, whole-file GETs of manifest-owned resources are allowed. A region choice reveals that coarse region to the host. Locate Me, map motion, geometry queries and opening Passport never initiate an India shard request. Scope and coordinates stay in the client. Verified shards remain in the current tab's bounded cache. The loader tracks unavailable, outside, not loaded, loading, failed, complete empty, available and partial outcomes. It rejects bad byte counts, SHA-256, gzip, schema, provenance and record counts, revalidates after catalog replacement and discards superseded responses. The LRU limits retained decoded payload size to 16 MiB across at most 128 entries, with at most one current fetch and up to 4 MiB compressed payload per partition. Parsed objects have additional browser heap overhead.

**Source-aware analytics.** **src/lib/national-analytics.ts** runs Area Scan, Network Compare, Location Compare, Route Intelligence and Density Analysis over cache-only inputs. Circles and route corridors select candidate partitions conservatively, then apply exact point tests to deduplicated records. Source scopes are independent. An incomplete or unavailable source has a null exact count; its verified partial rows can still inform Data Confidence. Density enumerates a bounded window. The Phase 09.3 Compare and Insights screens retained the regional dataset and schemas. Their underlying geographic calculations accept a union of source regions. National evidence uses a versioned **spatial-availability** item in Passport and History with source-level accuracy metadata and no query geometry or partition identifiers. Existing v1 items remain valid.

**Registry and acquisition.** Nationwide identities preserve the raw MCC/MNC when available, historical assignments, directory corroboration and unresolved codes. A numeric collision needs the original MNC text for a unique assignment. The OpenCelliD retry remains offline until authorised after quota reset. Its script validates local evidence or runs one direct GET with byte and disk limits, then verifies gzip and CSV before retaining output. Future cellular packs use the same manifest and a fragmented Signal GeoJSON encoding. No national cellular observations were created for this phase.


## India release candidate (0.9.0-rc.1)

The default `/` workspace loads the verified national index, a whole-country OSM analytical bundle, and the original OpenCelliD study in independent static requests. The approximately 110 KiB gzip is built from all 97 retained shards, preserves the same stable IDs, and is validated with the same decoder before it reaches Explore. OSM features cluster locally at overview zoom. Area Scan, Location Compare, Route Intelligence and mapped-feature density operate over the complete cached array. The regional comparison and density views remain available, and `/regional` retains the original first view and regional OSM layer.

OpenCelliD scope is the original Kattankulathur collection boundary. OSM uses the supported search envelope of the acquired extract. The national UI shows unavailable cellular evidence outside the study area and counts the overlapping portion for partial results. The mapped-feature grid enumerates populated cells only. Passport schema v1 accepts optional source scope on newer geographical evidence and an optional OSM identifier on density entries. Historic entries remain readable.

Locate Me and subsequent device-centred analysis issue no geographically derived national data requests. Offline street detail still depends on the installed regional basemap. Browse mode retrieves ordinary online map tiles. The existing opt-in control governs online maps while the camera follows the device. There is no server-side location search and no viewport-driven PMTiles range request.
