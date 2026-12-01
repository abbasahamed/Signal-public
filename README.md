# Signal

**Understand your connection.**

Signal is a map-first telecom infrastructure explorer and client-side connection diagnostics application for India. It combines nationwide OpenStreetMap telecom features with a separate OpenCelliD study around Kattankulathur. Built for JioCoder Hackathon 2026.

- [Current public release · v0.8.4-rc.8](https://signal-alpha-dusky.vercel.app)
- **India release candidate** · v0.9.0-rc.2
- **Source Licence:** [MIT License](LICENSE) (datasets, basemap tiles, map styles, and fonts retain their respective licences below)

![Signal Explore showing mapped telecom features across India](docs/screenshots/readme/india-overview.webp)

| Chennai | Mumbai | Delhi |
| --- | --- | --- |
| ![Chennai Explore and mapped telecom scan](docs/screenshots/readme/india-chennai.webp) | ![Mumbai Explore and mapped telecom scan](docs/screenshots/readme/india-mumbai.webp) | ![Delhi Explore and mapped telecom scan](docs/screenshots/readme/india-delhi.webp) |

The city views use public city-centre coordinates. Explore shows **3,659 mapped features** from the India extract, with **1,021 cellular observations** available only in the Kattankulathur study. The regional workspace remains available at `/regional` in the India candidate.

## Problem Statement

Mobile users and field engineers rarely have a single place to inspect both **recorded local telecom infrastructure** and **live HTTP connection behaviour** without surrendering location privacy or misinterpreting crowdsourced maps as coverage guarantees. Crowdsourced cell databases contain rounded coordinates, historical operator codes, and unmapped gaps, while standard speed-test tools report headline numbers without explaining latency under load, jitter, or methodological limits.

Signal separates what is **recorded in public datasets** from what is **measured on the current HTTP path**, presents explicit confidence and scope boundaries, and keeps all device location and investigation history on the user's device.

## Product Overview

Signal runs as a static-first Next.js application paired with a minimal, empty-body same-origin latency endpoint (`/api/measure/latency`). A versioned, SHA-256-verified static bundle loads the whole OSM extract once. MapLibre GL JS renders the data, and geodesic queries run in the browser. Location-centred views reuse that bundle.

### Four Workspaces

| Workspace | Purpose | Key Capabilities |
|---|---|---|
| **Explore** | Inspect recorded infrastructure | Clustered OpenCelliD cells and OpenStreetMap (OSM) telecom structures, radio/operator filtering, Area Scan (minimum 1 km radius for 0.01°-rounded cells), and study-area scope status (`inside`, `partial`, `outside`). |
| **Compare** | Contrast assignments and areas | **Network Compare** contrasts two operator/assignment selections (shared vs. exclusive positions); **Location Compare** contrasts two user-selected areas with **Data Confidence** dossiers. |
| **Diagnose** | Measure the active HTTP path | **Stability Monitor** (same-origin `/api/measure/latency` jitter and latency series), **Stability-based Connection Doctor** and **Activity Readiness** with insufficient-evidence states where needed. Download and upload throughput are disabled in this release. |
| **Insights** | Analyse corridors and density | **Route Intelligence** (straight-line waypoint corridor analysis with per-segment record counts) and **Density** grids for mapped OSM features or the regional cellular study. |

<details>
<summary>Reference screenshots from the regional workspace</summary>

| Explore (Dark · Kattankulathur) | Locate Me (Chennai Central landmark · Offline Map) |
|---|---|
| ![Explore dark theme over Kattankulathur](docs/screenshots/readme/explore-desktop-dark.webp) | ![Explore Locate Me at Chennai Central landmark using offline regional basemap](docs/screenshots/readme/explore-located-offline.webp) |

*Locate Me above uses a synthetic **Chennai Central** (`13.0827° N, 80.2707° E`) landmark fixture to demonstrate the offline regional basemap and honest outside-dataset notice (`~33.2 km` from Kattankulathur; zero fabricated cellular records).*

| Location Compare (Kattankulathur study area) | Route Intelligence (5.87 km Kattankulathur corridor) |
|---|---|
| ![Location Compare in Kattankulathur study area](docs/screenshots/readme/compare-locations.webp) | ![Route Intelligence 5.87 km corridor in Kattankulathur](docs/screenshots/readme/insights-route.webp) |

| Diagnose (30s Stability Monitor · Throughput Disabled) | Mobile Explore (390px · Kattankulathur) |
|---|---|
| ![Diagnose 30-second Stability Monitor session](docs/screenshots/readme/diagnose-ready.webp) | ![Mobile Explore 390px over Kattankulathur](docs/screenshots/readme/mobile-explore.webp) |

</details>

### Connectivity Passport & Local History

Users can capture immutable, deep-frozen **Evidence Snapshots** from any workspace into a **Connectivity Passport** (`schema: "signal.passport"`, `version: 1`) stored in `localStorage` only on explicit Save:

- **Exports:** Validated JSON, RFC 4180 CSV (with spreadsheet formula-injection neutralisation), and an A4 print/PDF stylesheet.
- **Privacy Controls:** One-click **Exclude location details** strips selected coordinates, place labels, and user-authored text while preserving aggregate counts and public dataset source credits.

![Connectivity Passport](docs/screenshots/readme/passport.webp)

## Architecture

```mermaid
flowchart LR
  subgraph Offline["Offline Data Pipeline"]
    A["scripts/acquire-*.ts<br/>(OSM Overpass + OpenCelliD API)"] --> B["scripts/build-dataset.ts<br/>(normalise, validate, dedupe)"]
    B --> C["public/data/chennai-chengalpattu/<br/>ocid.geojson, osm.geojson, manifest.json"]
  end

  subgraph Client["Browser Application (Next.js Static + MapLibre GL)"]
    C -->|fetch + SHA-256/manifest| D["Explore · Compare · Insights<br/>(Turf geodesic + client filters)"]
    D --> E["Connectivity Passport & History<br/>(localStorage, JSON/CSV/A4 Print)"]
    F["Diagnose & Stability Monitor"] -->|GET/HEAD bytes=0| G["/api/measure/latency<br/>(Dynamic Next.js route, empty 200)"]
    F -.->|"Disabled by default<br/>(requires self-hosted origin)"| H["Authorised Throughput Origin<br/>(/__down, /__up)"]
  end
```

## Technology Stack

- **Framework:** Next.js 16.4.6 (App Router, Turbopack), React 19.3.1, TypeScript 5.9
- **Mapping & Geospatial:** MapLibre GL JS 6.20.0 (local worker build step), `@turf/distance`, `@turf/circle`, OpenFreeMap (Positron and Dark basemaps, plus a 9.5 MB offline regional extract)
- **Diagnostics Engine:** `@cloudflare/speedtest` 1.17.0 (lazy-loaded on demand; throughput disabled unless explicitly configured)
- **Typography & Icons:** `@fontsource-variable/inter`, `lucide-react`
- **Testing & Quality:** Vitest 5.1.2 (227 unit tests), Playwright 1.65.1 + `@axe-core/playwright` (274 browser tests), ESLint 9

## Local Setup & Commands

Requires **Node.js ≥ 20.9** (verified on Node 24.x and 26.x) and Google Chrome for Playwright browser tests.

```bash
npm ci
npm run dev            # http://localhost:3000 (copies MapLibre worker via predev)
```

### Verification Commands

```bash
npm run typecheck      # TypeScript check (tsc --noEmit)
npm run lint           # ESLint
npm test               # 227 Vitest unit tests
npm run build          # Production build (copies MapLibre worker via prebuild)
npm run test:e2e       # 274 Playwright browser tests (36 intentional skips)
```

### Offline Data Pipeline (Optional)

The committed snapshot in [`public/data/chennai-chengalpattu/`](public/data/chennai-chengalpattu/manifest.json) is ready to serve without API keys. To re-acquire raw data locally:

```bash
cp .env.example .env.local   # Set OPENCELLID_API_KEY for OpenCelliD acquisition
npm run data:acquire:osm
npm run data:acquire:ocid-api
npm run data:build
npm run data:scan
```

## Dataset Sources & Licensing

| Layer | Records | Scope | Licence & Attribution |
|---|---|---|---|
| `ocid.geojson` | 1,021 estimated cells (27 positions) | Kattankulathur study area (`80.006, 12.786` to `80.074, 12.854`) | [OpenCelliD](https://opencellid.org), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changes: filtered to region, normalised to Signal schema v1, ITU E.212 assignee names added. |
| India OSM bundle | 3,659 mapped telecom features | Supported search envelope of the Geofabrik India extract | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). [Dataset notices](public/data/india/NOTICE.md) |
| `osm.geojson` | 72 mapped telecom structures | Chennai–Chengalpattu region (`79.85, 12.55` to `80.40, 13.35`) | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). |
| Basemap | Vector tiles & offline extract | Global (online) / regional extract (offline) | [OpenFreeMap](https://openfreemap.org) © OpenMapTiles, data © OpenStreetMap contributors ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)). See [Third-Party Notices](public/basemap/THIRD_PARTY_NOTICES.md). |

## Measurement Methodology

- **Default Mode (`NEXT_PUBLIC_MEASUREMENT_PROVIDER=same-origin`):** **Stability Monitor** sends empty `GET /api/measure/latency?bytes=0` probes to the Signal deployment (`Cache-Control: no-store`).
- **Throughput Disabled:** **Connection Test** throughput (`/__down`, `/__up`) is disabled in this release (`NEXT_PUBLIC_SPEED_TARGET` unset). Enabling throughput requires an explicit `self-hosted` provider configuration pointing to an operator-authorised HTTPS origin.
- **Metrics:** Stability timings describe empty HTTP requests to the Signal deployment. Variation is the mean absolute difference between consecutive successful requests. Packet loss is unmeasured. See [Measurement Methodology](docs/MEASUREMENT_METHODOLOGY.md).

## Privacy Guarantees & Limitations

### Privacy Guarantees
- **User-initiated geolocation:** Device location is requested only on explicit user action, held strictly in React state and local map layers, and omitted from automatic URL updates, evidence snapshots, and external basemap requests (while the camera follows your location, Signal switches to an offline regional basemap served from its own origin, so no third-party map request depends on where you are; the online map near you needs separate, explicit consent. See [docs/BASEMAP.md](docs/BASEMAP.md)).
- **Local report storage:** Signal has no application database for probe results, locations or reports. The hosting provider can retain ordinary invocation metadata.
- **Strict security headers:** `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: geolocation=(self), camera=(), microphone=()`, and restrictive CSP directives.

### Key Limitations (Disclosures)
1. **Regional cellular dataset & approximate reported coordinates:** The OpenCelliD layer covers only the Kattankulathur study area at `0.01°`-rounded coordinates (27 distinct points, up to ~0.8 km positional uncertainty). Areas outside were not queried.
2. **Infrastructure records are not measured coverage:** OpenCelliD and OSM records show where infrastructure or crowdsourced observations were recorded—not RF signal strength, serving cell identity, or cellular coverage. Zero records inside the study area do not indicate a dead zone.
3. **Historical network assignments:** Operator labels use the 15 December 2018 ITU E.212 Operational Bulletin ([OB 1162](https://www.itu.int/pub/T-SP-OB.1162-2018)). Indian MNCs are assigned per service area and have changed through mergers.
4. **Throughput currently unavailable:** Live download/upload throughput testing is disabled until an operator-authorised self-hosted measurement endpoint is deployed and verified.
5. **Browser HTTP latency is not ICMP ping:** Diagnose and Stability Monitor measure HTTP TTFB-derived path latency to an endpoint at a single moment—not ICMP ping, packet loss (unmeasured), or cellular coverage.

See [Data Limitations](docs/DATA_LIMITATIONS.md) for the complete list.

## Future Roadmap

- **Throughput endpoint:** Deferred. An operator-authorised endpoint and verified resource limits are prerequisites.
- **Nationwide cellular data.** A verified nationwide OpenCelliD export is pending.
- **Cross-Browser & Field Validation:** Extend automated and manual verification beyond Chromium desktop/mobile emulation to Firefox, Safari, and physical mobile devices.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Product Brief](docs/PRODUCT_BRIEF.md)
- [Data Sources](docs/DATA_SOURCES.md) & [Data Contract](docs/DATA_CONTRACT.md)
- [Geospatial Methodology](docs/GEOSPATIAL_METHODOLOGY.md) & [Measurement Methodology](docs/MEASUREMENT_METHODOLOGY.md)
- [Report Schema](docs/REPORT_SCHEMA.md) & [Deployment Checklist](docs/DEPLOYMENT_CHECKLIST.md)
- [Basemap & Location Privacy](docs/BASEMAP.md) · [Third-Party Notices](public/basemap/THIRD_PARTY_NOTICES.md)
