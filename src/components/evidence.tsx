"use client";

import { useState } from "react";
import type { EvidenceDossier, EvidenceItem, EvidenceStatus } from "@/lib/evidence";
import { SegmentedControl } from "./ui";

const STATUS: Record<EvidenceStatus, string> = { available: "Available", partial: "Partially available", outside: "Outside dataset", unknown: "Unknown or not measured" };

function Item({ i }: { i: EvidenceItem }) {
  return (
    <div className="ev-item" data-testid={`ev-${i.id}`} data-status={i.status}>
      <dt>{i.label}</dt>
      <dd>
        <span className="ev-value num">{i.value}</span>
        <span className={`ev-status ev-status--${i.status}`}><i aria-hidden />{STATUS[i.status]}</span>
        {i.note && <span className="ev-note">{i.note}</span>}
      </dd>
    </div>
  );
}

/** Source dossier for one or more selections (e.g. Compare A and B). Facts with statuses; never a score. */
export function EvidenceInspector({ dossiers, onAdd }: { dossiers: EvidenceDossier[]; onAdd?: (d: EvidenceDossier) => void }) {
  const [idx, setIdx] = useState("0");
  const d = dossiers[Number(idx)] ?? dossiers[0];
  if (!d) return null;
  return (
    <div className="evidence" data-testid="evidence">
      {dossiers.length > 1 && (
        <SegmentedControl label="Selection" value={idx} onChange={setIdx} testId="evidence-pick" size="sm"
          options={dossiers.map((x, i) => ({ value: String(i), label: x.selection }))} />
      )}
      <p className="ev-lede">For <b data-testid="evidence-selection">{d.selection}</b>. What the sources state and what they don’t, as of {d.generatedFor}. There is no overall score.</p>
      {d.sources.map((s) => (
        <section key={s.source} className="ev-source" aria-labelledby={`ev-${s.source}`} data-testid={`ev-source-${s.source}`}>
          <h3 id={`ev-${s.source}`} className="ev-title">{s.name}</h3>
          <dl className="ev-list">{s.items.map((i) => <Item key={i.id} i={i} />)}</dl>
          <p className="ev-licence"><a href={s.attributionUrl} target="_blank" rel="noreferrer">{s.attribution}</a> · <a href={s.licenceUrl} target="_blank" rel="noreferrer">{s.licence}</a></p>
        </section>
      ))}
      {onAdd && <button type="button" className="btn btn--secondary btn--sm ev-add" onClick={() => onAdd(d)} data-testid="evidence-add">Add this dossier to Passport</button>}
      <section className="ev-source" aria-labelledby="ev-conn">
        <h3 id="ev-conn" className="ev-title">Measurements</h3>
        <dl className="ev-list"><Item i={d.connection} /></dl>
      </section>
    </div>
  );
}
