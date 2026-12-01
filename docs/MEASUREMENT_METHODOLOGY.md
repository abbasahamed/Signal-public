# Measurement methodology (Diagnose)

## Provider and terms

| Item | Phase 07 verification |
|---|---|
| Engine | [Cloudflare's open-source speedtest engine](https://github.com/cloudflare/speedtest), locked at 1.17.0 under MIT. The production client loads the engine on demand. |
| Default | The Stability Monitor uses Signal's empty same-origin route. Throughput requires an explicitly configured, operator-authorised origin. |
| Public Cloudflare service | Hosted endpoint permission is unconfirmed. Software licensing and CORS do not supply that permission. The default host is disabled even if the legacy `cloudflare` setting is present. |
| Results submission | Signal passes `null` for both `logAimApiUrl` and `logMeasurementApiUrl`. The SDK sends no results when these are unset. Phase 07 used deterministic fixtures and local latency requests. |
| Privacy | Endpoint operators can see ordinary request metadata, including IP address. Signal omits geographic data and does not receive provider location headers as evidence. Results are saved to this browser only after an explicit Save. |
| Hosting | Signal serves the same-origin latency route on Next.js. A separate, bounded endpoint is required for throughput. See [Deployment checklist](DEPLOYMENT_CHECKLIST.md). |

## Plan (bounded)

`src/lib/diagnostics/profile.ts`, in order:

1. latency × 1
2. download 100 kB × 1
3. latency × 20
4. download 100 kB × 8
5. download 1 MB × 6
6. upload 100 kB × 6
7. upload 1 MB × 4
8. download 10 MB × 4
9. upload 10 MB × 2

- **Planned payload:** 46.9 MB down + 24.6 MB up = **71.5 MB** (decimal, about 72 MB). A direction can stop ramping after a qualifying request takes at least 1 s. HTTP and transport overhead, latency probes, repeats and the SDK’s HTTP 429 retries can increase network traffic. The plan totals describe scheduled payload sizes.
- **Caps:** whole test 45 s (`abortTestDuration`); single request 15 s (`abortRequestDuration`).
- **Watchdog:** 25 s without engine activity counts as a timeout.
- **Errors:** 4 errors fail the run.
- Nothing starts automatically. The data and privacy note is shown before the Start button, and a run starts only on an explicit click.

## Measurements

| Metric | Method | Unit |
|---|---|---|
| Download / upload throughput | SDK 90th percentile with linear interpolation between ranks over samples ≥ 10 ms. Downloads use reported transfer size or a payload estimate and adjust the duration for server time. Uploads estimate request bytes and time to the response headers. | Mbps = 10⁶ bit/s |
| Idle latency | Median delay derived from HTTP time to first byte for `bytes=0` requests. The SDK adjusts for available server timing. This is an HTTP path measurement. | ms |
| Latency under download / upload | The SDK runs a parallel probe with a 400 ms throttle and reports up to 20 readings from qualifying loaded stages (sample duration ≥ 250 ms). | ms |
| Jitter | Mean absolute difference between consecutive latency samples | ms |
| Packet loss | **Not measured.** Needs a TURN relay Signal doesn't operate | — |
| Recorded sample traffic | Downloads use recorded `transferSize` or payload fallback. Uploads use recorded payload bytes. Failed and retried traffic can be absent from this estimate. | bytes |

Validation rules:
- Values that are missing, non-finite or negative become `null`, shown as "—", never 0.
- **Latency must be > 0.** The engine reports 0 for failed requests, which is not a measurement.
- Jitter is dropped when its latency is invalid.

## Lifecycle

`ready → preparing → latency → download → upload → analysing → completed`. The other states are `cancelled`, `failed` (offline, provider, timeout) and `unsupported`.

- **Progress** is the engine's real step index ("step N of 9"), never an estimate.
- **Run tokens:** each run has an id, and callbacks from an older, cancelled or failed run are ignored.
- **Cancel** pauses the engine and releases it. A double-click on Start can't land on Cancel, because Start stays in place, disabled.
- **Leaving the workspace or hiding the tab** cancels a running connection test. A cancellation during SDK loading prevents playback.
- **Offline:** going offline fails the run, and starting while offline is refused.
- **Partial results** are kept only when genuinely measured, and are labelled.

## Connection Doctor (`src/lib/diagnostics/doctor.ts`)

Deterministic rules. Every finding carries its observation, the measured evidence, a possible explanation, a practical action and its limitation.
There is no overall score and no root-cause claim.

| Rule | Notice | Significant | Rationale |
|---|---|---|---|
| Idle latency | ≥ 100 ms | ≥ 200 ms | Above ~100 ms, interactive use feels sluggish. ~200 ms RTT approaches the ITU-T G.114 comfort limit for conversation (150 ms one-way) |
| Loaded latency increase (download, upload) | ≥ +60 ms | ≥ +200 ms | Widely used bufferbloat bands: increases under ~30–60 ms are hard to notice; above ~200 ms calls and games degrade |
| Idle jitter | ≥ 30 ms | ≥ 60 ms | Common VoIP guidance keeps jitter under ~30 ms |
| Download throughput | < 10 Mbps | < 3 Mbps | Below ~10 Mbps HD streaming and several users at once suffer; below ~3 Mbps even single HD streams struggle |
| Upload throughput | < 3 Mbps | < 1 Mbps | Video-call services recommend about 3 Mbps up for HD group calls |
| Missing stage | — | — | Gives an "Insufficient evidence" finding and no conclusion |

All thresholds can be overridden through `diagnose(result, thresholds)` and are covered by unit tests at their boundaries.

## Interfaces for later phases

- `MeasurementResult` (`types.ts`) is the stable record for Phase 04.1 Stability Monitor, Phase 06 history and the Connectivity Passport.
- `MeasurementSession` accepts any `MeasurementProvider`.
- `diagnose()` is pure.

## Provider configuration (Phase 04.1, `src/lib/diagnostics/config.ts`)

| `NEXT_PUBLIC_MEASUREMENT_PROVIDER` | Connection test | Stability Monitor | Endpoint permission |
|---|---|---|---|
| `cloudflare` (legacy setting) | Off | Off | Hosted endpoint permission remains unconfirmed. |
| `self-hosted` + `NEXT_PUBLIC_SPEED_TARGET=https://…` | Engine → your origin's `/__down`, `/__up` | `<target>/__down?bytes=0` | Operator-owned. Non-HTTPS targets (other than `http://localhost`) are refused and fall back to `disabled` |
| `same-origin` (**default**; also used for empty or unknown values) | Off (Start disabled, with explanation; the provider also refuses to start) | `/api/measure/latency?bytes=0` on Signal's own deployment | Operator-owned |
| `disabled` | Off | Off | None |

**Default.** Empty and unknown modes use the same-origin Stability Monitor. A target by itself leaves throughput off. Self-hosted configuration takes an HTTPS origin without credentials, path, query or fragment. Plain HTTP is limited to `localhost` for local development.

**Self-host path.** Keep the target unset until an operator-owned endpoint passes the deployment checklist. The reviewed Cloudflare sample uses `/down` and `/up` and lacks the required admission controls. A verified endpoint must expose `/__down` and `/__up` before rebuilding Signal with `NEXT_PUBLIC_MEASUREMENT_PROVIDER=self-hosted` and `NEXT_PUBLIC_SPEED_TARGET` set to its authorised origin.

**Same-origin route** (`src/app/api/measure/latency/route.ts`):
- `GET` and `HEAD` accept an empty query, `bytes=0`, or the monitor’s bounded `bytes=0&during=stability&r=<slot>-<run>` query. Success returns 200. Malformed requests return 400. Both responses are empty and use `Cache-Control: no-store`.
- The application stores no probe records. The hosting provider can log invocation metadata. Rate-limit public requests at the edge as described in the deployment checklist.

## Stability Monitor (`src/lib/diagnostics/stability.ts`, `stats.ts`)

**Schedule.** One request per 1,000 ms, start-to-start, timed from `performance.now()` (monotonic). A 30 s session has 30 slots and a 60 s session has 60.

**Requests.**
- A warm-up request goes first and is not recorded, so the TLS handshake isn't sample 1.
- Each request uses `cache: "no-store"` and `redirect: "error"` with a cache-busting `r=<slot>-<run>`. The browser includes session credentials only for same-origin probes, including on protected previews.
- Each request is aborted after **2,000 ms** and recorded as `timeout`.

**No overlap.** If the previous request is still in flight when a slot is due, that slot is recorded as `skipped`. Requests are never doubled up, so a hung request costs two slots.

**Outcomes.** `ok`, `timeout`, `network` (fetch rejected), `http` (non-2xx response) and `skipped`. Only `ok` samples have a duration. Failed and skipped slots are drawn as markers and line gaps, never interpolated.

**Metrics** (from `ok` samples only):
- min, median, max;
- p95 (nearest rank);
- variation: mean absolute difference between consecutive ok samples;
- spike threshold: `max(2 × median, median + 50 ms)`;
- failure rate: failed / (ok + failed).

**What it is not.** This is HTTP request time, which includes server processing; it is **not ICMP ping**. A failed request is **not packet loss**.

**Lifecycle.**
- Sampling starts only on Start, and one session runs at a time.
- One measurement runs at a time across both modes: the mode selector and the other Start are disabled while either runs.
- Cancel aborts the request in flight and clears every timer. A run id guards against late callbacks.
- Going offline stops the session and keeps its genuine samples. Leaving Diagnose or unmounting cancels.
- Background tabs: browsers throttle timers. Slots taken while `document.hidden`, or 3 or more late slots (over 500 ms late), mark the session `unreliable`, and the UI says so.

**Data.** Per sample, about 0.5–2 KB of request and response headers with a 0-byte body. A session is ≤ 75 KB (30 s) or ≤ 150 KB (60 s). Genuine local run: 31 requests, 0 body bytes. Nothing is persisted (persistence belongs to Phase 06), and no location is attached.

**Stability findings** (`diagnoseStability`, configurable `STABILITY_THRESHOLDS`):

| Finding | Worth checking | Significant |
|---|---|---|
| Spikes (share of ok samples, at least 2 spikes) | ≥ 5% | ≥ 15% |
| Failures | ≥ 2% | ≥ 10% |
| Variation | ≥ 30 ms | ≥ 60 ms |
| p95 − median | ≥ 100 ms | ≥ 250 ms |

- Fewer than 10 ok samples, or a cancelled or failed session, gives `stability-incomplete` (insufficient evidence) only.
- A throttled session adds `stability-interrupted`.

## Activity Readiness (`src/lib/diagnostics/readiness.ts`)

**Labels.** "Suitable based on measurements", "Potential limitations" or "Insufficient evidence". No scores, percentages or rankings, and no guarantees.

**Each assessment lists:**
- its evidence, each value tagged with the session it came from;
- its requirements, each tagged *Published* (with source link) or *Signal heuristic*;
- its limitations;
- a recommendation.

**Sessions.**
- Only a completed connection test counts. A stability session counts only if it completed with reliable timing and at least 10 valid samples.
- The connection test and stability monitor are separate sessions, each shown with its own time and endpoint. They are never merged into one measurement.

| Activity | Published requirement | Signal heuristic |
|---|---|---|
| HD video conferencing | Zoom 720p group: 2.6 Mbps up / 1.8 down. Teams: RTT < 100 ms, jitter < 30 ms (to Microsoft's edge) | Stability failures < 5% |
| 4K streaming | Netflix Ultra HD: 15 Mbps | — |
| Competitive gaming | None universal | Idle ≤ 50 ms, jitter ≤ 15 ms, loaded increase ≤ 60 ms, failures ≤ 2% |
| Cloud gaming | GeForce NOW 1080p60: 25 Mbps, < 80 ms to its data centre (< 40 recommended) | Jitter < 30 ms, loaded increase ≤ 60 ms |
| Large downloads | None | ≥ 25 Mbps keeps 50 GB under about 4½ h |

**Path limitation, stated on every card.** Requirements apply to each service's own servers, while Signal measures a different endpoint.

## Verification status

- Phase 08.2 completed one genuine 30-second Stability Monitor session against Signal's protected Vercel preview. There were 31 requests including warm-up, 30 successful samples and zero failed or skipped slots. Median was 293.9 ms, nearest-rank p95 was 437.9 ms, and successive variation was 62.0 ms. A project firewall rule bounds the precise latency path at 120 requests per IP per 60 seconds. [Hosted run evidence](reports/PHASE_08_2_EVIDENCE.md)
- Throughput is off. The installed SDK and pinned Cloudflare sample were reviewed. An authorised endpoint and effective resource bounds remain prerequisites for enabling self-hosted mode. [Infrastructure review](reports/PHASE_08_2_REPORT.md)
