# Geospatial methodology (Insights, Phase 05)

Code: `src/lib/route.ts`, `src/lib/density.ts`, `src/lib/insights-geo.ts`. All functions are pure and deterministic, and are unit-tested in `tests/unit/route-density.test.ts`.

## Data used

| Layer | Records | Notes |
|---|---|---|
| OpenCelliD | 1,021 | Logical cells (not towers) at 27 reported coordinates |
| OpenStreetMap | 72 | Mapped structures, counted separately |

- **Collection area.** OpenCelliD records were collected only inside the API study area bbox `[80.006, 12.786, 80.074, 12.854]`, about 55 km².
- **Precision.** Coordinates are rounded to 0.01°.
- **Operators.** Operator names are historical ITU E.212 assignees (2018).
- **Never inferred.** No signal strength, coverage or timestamps.

## Route Intelligence

**Path.**
- A manually drawn polyline: straight great-circle legs between waypoints. It is not road navigation and uses no routing API.
- Limits: 2–25 waypoints, at most 100 km in total.
- Waypoints are stored at 5 decimal places.

**Distances.**
- Great-circle distances on a sphere of R = 6,371,008.8 m (Turf's mean radius).
- Point-to-leg distance uses spherical cross-track and along-track formulas, clamped to the leg's endpoints.
- These are checked against a brute-force geodesic search in the unit tests (< 0.5 m), and against independent haversine sampling in the browser tests.

**Corridor.**
- A reported coordinate is inside the corridor if its distance to the path is ≤ the half-width (inclusive).
- Presets: 1, 1.5, 2 and 3 km. The allowed range is 250 m–5 km.
- The minimum is 1 km here, because a 0.01° rounded position can be up to about 780 m from the true position.

**No double counting.**
- Each reported coordinate is counted once. It is assigned to the one segment that contains its closest point on the path; ties go to the earliest leg.
- Records are the cell records at the counted coordinates. Reported-coordinate counts are shown separately.

**Segments.**
- Fixed 1 km pieces measured from the start, with the remainder in the last piece. Reproducible for the same path.
- At most 100 segments; longer paths get longer segments.

**Dataset availability.**
- Each segment is sampled every 50 m along the path. Each sample's corridor disc is tested against the collection bbox: inside, partial (crosses the edge) or outside.
- A segment is *inside* if all samples are inside, *outside* if all are outside, and *partial* otherwise.

**Evidence labels** (no sparse category, so no threshold is used):

| Label | Meaning |
|---|---|
| Records found | Available data, ≥ 1 record |
| No matching records in available data | Available data, 0 records. Not "no coverage" |
| Partial dataset intersection | The corridor crosses the edge of the collection area |
| Outside available dataset | Never collected |

**Also reported:**
- Technology and network-assignment distributions of the corridor records.
- The nearest reported coordinate to each segment and to the path, including coordinates outside the corridor.
- OpenStreetMap structures within the corridor, as a separate count.

**Never used:** "good or bad signal", "dead zone", "predicted coverage". Nearby records do not imply usable connectivity.

## Recorded-cell density

**Grid.**
- Square cells in latitude and longitude, aligned to the source's 0.01° lattice.
- Edges fall half-way between lattice points (…x5), so each reported coordinate lies inside exactly one cell.
- Lattice maths uses integer hundredths of a degree.

**Units.**
- 0.01° cells: about 1.2 km² at 12.8° N, with one reported coordinate each.
- 0.02° cells: about 4.8 km², with up to four reported coordinates.

**Values.** Each cell shows:
- the count of actual records, and the distinct reported coordinates, shown separately;
- the radio and operator breakdown;
- how the cell relates to the collection bbox: inside, partial (dashed edge) or outside.

Every cell touching the collection area is shown, including empty ones.

**Classes:** 0, 1–9, 10–49, 50–99 and 100+ records per cell. These are fixed and documented, not quantiles.

**Map.**
- The fill opacity steps by class, and the count is printed in the cell, so the reading never relies on colour alone.
- The area outside the loaded dataset is dimmed, and the study-area boundary is dashed and labelled.

**Not:** signal strength, coverage quality, capacity, or a count of physical towers.

## Rendering

**Corridor.**
- Drawn as a line whose width equals 2 × half-width in metres at every zoom (Web Mercator, 512 px tiles, at the path's mean latitude), with round caps and joins. That is the buffer shape.
- Fills are opaque mixes placed beneath the basemap's roads and labels, because a translucent line darkens where it overlaps itself.
- Mercator scale varies by < 0.2% across the study area.

**Display only.** The map is display. Inclusion is always computed geodesically, never in screen space.

**Path style shows availability:**

| Availability | Line |
|---|---|
| Inside | Solid cobalt |
| Partial | Dashed |
| Outside | Dotted grey |

**Markers.**
- Start: open ring, labelled "Start". End: filled, labelled "End". Waypoints between: small rings.
- Counted coordinates use the Explore marker grammar (area ∝ records).

**Performance.**
- Analysis recomputes only when its inputs change: path, corridor, filters or data.
- While a waypoint is dragged, only the overlay moves. The analysis runs once, on release.
- Typical cost is under a few milliseconds (27 coordinates).

## Sharing and privacy

**Link parameters.** `w=insights`, `im=density`, `route=lat,lon;…`, `cw=<metres>` and `grid=2`.
- `route` is strict: 2–25 points, 5 decimals, valid range, non-zero length and ≤ 100 km. Anything malformed rejects the whole route, and a notice says so.
- Only a finished, user-drawn path is written to the URL.

**Device location.** Waypoints and comparison areas come from explicit manual choices. While the camera depends on browser geolocation, Signal leaves the camera and device-derived scan centre out of automatic URL updates, switches to the offline regional basemap (no external map requests), and omits that centre from saved evidence. Returning to the study area restores the online basemap. The share dialog can include the private view only on explicit request.

## WebGL fallback

Without WebGL:
- The panel keeps the coordinate editor, summary and segment list.
- The map region shows a segment table or a density table.

## Location Compare (Phase 05.1, `src/lib/location-compare.ts`)

**Areas.**
- Two geodesic circles, A and B, set by map click, coordinates or a reported location.
- Each has a label of 1–40 characters (letters, digits and basic punctuation).
- Radius: 1, 2 or 5 km presets. The allowed range is 250 m–10 km, with a minimum of 1 km for 0.01° data.
- The radius is shared by default. Unequal radii are an explicit opt-in, and the results then explain the unequal areas.

**Inclusion.** A record counts if the haversine distance from the centre to its reported position is ≤ r (inclusive). This uses the same `recordsWithinRadius` as Area Scan.

**Overlap.**
- Records are matched by id: both, only A, only B and union. Each record is counted once per category, never twice in the union.
- Coordinates are split the same way.

**Geometry.**
- Area: spherical cap, 2πR²(1 − cos(r/R)).
- Shared area: the circle–circle lens, using the geodesic centre distance.
- Share inside the collection bbox: a deterministic 121 × 121 lattice, about ±1%.

**Per-km².** Records divided by the part of the circle inside the study area. This is descriptive only. Dataset completeness is unknown, so neither raw counts nor densities indicate network quality.

**Uncertainty.** Records within 780 m of the circle edge are reported separately, inside and outside. 0.01° rounding could move them across the edge.

**Map.**
- A: solid line. B: dashed line. Both have translucent fills, so the lens shows where they overlap.
- Centre markers are labelled. Reported coordinates use the existing A / B / A+B marker grammar.
- No coverage is drawn.

## Data Confidence (`src/lib/evidence.ts`)

**What it is.** A per-selection dossier of measurable source facts, each with a status: *available*, *partially available*, *outside dataset* or *unknown / not measured*. There is no overall score or percentage.

**OpenCelliD facts:**
- acquisition date;
- collection area, and the selection's intersection with it;
- completeness, always "Not measured": being inside the area does not mean every cell is recorded;
- record and coordinate counts;
- coordinate precision;
- the source's range estimate;
- ITU 2018 assignment, with the resolved share;
- timestamps, measurement counts and attributes not provided.

**OSM facts:** snapshot date and age, extract area, structure count, completeness (unknown) and position accuracy (unknown).

**Measurements:** "Connection quality: not measured for this location". Diagnose results are never linked to a place.

**Where it opens:** Explore (whole dataset, or the current Area Scan), Compare (study area or scan; Location A and B), and Insights (route corridor, or density cell or grid).

## Device location (Phase 08.4.1, `src/lib/device-location.ts`)

**Request.** Location is requested only when you press Locate. Continuous updates (`watchPosition`) run only after you choose "Keep updating"; the watcher is cleared on stop, on clear, and on unmount.

**Marker:**
- A cobalt dot in a white ring with a soft shadow, drawn above every overlay.
- The accuracy ring is a geodesic circle of the browser-reported `coords.accuracy` in metres. It is omitted when no accuracy is reported.
- A heading wedge appears only when `coords.heading` is reported and speed is at least 1 m/s.
- A fix older than 2 minutes (when not updating) is labelled as possibly out of date.

**Scan Around Me.** The scan is centred on the reported position. Nearest-coordinate distances are straight-line haversine estimates to rounded (0.01°) record coordinates. They are not distances to towers, and not the serving cell.

**Privacy.** The private camera (Phase 07, revised in 08.4.3) swaps to the offline regional basemap as soon as a position is acquired and before the camera moves, including on recentre. The online map near you needs explicit, session-only consent (see `docs/BASEMAP.md`). The position is local GeoJSON only; it is never in URLs, storage, snapshots, exports or measurement requests.

