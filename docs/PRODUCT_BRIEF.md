# Signal — Product Brief

**Tagline:** See beyond the signal.
**Event:** JioCoder Hackathon 2026 · submission deadline 1 Dec 2026, 23:59 IST.

Signal is a map-first web app for exploring **recorded** cellular infrastructure around
Chennai, Chengalpattu and Kattankulathur (Tamil Nadu, India). It is built around:

- an interactive map of recorded cells and mapped telecom structures,
- inspecting a single record and where it came from,
- filtering by operator and radio technology (only where the source provides them),
- **Area Scan**: a geodesic radius query that counts and lists the records inside it,
- infrastructure density views,
- operator comparison (only for operators resolved from a verified MCC/MNC table),
- exportable area reports that carry source attribution.

## Integrity rules (apply to UI copy, docs and exports)

Signal never states or implies that:

| Not true | What Signal says instead |
|---|---|
| a recorded cell is a physical tower | "estimated cell position (crowdsourced)" |
| infrastructure density is signal strength | "number of recorded features in this area" |
| crowdsourced records are complete | "recorded so far by contributors; coverage of the dataset varies" |
| the nearest recorded cell is the one your phone uses | "nearest recorded cell"; never "your cell" |
| the source `range` is a coverage radius | "approximate position uncertainty" |
| no records means no coverage | "no records here; this does not show a lack of coverage" |
| the browser can measure cellular signal | Signal does not measure signal |

Location: the device position is requested only after an explicit user action through the
browser permission prompt. It is used in memory for the current query and not stored.

## Phase plan

Phase 01 (this phase): data feasibility, architecture, and an unstyled technical PoC.
Product UI is out of scope until Phase 02.
