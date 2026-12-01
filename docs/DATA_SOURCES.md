# Data sources

Checked 30 Nov 2026 against official documentation. Raw page captures were not committed;
the URLs below are the evidence.

## Summary

| | OpenCelliD (official) | OpenCelliD public mirror (Source Cooperative) | OpenStreetMap via Overpass | Tarang Sanchar (DoT) |
|---|---|---|---|---|
| Role | **Primary**: acquired via API study area in Phase 01.1 (exports returned FILE_NOT_FOUND) | Evaluated, rejected for this region | **Fallback** (acquired) | Rejected |
| What it is | Estimated positions of logical radio cells from crowdsourced measurements | PMTiles conversion of an OpenCelliD export | Contributor-mapped physical structures (towers, masts, telecom buildings) | Government EMF portal with a tower locator |
| Access | REST API + per-country CSV exports | HTTP range requests on a public PMTiles file | Overpass API (POST query) | Interactive web portal only |
| Auth | API key (free account) | None | None | No public API |
| Licence | CC BY-SA 4.0 | CC BY-SA 4.0 (inherited) | ODbL 1.0 | Disclaimer: no reproduction or distribution without DoT approval |
| Redistribution | Yes, with attribution + share-alike + "indicate changes" | Yes, same terms | Yes, attribution + share-alike for derived databases | **No** without prior approval |
| Region coverage | 1,021 cells in a 55 km² Kattankulathur study area (API). Export files unavailable on 30 Nov 2026 | **0 features** in the region (0 of 1,014 z14 tiles) | Thin: 97 elements in a test query (incl. non-telecom masts) | n/a |
| Vercel suitability | Good as a static snapshot built offline; runtime API is unsuitable (key exposure, 1,000 req/day, 4 km² box) | n/a | Good as a static snapshot; never call Overpass from the client | Not usable |

## OpenCelliD (primary)

- Docs: <https://docs.opencellid.org/docs/api/overview>, <https://docs.opencellid.org/docs/api/cells-in-area>,
  <https://docs.opencellid.org/docs/downloads/database-format>, <https://docs.opencellid.org/docs/help/troubleshooting>,
  <https://docs.opencellid.org/docs/attribution>, <https://opencellid.org/downloads.php>
- **Licence:** "OpenCellID data is licensed under CC BY-SA 4.0, including API results, dataset downloads and daily changes."
  The credit must be visible next to the map, link to the source and the licence, and state what was changed.
  Signal's credit: *Cell data from OpenCelliD, licensed under CC BY-SA 4.0. Changes: filtered to region, normalised to Signal schema v1.*
- **Auth:** API key required. Verified: `GET /cell/getInArea` without a key → HTTP 401 `{"error":"API Key not known","code":2}`;
  `GET /ocid/downloads?token=INVALID&type=mcc&file=404.csv.gz` → `{"status":"error","message":"INVALID_TOKEN"}`.
- **Limits:** 1,000 API credits per user per day (error code 7 / HTTP 429). `getInArea` returns at most 50 cells per call
  and accepts bounding boxes up to 4 km². Each export file can be downloaded twice per day. Exports are regenerated daily
  by 02:00 GMT and **only include cells seen in the last 18 months**.
- **Fields (export):** radio, mcc, net (MNC/SID), area (LAC/TAC/NID), cell, unit (PSC/PCI), lon, lat, range (m),
  samples, changeable (deprecated, always 1), created, updated (Unix s), averageSignal (deprecated, always 0).
- **Accuracy:** positions are *estimates* from crowdsourced observations. `range` is "the approximation around the
  estimated cell position, in metres". It is not a coverage radius. **API responses round coordinates to 2 decimal places for MCC 404–406 (India), about 1.1 km.**
  That rounding is documented for the API only. Whether exports are rounded has to be checked once a real export is acquired.
- **Cells ≠ towers:** the docs say area results "are logical cell records, not confirmed tower sites".
- **Freshness:** updated minutely (API) and daily (exports). Crowdsourced coverage is uneven.
- **Acquisition in Signal:** `npm run data:acquire:ocid` (needs `OPENCELLID_API_KEY` in `.env.local`) downloads the
  `404` and `405` country exports to `data/raw/opencellid/`. `npm run data:build` then filters them to the region.
  If the exports are unavailable, `npm run data:acquire:ocid-api` pulls a credit-capped study area (default Kattankulathur, 7 × 7 grid points) and checks each box for completeness.
  Runtime API calls from the app are never made.
- **Verified on real data (Phase 01.1):** all API coordinates have 2 decimals (27 distinct points for 1,021 cells). `samples` = 1 placeholder everywhere. `range` = 1,000 m for 96%. No timestamps in API responses.

## OpenCelliD public mirror (evaluated)

- <https://source.coop/smartmaps/opencellid> (UN Smart Maps Group). File `cellid.pmtiles`, 559,569,057 bytes,
  `last-modified: 2024-06-15`, made with tippecanoe v2.28.0. tilestats list 4,835,586 features.
- `npm run data:acquire:ocid-mirror` checks every z14 tile over the region bbox: **1,014 tiles checked, 0 present, 0 features.**
  Tiles over Chennai, Mumbai and Delhi are also empty at z10–z14. The mirror is a partial export with no Indian cells, so it cannot replace the official export.

## OpenStreetMap (fallback)

- Licence: <https://www.openstreetmap.org/copyright>, ODbL 1.0. Credit "© OpenStreetMap contributors". A derived database must stay under ODbL.
- Access: public Overpass API instances (<https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances>).
  overpass-api.de policy: at most 10,000 queries and 1 GB per day for one-off use, and divide by 100 for regular automated use.
  Signal runs one query per manual data refresh.
- Query (`scripts/acquire-osm.ts`): `man_made=tower|mast` with `tower:type=communication`, any `communication:mobile_phone`, any `telecom=*`.
  Lighting masts and untyped masts are left out on purpose.
- **Nature of records:** physical structures as mapped by volunteers. They carry no radio, operator network, cell ID or coverage information.
  `operator=*`, where present, usually names the structure owner (for example a tower company), not the mobile network.
  `telecom=*` facilities such as exchanges and data centres are kept but labelled as non-radio.
- **Freshness:** the Overpass snapshot is minutely. Element timestamps give the last edit, not a site survey.
- **Reliability:** during Phase 01, overpass-api.de returned "at capacity" (HTTP 502) and two other instances timed out for a while.
  The script retries across instances, and the app reads only the static snapshot.

## Tarang Sanchar (rejected)

- <https://tarangsanchar.gov.in/emfportal>, a DoT portal with a "Locate Towers in your area" feature.
- The Terms of Use/Disclaimer (<https://tarangsanchar.gov.in/EMFPortal/Home/Disclaimer>) say: *"Access to the web Portal
  does not imply a license to reproduce and/or distribute this information and no such act without the prior approval of DoT is permitted."*
  The general Website Policies page allows reproduction of website material with acknowledgement. The portal-specific disclaimer is stricter, so Signal follows it.
- There is no documented public API. Signal does not scrape the portal. Only a link to it for EMF information may be shown.

## Others considered

- **Mozilla Location Service:** CC0 cell exports. The service was retired in 2024 and Mozilla kept only the last three days of exports, so no official archive remains.
- **beaconDB:** public-domain dumps are planned but not published yet.
