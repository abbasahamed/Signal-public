# Changelog

Versions are release candidates for the JioCoder Hackathon 2026 submission. Dates are IST.

## 0.9.0-rc.2 (1 Dec 2026)

- Hide regional Kattankulathur OpenCelliD clusters below study-area zoom on India overview; show cellular layers only when zoomed into the study area or opening `/regional`.
- Distinguish geolocation permission pending, denied, acquiring position, and genuine post-grant timeouts without triggering a timeout while the browser permission prompt sits open.
- Make Explore operator filters context-aware: keep nationwide OSM `Structure type` enabled across India and collapse/disable Kattankulathur cellular filters outside the study area.

## 0.9.0-rc.1 (1 Dec 2026)

- India opens on the nationwide OpenStreetMap telecom extract. Explore loads all 3,659 features from one verified static bundle. The separate Kattankulathur study retains 1,021 cellular records.
- Area Scan, Location Compare, Route Intelligence and density distinguish mapped structures from regional cellular evidence. Passport and History preserve their source availability.
- Locate Me, recenter and private scans reuse the loaded nationwide data. The existing regional view remains available at `/regional`.

## 0.8.4-rc.8 (1 Dec 2026): Basemap publication clearance
- **Offline basemap provenance:** Rebuilt `public/basemap/region.pack` (9.53 MB, 320 entries) directly from OpenFreeMap's official downloadable planet PMTiles archive (`btrfs.openfreemap.com/areas/planet/20261122_124456_pt/tiles.pmtiles`, HTTP Range extract) and official static asset archives (`assets.openfreemap.com/{styles,sprites,fonts}`), eliminating all reliance on `tiles.openfreemap.org` for offline pack builds.

## 0.8.4-rc.7 (1 Dec 2026)

- Stability Monitor uses the preview session cookie for same-origin latency probes. Cross-origin probes omit credentials. Connection throughput remains disabled by default.

## 0.8.4-rc.6 (1 Dec 2026): Final map cleanup
- **Dataset boundary:** Hidden by default in Explore and removed repeated `CELLULAR STUDY AREA` text labels from the map. Retained an optional `Dataset boundary` toggle under *Layers and key* and contextual display in Area Scan, Location Compare, Route Intelligence, and Density Analysis using a thin, neutral dashed outline.

## 0.8.4-rc.5 (1 Dec 2026): Phase 08.4.5 final UI/UX polish
- **Compact location panel:** Redesigned `LocationStatus` as a compact status block with an explicit `Offline · private` / `Online · OpenFreeMap` badge, primary `Scan around me` action, compact secondary controls, and preserved privacy/consent disclosures.
- **Regional heading hierarchy:** Simplified the Explore heading to `Cellular study area` → `Kattankulathur` → `Chengalpattu, Tamil Nadu`, clarifying the ~55 km² cellular study area versus Chennai–Chengalpattu OSM structures.
- **Progressive operator labels:** Collision-aware, viewport-measured label placement across low, medium, and high zoom tiers; prioritises `You are here`, selected groups, and filtered major operators without overlapping controls or attribution.
- **Locate Me camera:** Neighbourhood-level zoom clamped to offline basemap coverage and `prefers-reduced-motion` support; `watchPosition` updates no longer interrupt manual panning.

## 0.8.4-rc.4 (1 Dec 2026): Phase 08.4.4 hosted regression
- **Fix:** the offline regional map was fetched with `credentials: "omit"`. On SSO-protected previews the request carried no session cookie, was redirected to the Vercel login, and the located map went blank. It now uses `same-origin`.
- Loading and failure are shown on the map ("Loading the offline map…", "Offline map didn’t load · Retry"); a failure never falls back to the online map silently.
- The release version and build commit are shown under the overview figures.

## 0.8.4-rc.3 (1 Dec 2026): Phase 08.4.3
- **Basemap stays visible after Locate me.** While the map follows your position it now uses an offline regional basemap (`public/basemap/region.pack`, 9.5 MB, OpenFreeMap / OpenMapTiles / OpenStreetMap, ODbL) instead of a blank canvas. No third-party map request depends on your position. An online map near you is available only with explicit, session-only consent, and revoking it takes effect at once. See `docs/BASEMAP.md`.
- **Honest first visit.** The map opens on the dataset's study area and says so ("Dataset study area · not your location"). Shared links are labelled "Shared link view". No location request, marker or personal scan without Locate me.
- **Compact location status.** Availability, accuracy, Scan around me, Recentre, Study area and Clear location, with the map mode and its disclosure visible; details (accuracy, privacy, Keep updating) behind a disclosure.
- **Outside the dataset.** Centred on your real position, no unrelated records, a note that there is no data (not no coverage), offline-map coverage explained, Return to study area.
- **Fixes.** A manual map-centre scan while located is no longer titled "around you". Dataset credits in the map attribution no longer go missing when the basemap loads before the dataset. The online map can no longer load in the moment between a position arriving and the offline map being ready. The About text and Passport limitation now describe operator evidence classes.
- Version and build commit shown in About and in `<meta name="signal-version|signal-commit">`.

## 0.8.4-rc.2 (1 Dec 2026): Phase 08.4.2
- Labelled Locate me and "You are here" marker; Jio and Vi directory matches with evidence classes; major operator filter and map operator labels; simplified Area Scan.

## 0.8.4-rc.1 (1 Dec 2026): Phase 08.4.1
- Current-location pointer with accuracy ring; brand-first operator identity from ITU E.212.
