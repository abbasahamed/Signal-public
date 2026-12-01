"use client";

import { useEffect, useRef, useState } from "react";
import { inBBox } from "@/lib/geo";
import { NATIONAL_CELLS, NATIONAL_OSM } from "@/lib/national-analytics";
import { snapSpatialAvailability, type EvidenceSnapshot } from "@/lib/report/passport";
import { DATA_STATE_LABEL } from "@/lib/spatial-evidence";
import { RegionalDataLoader, loadNationalManifest } from "@/lib/spatial-loader";

export function NationalData({ onAdd }: { onAdd: (evidence: EvidenceSnapshot) => void }) {
  const [loader, setLoader] = useState<RegionalDataLoader | null>(null);
  const [region, setRegion] = useState("");
  const [busy, setBusy] = useState(false);
  const [manifestFailed, setManifestFailed] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    loader?.cancel();
  }, [loader]);

  async function openIndex() {
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setManifestFailed(false);
    try {
      const manifest = await loadNationalManifest(fetch, request.signal);
      if (!request.signal.aborted) setLoader(new RegionalDataLoader(manifest));
    } catch {
      if (!request.signal.aborted) setManifestFailed(true);
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const osm = loader?.datasets().find((source) => source.id === NATIONAL_OSM);
  const partitions = osm?.partitions.filter((part) => part.region === region) ?? [];
  const boxes = partitions.map((part) => part.bounds);
  // The catalog grid can straddle the search envelope. Only its intersecting footprint is being queried.
  const selected = osm?.coverage.flatMap(([w, s, e, n]) => boxes.map(([pw, ps, pe, pn]): [number, number, number, number] =>
    [Math.max(w, pw), Math.max(s, ps), Math.min(e, pe - 1e-9), Math.min(n, pn - 1e-9)]))
    .filter(([w, s, e, n]) => w < e && s < n) ?? [];
  const sources = loader && selected.length ? [NATIONAL_OSM, NATIONAL_CELLS].map((id) =>
    loader.query(id, selected, (record) => selected.some((box) => inBBox(record.lat, record.lon, box)))) : [];
  const regions = [...new Set(osm?.partitions.map((part) => part.region))].sort();

  async function download() {
    if (!loader || !region) return;
    setBusy(true);
    try { await loader.downloadRegion(region, NATIONAL_OSM); }
    finally { setBusy(false); }
  }

  return (
    <details className="more" data-testid="national-data">
      <summary>India dataset downloads</summary>
      {!loader ? <>
        <p className="field-hint">View the dataset index, then choose a coarse region to download.</p>
        <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void openIndex()}>
          {manifestFailed ? "Retry dataset index" : "Open dataset index"}
        </button>
        {manifestFailed && <p role="alert">The India dataset index could not be loaded.</p>}
      </> : <>
        <p className="field-hint">The download reveals your selected 2° region to the host. Locate Me uses cached data only. Nationwide OpenCelliD data is unavailable.</p>
        <label>Coarse region <select value={region} onChange={(event) => { loader.cancel(); setRegion(event.target.value); }}>
          <option value="">Choose a region</option>
          {regions.map((id) => <option key={id} value={id}>{id.replace("g2_", "Grid ").replace("_", "°N, ") + "°E"}</option>)}
        </select></label>
        <button type="button" className="btn btn--secondary btn--sm" disabled={!region || busy} onClick={() => void download()}>
          {busy ? "Downloading…" : sources[0]?.state === "failed" || sources[0]?.partitions.some((p) => p.state === "failed") ? "Retry region download" : "Download selected region"}
        </button>
        <ul className="limits" aria-live="polite">
          {sources.map(({ dataset, state, count }) => <li key={dataset.id}>{dataset.attribution.text} · {DATA_STATE_LABEL[state]}
            {count !== null && <> · {count.toLocaleString("en-IN")} recorded features</>}</li>)}
        </ul>
        {sources.length > 0 && <button type="button" className="btn btn--secondary btn--sm" disabled={busy}
          onClick={() => onAdd(snapSpatialAvailability(sources, { now: new Date() }))}>Add data availability to Passport</button>}
      </>}
    </details>
  );
}
