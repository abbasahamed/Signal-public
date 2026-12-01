# Signal design system

## Art direction: Precision Editorial (Phase 03.1)

Signal is an **Operate** surface (Impeccable's term), so its ambition shows as precision and restraint.
The map is the canvas, and a right-hand **dossier panel** reads like an editorial page: one strong heading, one hero figure, tabular secondary figures, hairline rules, and progressive disclosure for everything advanced.
Colour is graphite or porcelain with one cobalt accent. Interest comes from **typography and cartography**, not effects.
Rejected alternatives (floating-glass "cartography" and a dense "intelligence workspace") are documented in `reports/PHASE_03_1_DESIGN_AUDIT.md`.

| Role | Light: porcelain and ink | Dark: graphite and cobalt |
|---|---|---|
| canvas / surface / elevated | `#F3F4F6` / `#FFFFFF` / `#F1F2F4` | `#101214` / `#16191C` / `#1D2125` |
| rule / border-strong | `#E3E6EA` / `#CDD2D8` | `#252A30` / `#343A42` |
| text / secondary / tertiary | `#15171B` / `#555C66` (7.0:1) / `#737A84` (meta) | `#F4F5F7` / `#A4ABB5` (7.6:1) / `#7E8690` (meta) |
| accent / accent-text / on-accent | `#2857D9` / `#2350CC` / `#FFFFFF` | `#729AFF` / `#8EAEFF` / `#0D1016` |

**Type roles** (Inter Variable, self-hosted, one family):
- display 30 px (mobile 22) at weight 700 and −0.028 em, for workspace headings;
- hero figure 40 px (mobile 34) at 650 and −0.035 em, tabular;
- secondary figure 22 px at 620;
- section title 15 px at 650;
- body 14–14.5 px; meta 12.5–13 px.
There are no eyebrow labels: context goes in a **subline under the title**.

**Desktop layout:** a 56 px header (mark and wordmark, workspace tabs with an ink underline, centred search, compact utilities). The map takes the left; the panel sits right at `clamp(360px, 28vw, 420px)`.
**Panel order:** heading → figures → one-line integrity note → Area Scan (presets, primary button, custom radius) → Radio → disclosures (*Operator and structure type*, *Layers and key*, *Reported coordinates*) → sources.
**Mobile:** the floating search bar and bottom navigation (active item marked by a short accent rule). The sheet peeks at 168 px with heading and figures; the half state leads with figures and actions.

**Cartography** (`src/lib/map-style.ts` `CARTOGRAPHY`): the OpenFreeMap Positron and Dark styles are recoloured layer by layer.
- Dark: graphite land `#15181C`, slate water `#1C2836`, roads `#2B3139` to `#4A5361`, labels `#A8B0BA` / `#D5DAE0` with halos.
- Light: porcelain land `#E9EBEE`, water `#BCD0E2`, parks `#D8E3D3`, white roads with `#C3C9D1` casings, ink labels.

**Markers:**
- **Cell locations:** solid discs whose *area* is proportional to the record count (`r = min(20, 8 + (√n − 1)·0.8)`), with a 2 px canvas ring and counts.
- **Clusters:** hollow rings.
- **OSM towers and masts:** filled **diamonds**; **telecom facilities:** hollow squares (canvas-generated icons).
- **Compare:** discs with the letters **A**, **B** or **A+B**.
- **Study area:** a 1.5 px dashed cobalt line with a line-placed `CELLULAR STUDY AREA` label and no fill.
- **Selection:** ink ring at the marker radius + 5 px.

**Browser surfaces:** `accent-color`, `caret-color`, scrollbar colour and selection are themed from the palette.

**Diagnose (Phase 04):** a full-width page over the mounted map.
- Layout: 36 px heading and lede on the left; the start control and consent text on the right.
- Throughput: 64 px figures (40 px on mobile), each over a strip of real per-request samples (accent for download, ink for upload).
- Latency: a five-cell hairline metric row, then a dot plot of real samples with median ticks.
- Doctor findings: hairline rows with a severity word (no badge), evidence figures, explanation, "Try:" action and a muted limitation.
- Methodology in a disclosure.
- Empty values show as muted "—", never 0. No speedometers, gauges or animated counters.

---

## Earlier foundations (Phases 02–03)

The application is the hero: a map-first workspace with one calm surface for context.
Influences: Apple Maps (hierarchy and approachable controls), Mapbox (quiet cartography under precise overlays), Linear (dense, exact surfaces).
Nothing decorative: every colour, number and bar encodes something real.

## Tokens (`src/app/globals.css`)

All UI and **map paint** colours come from CSS custom properties on `<html data-theme>`. `src/lib/map-style.ts` reads the `--map-*` tokens at runtime, so the map and the UI never drift apart.

| Role | Light (Porcelain & Cobalt) | Dark (Obsidian & Electric Blue) |
|---|---|---|
| canvas / surface / elevated | `#F6F7F9` / `#FFFFFF` / `#EEF1F5` | `#0B1017` / `#121922` / `#1A2430` |
| border / border-strong | `#E3E7EC` / `#CDD4DD` | `#222D3A` / `#2F3D4D` |
| text / secondary / tertiary | `#181C22` / `#5D6876` / `#7C8694` | `#F1F5F9` / `#98A8BB` / `#718196` |
| accent / accent-text / on-accent | `#246BEB` / `#1F5FD6` / `#FFFFFF` | `#5487F5` / `#7FA6F8` / `#0B1017` |
| map: cell / cluster / structure / facility | `#246BEB` / white + `#8D98A6` ring / `#C2410C` / hollow `#6B7684` | `#5F8FF7` / `#1C2735` + `#6E7F94` ring / `#F59E4B` / hollow `#8C9AAB` |

Refinements to the brief's starting palette:
- Dark surface moved from `#151E29` to `#121922` so the panel separates from the elevated `#1A2430` controls.
- Light secondary text darkened to `#5D6876` so it reaches ≥ 5:1 on elevated surfaces.
- Separate `accent-text` tokens keep link and label contrast ≥ 5.4:1. In dark mode the text on accent fills is `#0B1017`, because white on `#5487F5` is only about 3.6:1.
- Tertiary text is used only for non-essential meta.

Other scales: spacing on a 4 px grid (`--space-1…8`); radii 4/6/8/12 px, kept small; type 11.5–26 px; weights 430/520/620/720.
Motion: 120/180/260 ms with `--ease-out: cubic-bezier(.23,1,.32,1)` and a sheet curve `cubic-bezier(.32,.72,0,1)`.
Shadows: two elevations plus a sheet shadow. Focus: a 2 px surface gap and a 2 px accent ring on every interactive element (`:focus-visible`).

## Typography

Inter Variable is self-hosted through `@fontsource-variable/inter`, so there are no third-party font requests. The `cv11` and `ss03` features are on, and `.num` adds tabular figures for every statistic and coordinate.
Headlines use negative tracking: −0.018 em for the region title, −0.028 em for detail titles. Section titles are 13.5 px semibold in sentence case, never small uppercase with wide tracking. Overview title: 22 px bold; detail titles: 24 px bold; metric figures: 24 px at weight 650.

## Brand

`SignalMark` (`src/components/Brand.tsx`, `src/app/icon.svg`) is a scan radius: a circle (the area), a centre point (a reported location) and the measured radius line.
It was drawn for Signal, not taken from a Wi-Fi glyph. It is one colour (`currentColor`) and holds up at 16 px. The wordmark is bold lowercase `signal.` with an accent full stop.

## Components

| Component | File | Notes |
|---|---|---|
| AppShell (top bar, workspace, bottom nav) | `src/app/Explore.tsx` + `app.css` | One DOM. CSS switches between the sidebar (≥ 900 px) and the sheet layout (< 900 px) |
| Navigation | `components/controls.tsx` | Explore is live. Compare and Insights are `aria-disabled`, with a tooltip and an announced toast |
| MapViewport | `components/MapViewport.tsx` | Created once. A theme change swaps only the basemap and reinstalls overlays on `style.load` |
| MapControl | `controls.tsx` `MapControls` | Zoom, fit study area, pick scan centre, scan map centre |
| SearchControl | `controls.tsx` | ARIA combobox over loaded records. No external geocoder |
| ContextPanel / BottomSheet | `controls.tsx` `BottomSheet` | Sidebar on desktop. On mobile, a three-state sheet (peek, half, full) with drag, tap or keyboard |
| LayerSelector, FilterControl, SegmentedControl, IconButton, Tooltip | `controls.tsx`, `ui.tsx` | Native inputs where possible; radiogroup with arrow keys |
| Metric, DataBreakdown | `ui.tsx` | Tabular numerals. Bars scale to real counts; unresolved operators are muted |
| SourceAttribution | `controls.tsx` | Panel footer plus MapLibre source attribution, always on the map |
| EmptyState, ErrorState, LoadingState | `ui.tsx` | `role="status"` / `role="alert"`; skeleton loading |
| ThemeControl | `controls.tsx` + `hooks.ts` | Auto/Light/Dark, persisted (`signal-theme`), with a boot script that prevents a wrong-theme flash |
| AboutDialog | `controls.tsx` | Native `<dialog>` with focus trap. Holds the limitations and full attribution |

## Interaction rules (Phase 02.1)

- **Touch:** on `pointer: coarse`, segmented options are 40 px; buttons, selects and the back control are 44 px; search results are 48 px.
- **Hover** styles live in `@media (hover: hover) and (pointer: fine)`, so tapping never leaves a sticky state.
- **Tooltips:** 450 ms initial delay. Within 600 ms of the previous one closing, the next opens instantly with no transition.
- **Sheet:** tap cycles through the states. A drag of more than 40 px, or a flick faster than 0.3 px/ms, moves one state. Past the top edge the drag damps at ×0.2. Only the primary pointer counts, and `pointercancel` releases the drag.
  In peek, content after the heading and metrics fades out. Focus inside the sheet opens it to half.
- **Panel views** reset scroll to the top. The Area Scan controls are a `<form>`, so Enter scans the map centre.
- **Copy:** no `A · B · C` meta strings. Distances are trailing tabular values.

## Map language

- **Accent disc with a count:** cell records that share one *reported* (rounded) coordinate. Positions are never moved or jittered.
- **Neutral disc with a ring:** several reported locations grouped at the current zoom (MapLibre clustering on the groups, summing record counts).
- **Orange point:** OSM tower or mast. **Hollow grey ring:** OSM telecom facility, which is not a radio site.
- **Dashed blue rectangle:** the cellular study area, taken from the manifest `scope`.
- **Selection:** a ring at the marker's radius + 4.5 px over a soft accent halo (+9 px, 16 % opacity). **Hover:** marker stroke 1.5 → 3 px via feature-state.
- **Legend:** a floating translucent panel on desktop (78 % surface, 14 px backdrop blur, the only translucent surface); inline in the sheet on smaller screens.
- The basemaps are OpenFreeMap Positron (light) and Dark, tuned to the tokens: background, water, softened POIs, and `#000` strokes replaced by `--map-major-road`.

## Compare (Phase 03)

- Tokens `--cmp-a` (blue), `--cmp-b` (magenta) and `--cmp-shared` (neutral), each with an `-ink` pair. Always paired with the letters **A**, **B** or **A+B** (`SideBadge`, map labels), so colour is never the only identifier.
- Panel order: heading → neutral lede → stacked selectors with swap → area (study area or Area Scan) → side-by-side table (tabular figures) → technology bars (% of each side) → coordinate overlap bar → per-coordinate list. There are no charts beyond proportional bars.
- Copy never ranks: "recorded cells", "historical ITU network assignments", "More records is not more coverage, a stronger signal or a better network".
- **Map unavailable:** a caution notice plus a searchable list in the map region, with the same row component and attribution line.

## Insights (Phase 05)

**Panel.** Right dossier, in this order: title and mode selector (Route / Recorded-cell density), then the path editor bar (primary action plus Undo/Clear, or Edit/Fit/Clear), then the figures (hero path length, records, coordinates), then corridor presets, then the segment list, then the distributions.
- On mobile, the editor bar is the second child, so it stays visible at peek while waypoints are tapped on the map.

**Map.**
- Corridor: opaque cobalt-tinted band with a 1.5 px edge, beneath roads and labels.
- Path line styles: solid (inside), dashed (partial), dotted grey (outside).
- Selected segment: graphite casing.
- Start: open ring "Start". End: filled "End".
- Counted coordinates: the Explore marker grammar.
- Density: cobalt fill steps with printed counts, dashed edges on partial cells, and a dimmed outside-dataset mask.

**Glyphs.** Availability is also marked with a non-colour glyph: filled, half or hollow-dotted.

**Vocabulary.** "records", "reported coordinates", "corridor", "segment", "dataset availability". Never signal, coverage, dead zone or towers.

## Location Compare and Data Confidence (Phase 05.1)

**Compare header.** A Networks / Locations selector.

**Location mode.**
- Before both areas are set: A/B editors with label, Set on map, coordinates and reported-location select, plus the radius control.
- After both are set: a compact A/B strip (Edit, Swap, Fit) followed directly by the side-by-side table.
- The table's hero row is cell records. Below it: coordinates, per-km² (descriptive), area, scope, OSM and near-boundary counts.
- Then the overlap split, technology bars, the assignment table, a Connection quality note with a link to Diagnose, and Data confidence.

**Data Confidence.** A dialog laid out as a source dossier: label, value and status rows with hairline rules. Statuses use glyphs (filled, half, dotted). There are no badges or scores.

## Connectivity Passport (Phase 06)

**Access.** A full-screen report workspace opened from the topbar document icon and from "Add to Passport" actions. It is not a navigation destination.
- On desktop: settings column (title, summary, declared context, evidence list with include, rename and reorder, sections, privacy, exports) beside the document preview.
- On mobile the two stack.

**Document.**
- Wordmark header and a 2 px rule.
- Numbered sections (01…), which are a real sequence.
- Large tabular figures in a 4-up grid with hairline dividers; compact key–value and data tables.
- Restrained cobalt meters and a stability sparkline.
- TEST DATA bars in danger red. User-declared context in a caution-tinted aside.

**Print.** Forced light document on A4. Only the document prints.

**History.** A chronological list grouped by day: time, kind, title and factual summary, with Open, Add, JSON and Delete. Clear all needs inline confirmation.

## Product finish (Phase 06.1)

**Header.** Wordmark, then workspace tabs (ink underline), then search, then a labelled **Passport** control and the utility icons (link, about, theme), separated by a hairline.
- Passport shows the draft count when the draft has items.
- On phones Passport becomes an icon with a small count, and search shows only "Search" so it never truncates.

**No side-bar accents on boxes.** Notices (TEST DATA, user-declared context) use a full hairline border with a tint. The selected segment row uses a full 1 px accent outline.

**Empty measurement states** say "Not measured yet" in body type. No oversized placeholder dashes.

**Motion.** The report workspace gets one 160 ms opacity and 4 px entrance; dialogs keep their pop-in. Both are off under `prefers-reduced-motion`.

**Print.** An A4 page is narrower than the mobile breakpoint, so the print stylesheet restores the document's 4-up figures and bar layout and repeats table headers across pages.

## Copy rules

"Cell records", "reported location", "approximate"; "Outside available cellular dataset", never "no coverage";
operators are "ITU assignee", not brand. Counts are never described as towers, coverage or signal strength.

## Motion

Panel views fade and rise 4 px (180 ms). The sheet uses a transform-only 260 ms curve. Popovers and search results scale from 0.97 (120–180 ms).
The segmented thumb slides and breakdown bars grow with `scaleX`. There are no entrance choreographies and no loops, except the loading skeleton pulse.
`prefers-reduced-motion` collapses movement to 1 ms (tested) but keeps a 120 ms opacity fade on view changes, so state changes stay legible.
