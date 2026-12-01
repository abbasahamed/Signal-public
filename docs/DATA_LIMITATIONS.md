# Data limitations

These apply to every view, export and statement Signal makes.

1. **Cells are not towers.** OpenCelliD records are logical radio cells, and one site often hosts many cells (sectors, bands, technologies).
   Counts of cells must never be presented as counts of towers.
2. **Estimated positions.** OpenCelliD positions are computed from crowdsourced measurements and can be off by hundreds of metres or more.
   **Verified:** API positions for India are rounded to 0.01° (1,021 cells on 27 points), so they can be up to about 0.8 km off. Area Scan enforces a minimum radius of 1,000 m when such records are loaded.
   The cell layer covers only the Kattankulathur study area. Nationwide cellular data is unavailable. A partial scan or route reports only cellular observations within the study boundary.
3. **`range` is not coverage.** It describes uncertainty around the estimated position.
4. **Incomplete by construction.** Both sources depend on volunteers. An area with no records may simply be unmapped or unmeasured.
   **Missing records do not show a dead zone.**
5. **Density ≠ signal strength or quality.** Signal shows counts of recorded features only.
6. **Nearest recorded cell ≠ serving cell.** Phones attach to cells based on network policy, load and radio conditions.
7. **No browser signal measurement.** Web APIs do not expose cellular signal strength or cell identity in a reliable way.
8. **OSM records are structures, not networks.** No radio, operator network, frequency or status information. `operator=*`
   usually names the structure owner. `telecom=*` features (exchanges, data centres) are not radio sites.
   Way/relation positions are representative points. The nationwide bundle contains 3,659 features from the Geofabrik India extract. Its approximate search envelope describes the supported extent of the extract.
9. **Freshness.** OpenCelliD exports include only cells seen in the last 18 months. OSM `lastUpdatedAt` is the last map edit, not a survey date.
   The public OpenCelliD mirror is a June 2024 snapshot with no Indian data.
10. **Operator names.** Indian MNCs are assigned per service area and have changed with mergers. Names are shown only from a cited table, with an evidence class (official, directory match, historical / lineage, unresolved).
    Unknown codes stay as raw MCC-MNC.
11. **User location.** The browser requests a position only on explicit action. The app holds the fix in memory and reuses already loaded infrastructure for analysis. Optional online map consent permits third-party tile requests for the viewed area.
12. **Compare counts records, not quality.** Differences between assignments reflect what contributors recorded, not coverage, signal or network quality. Comparisons over a scan that crosses the study-area edge are partial.
13. **Shared links.** Links never include the device position unless the user explicitly chooses "Include my location".
14. **Diagnose measures one path, one moment.** Throughput and HTTP latency to a measurement endpoint (Cloudflare by default). Not ICMP ping, not packet loss (unmeasured), not every service, and not the operator, tower or access technology. Doctor findings are possible explanations, never definite causes.

15. **Insights counts are where records were reported, not coverage.**
    - Route corridors count OSM structures and regional OpenCelliD records separately. Density can show mapped features across India or OpenCelliD records at 0.01°-rounded positions in the regional study.
    - Zero records inside the study area means none were reported, not that there is no service.
    - Outside the study area, data was never collected.
    - Paths are straight geographic lines, not roads.
16. **Reports and history stay on this device.**
    - Connectivity Passports and saved results live in this browser's local storage, written only when you choose Save.
    - Nothing is uploaded or shared by link.
    - A report never links a connection measurement to a place. Context you type is printed as user-declared and unverified.
    - Device location is never stored or exported.
17. **Operator names are brands with an evidence class.**
    - Official and historical names come from ITU-T E.212 (2018). Brands marked "(legacy)" or "(Vi lineage)" have ended or merged.
    - Jio (405-869) and Vi (legacy Idea, 405-852) are directory matches: three public directories agree, but no regulator list names them.
    - None of these labels confirms who operates a recorded cell today, that the cell is active, or physical tower ownership. See `docs/OPERATOR_IDENTITY.md`.
18. **Your location marker shows the browser's reported position.**
    - "You are here" marks the browser's reported position. Desktop browsers estimate from Wi-Fi or network data and can be hundreds of metres off.
    - The dashed accuracy ring is the accuracy the browser reports. A heading is shown only when the browser reports one while you move.
    - The position stays in memory: it is not written to URLs, storage, reports or exports.
    - While the map is centred on you, Signal uses an offline regional basemap: street detail around the study area, coarser across the Chennai region, blank further away unless you turn on the online map (which sends the viewed area to OpenFreeMap).
    - The default view opens on the India dataset overview. The regional workspace opens on the Kattankulathur study area. Restored shared links are labelled as shared views.

