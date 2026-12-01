"use client";

import { ArrowDown, ArrowUp, Download, FileJson, History as HistoryIcon, Printer, Save, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { csvTables, download, fileName, historyJson, passportJson } from "@/lib/report/export";
import type { HistoryEntry, LoadResult } from "@/lib/report/history";
import { createPassport, hasLabels, hasLocation, LIMITS, type EvidenceSnapshot, type Passport } from "@/lib/report/passport";
import type { DatasetManifest } from "@/lib/types";
import { PassportDocument } from "./passport-doc";
import { SegmentedControl } from "./ui";

export interface PassportDraft {
  title: string;
  summary: string;
  declared: string;
  excludeLocation: boolean;
  sections: Passport["options"]["sections"];
  items: EvidenceSnapshot[];
  /** Ids of items kept in the draft but left out of the report. */
  off: string[];
}
export const emptyDraft = (): PassportDraft => ({
  title: "Connectivity Passport", summary: "", declared: "", excludeLocation: false,
  sections: { summary: true, findings: true, limitations: true, methodology: true }, items: [], off: [],
});
const KIND_LABEL: Record<string, string> = {
  throughput: "Connection test", stability: "Stability session", readiness: "Activity readiness", scan: "Area Scan", "network-compare": "Network comparison",
  "location-compare": "Location comparison", route: "Route analysis", density: "Density analysis", dossier: "Data confidence", "spatial-availability": "India spatial data", passport: "Connectivity Passport", analysis: "Analysis",
};
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

export function buildPassport(d: PassportDraft, manifest: DatasetManifest | null, now: Date, id?: string): Passport {
  return createPassport({ title: d.title, summary: d.summary, declaredContext: d.declared, evidence: d.items.filter((e) => !d.off.includes(e.id)),
    manifest, excludeLocation: d.excludeLocation, sections: d.sections, now, id });
}

function Exports({ p, excludeLocation, onSaved, onSave }: { p: Passport; excludeLocation: boolean; onSaved?: string | null; onSave?: () => void }) {
  const tables = csvTables(p, excludeLocation);
  const now = new Date();
  return (
    <div className="pp-exports" data-testid="pp-exports">
      <button type="button" className="btn btn--primary" onClick={() => window.print()} data-testid="pp-print"><Printer size={15} aria-hidden />Print or save as PDF…</button>
      <p className="field-hint">Opens your browser’s print dialog; choose “Save as PDF” there.</p>
      <div className="pp-export-row">
        <button type="button" className="btn btn--secondary" onClick={() => download(fileName("passport", now, "json"), "application/json", passportJson(p, excludeLocation))} data-testid="pp-json">
          <FileJson size={15} aria-hidden />JSON</button>
        {onSave && <button type="button" className="btn btn--secondary" onClick={onSave} data-testid="pp-save"><Save size={15} aria-hidden />Save to history</button>}
      </div>
      {tables.length > 0 && (
        <div className="pp-csv">
          <span className="field-label">CSV tables</span>
          <ul>{tables.map((t) => (
            <li key={t.id}><button type="button" className="link-btn" onClick={() => download(fileName(t.id.split("-")[0], now, "csv"), "text/csv", t.csv)} data-testid={`pp-csv-${t.id.split("-")[0]}`}>
              <Download size={13} aria-hidden /> {t.name}</button></li>
          ))}</ul>
        </div>
      )}
      {onSaved && <p className="field-hint" role="status">{onSaved}</p>}
      <p className="field-hint">Reports aren’t shared by link: they would need a server, and Signal has none. Download a file to share it.</p>
    </div>
  );
}

function Builder({ draft, setDraft, manifest, onSave, saved }: { draft: PassportDraft; setDraft: (f: (d: PassportDraft) => PassportDraft) => void; manifest: DatasetManifest | null; onSave: (p: Passport) => void; saved: string | null }) {
  const preview = buildPassport(draft, manifest, new Date(), "preview-0000");
  const included = draft.items.filter((e) => !draft.off.includes(e.id));
  const exposes = !draft.excludeLocation && included.some((e) => hasLocation(e) || hasLabels(e));
  const move = (i: number, d: number) => setDraft((x) => { const items = [...x.items]; const j = i + d; if (j < 0 || j >= items.length) return x; [items[i], items[j]] = [items[j], items[i]]; return { ...x, items }; });
  return (
    <div className="pp-layout">
      <aside className="pp-controls" aria-label="Report settings" data-testid="pp-controls">
        <label className="field"><span className="field-label">Report title</span>
          <input className="pp-input" value={draft.title} maxLength={LIMITS.maxTitle} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} data-testid="pp-title-input" /></label>
        <label className="field"><span className="field-label">Summary (optional)</span>
          <textarea className="pp-input" rows={3} maxLength={LIMITS.maxText} value={draft.summary} onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))} data-testid="pp-summary-input" /></label>
        <label className="field"><span className="field-label">Context you declare (optional)</span>
          <input className="pp-input" maxLength={300} placeholder="e.g. Tests run at the library, 2nd floor" value={draft.declared} onChange={(e) => setDraft((d) => ({ ...d, declared: e.target.value }))} data-testid="pp-declared-input" />
          <span className="field-hint">Printed as user-declared and not verified. Signal never links a measurement to a place by itself.</span></label>

        <fieldset className="pp-fieldset" data-testid="pp-sections">
          <legend>Evidence</legend>
          {draft.items.length === 0 ? <p className="field-hint" data-testid="pp-no-evidence">Nothing added yet. Use “Add to Passport” on a test, a stability session, a scan, a comparison, a route or a density view.</p> : (
            <ol className="pp-items">
              {draft.items.map((e, i) => (
                <li key={e.id} className="pp-item" data-testid={`pp-item-${e.kind}`}>
                  <input type="checkbox" checked={!draft.off.includes(e.id)} aria-label={`Include ${e.title}`}
                    onChange={(ev) => setDraft((d) => ({ ...d, off: ev.target.checked ? d.off.filter((x) => x !== e.id) : [...d.off, e.id] }))} />
                  <div className="pp-item-main">
                    <input className="pp-input pp-item-title" value={e.title} maxLength={LIMITS.maxTitle} aria-label={`Section title for ${KIND_LABEL[e.kind]}`}
                      onChange={(ev) => { const title = ev.target.value; setDraft((d) => ({ ...d, items: d.items.map((x) => (x.id === e.id ? ({ ...x, title } as EvidenceSnapshot) : x)) })); }} />
                    <span className="pp-item-meta">{KIND_LABEL[e.kind]} · {time(e.capturedAt)}{e.testData ? " · TEST DATA" : ""}</span>
                  </div>
                  <div className="pp-item-actions">
                    <button type="button" className="icon-btn icon-btn--plain" aria-label={`Move ${e.title} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} aria-hidden /></button>
                    <button type="button" className="icon-btn icon-btn--plain" aria-label={`Move ${e.title} down`} disabled={i === draft.items.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} aria-hidden /></button>
                    <button type="button" className="icon-btn icon-btn--plain" aria-label={`Remove ${e.title} from the draft`} onClick={() => setDraft((d) => ({ ...d, items: d.items.filter((x) => x.id !== e.id) }))}><X size={14} aria-hidden /></button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </fieldset>
        <fieldset className="pp-fieldset">
          <legend>Report sections</legend>
          {(["summary", "findings", "limitations", "methodology"] as const).map((k) => (
            <label key={k} className="check"><input type="checkbox" checked={draft.sections[k]} data-testid={`pp-sec-${k}`}
              onChange={(e) => setDraft((d) => ({ ...d, sections: { ...d.sections, [k]: e.target.checked } }))} />
              {{ summary: "Investigation summary", findings: "Findings and recommended actions", limitations: "Data limitations", methodology: "Methodology and provenance" }[k]}</label>
          ))}
        </fieldset>
        <fieldset className="pp-fieldset" data-testid="pp-privacy">
          <legend>Privacy</legend>
          <label className="check"><input type="checkbox" checked={draft.excludeLocation} onChange={(e) => setDraft((d) => ({ ...d, excludeLocation: e.target.checked }))} data-testid="pp-exclude-location" />
            Exclude location details</label>
          <p className="field-hint">Removes selected locations, place labels, custom titles, summary and declared context from this report. Dataset counts stay. Review these fields for personal details before sharing a full report.</p>
          {exposes && <p className="inline-note" data-testid="pp-location-warning">This report includes coordinates or place labels you selected. Anyone you share the file with will see them.</p>}
        </fieldset>
        <Exports p={preview} excludeLocation={draft.excludeLocation} onSave={() => onSave(buildPassport(draft, manifest, new Date()))} onSaved={saved} />
      </aside>
      <div className="pp-preview" data-testid="pp-preview"><PassportDocument p={preview} /></div>
    </div>
  );
}

function HistoryView({ history, onOpen, onDelete, onClear, onAdd }: {
  history: LoadResult; onOpen: (e: HistoryEntry) => void; onDelete: (id: string) => void; onClear: () => void; onAdd: (e: EvidenceSnapshot) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const now = new Date();
  if (history.status === "unavailable") return <p className="inline-note" data-testid="history-unavailable">Browser storage is unavailable (private browsing or blocked site data), so history can’t be saved here. Exports still work.</p>;
  const problem = history.status === "corrupt" || history.status === "unsupported";
  const entries = history.status === "ok" ? history.entries : [];
  const days = [...new Set(entries.map((e) => day(e.savedAt)))];
  return (
    <div className="history" data-testid="history">
      <p className="field-hint" data-testid="history-disclosure">Saved only in this browser on this device (local storage), and only when you choose Save. Nothing is uploaded. Up to 100 entries; clearing site data removes them.</p>
      {problem && (
        <div className="inline-note" role="alert" data-testid="history-problem">
          {history.status === "corrupt" ? "Saved history couldn’t be read, so it is left untouched and new saves are paused." : `Saved history uses a newer format (version ${String(history.version)}), so it is left untouched and new saves are paused.`}
          <div className="pp-export-row">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => download(fileName("history-raw", now, "json"), "application/json", history.status === "corrupt" ? history.raw : JSON.stringify(history))}>Download stored data</button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(true)} data-testid="history-reset">Reset history…</button>
          </div>
        </div>
      )}
      {history.status === "ok" && history.invalid.length > 0 && <p className="inline-note">{history.invalid.length} saved {history.invalid.length === 1 ? "entry" : "entries"} couldn’t be read and {history.invalid.length === 1 ? "is" : "are"} kept untouched.</p>}
      {!problem && entries.length === 0 && (
        <div className="history-empty" data-testid="history-empty">
          <HistoryIcon size={20} aria-hidden />
          <p><b>No saved results yet.</b> Use Save on a connection test, a stability session or an analysis, or save a Passport. Results stay on this device.</p>
        </div>
      )}
      {entries.length > 0 && (
        <div className="pp-export-row">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => download(fileName("history", now, "json"), "application/json", historyJson(entries, now))} data-testid="history-export"><Download size={14} aria-hidden />Export all (JSON)</button>
          {!confirm && <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(true)} data-testid="history-clear"><Trash2 size={14} aria-hidden />Clear all…</button>}
        </div>
      )}
      {confirm && (
        <div className="history-confirm" role="alertdialog" aria-labelledby="hc-t" data-testid="history-confirm">
          <p id="hc-t">{problem ? "Reset history? A backup copy of the unreadable data is kept in this browser." : `Delete all ${entries.length} saved ${entries.length === 1 ? "entry" : "entries"}? This can’t be undone.`}</p>
          <div className="pp-export-row">
            <button type="button" className="btn btn--danger btn--sm" onClick={() => { onClear(); setConfirm(false); }} data-testid="history-confirm-yes">{problem ? "Reset" : "Delete all"}</button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(false)} autoFocus>Cancel</button>
          </div>
        </div>
      )}
      {days.map((d) => (
        <section key={d} className="history-day" aria-label={d}>
          <h3 className="history-date">{d}</h3>
          <ol className="history-list">
            {entries.filter((e) => day(e.savedAt) === d).map((e) => (
              <li key={e.id} className="history-row" data-testid={`history-${e.kind}`}>
                <span className="history-time num">{time(e.savedAt)}</span>
                <div className="history-main">
                  <span className="history-kind">{KIND_LABEL["schema" in e.payload ? "passport" : e.payload.kind]}{e.testData ? " · TEST DATA" : ""}</span>
                  <span className="history-title">{e.title}</span>
                  <span className="history-summary num">{e.summary}</span>
                </div>
                <div className="history-actions">
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => onOpen(e)} aria-label={`Open ${e.title}`}>Open</button>
                  {!("schema" in e.payload) && <button type="button" className="btn btn--secondary btn--sm" onClick={() => onAdd(e.payload as EvidenceSnapshot)} aria-label={`Add ${e.title} to Passport`}>Add</button>}
                  <button type="button" className="icon-btn icon-btn--plain" aria-label={`Download ${e.title} as JSON`}
                    onClick={() => download(fileName(e.kind, new Date(e.savedAt), "json"), "application/json", `${JSON.stringify(e.payload, null, 2)}\n`)}><FileJson size={15} aria-hidden /></button>
                  <button type="button" className="icon-btn icon-btn--plain" aria-label={`Delete ${e.title}`} onClick={() => onDelete(e.id)} data-testid="history-delete"><Trash2 size={15} aria-hidden /></button>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/** Full-screen report workspace (not a navigation destination). Rendered in a portal so print can show only the document. */
export function PassportWorkspace(p: {
  open: boolean; tab: "report" | "history"; onTab: (t: "report" | "history") => void; onClose: () => void;
  draft: PassportDraft; setDraft: (f: (d: PassportDraft) => PassportDraft) => void; manifest: DatasetManifest | null;
  history: LoadResult; onSave: (x: Passport) => string; onDelete: (id: string) => void; onClear: () => void; onAdd: (e: EvidenceSnapshot) => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const [viewing, setViewing] = useState<HistoryEntry | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const { open, onClose } = p;
  useEffect(() => {
    const modal = ref.current;
    if (!open || !modal) return;
    const prev = document.activeElement as HTMLElement | null;
    const app = document.querySelector<HTMLElement>(".app");
    modal.focus({ preventScroll: true });
    if (app) app.inert = true;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onEscape);
    document.documentElement.classList.add("pp-open");
    return () => {
      window.removeEventListener("keydown", onEscape);
      if (app) app.inert = false;
      document.documentElement.classList.remove("pp-open");
      prev?.focus({ preventScroll: true });
    };
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  const viewDoc: Passport | null = viewing ? ("schema" in viewing.payload ? viewing.payload : {
    ...createPassport({ title: viewing.title, evidence: [viewing.payload], manifest: null, now: new Date(viewing.savedAt), id: viewing.id }),
    sources: viewing.sources ?? [],
  }) : null;
  return createPortal(
    <div className="passport-overlay" role="dialog" aria-modal="true" aria-labelledby="pp-ws-title" tabIndex={-1} ref={ref} data-testid="passport"
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const tabbable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button, input, textarea, select, a[href], [tabindex]"))
          .filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
        const first = tabbable[0], last = tabbable.at(-1);
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === event.currentTarget)) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && active === last) { event.preventDefault(); first?.focus(); }
      }}>
      <div className="pp-bar">
        <h2 id="pp-ws-title" className="pp-bar-title">{viewing ? "Saved result" : "Connectivity Passport"}</h2>
        {!viewing && <SegmentedControl label="View" value={p.tab} onChange={(v) => p.onTab(v as "report" | "history")} testId="pp-tab" size="sm"
          options={[{ value: "report", label: `Report${p.draft.items.length ? ` (${p.draft.items.length})` : ""}` }, { value: "history", label: "History" }]} />}
        {viewing && <button type="button" className="btn btn--secondary btn--sm" onClick={() => setViewing(null)} data-testid="pp-back">Back to history</button>}
        <button type="button" className="icon-btn" aria-label="Close" onClick={p.onClose} data-testid="pp-close"><X size={18} aria-hidden /></button>
      </div>
      <div className="pp-body">
        {viewing && viewDoc ? (
          <div className="pp-layout">
            <aside className="pp-controls" aria-label="Saved result actions">
              <p className="field-hint">Saved {day(viewing.savedAt)}, {time(viewing.savedAt)}. This is the evidence as it was then; it does not change.</p>
              {!("schema" in viewing.payload) && <button type="button" className="btn btn--secondary" onClick={() => { p.onAdd(viewing.payload as EvidenceSnapshot); setViewing(null); p.onTab("report"); }}>Add to Passport</button>}
              <Exports p={viewDoc} excludeLocation={viewDoc.options.excludeLocation} />
            </aside>
            <div className="pp-preview" data-testid="pp-preview"><PassportDocument p={viewDoc} /></div>
          </div>
        ) : p.tab === "report" ? (
          <Builder draft={p.draft} setDraft={p.setDraft} manifest={p.manifest} saved={saved} onSave={(x) => setSaved(p.onSave(x))} />
        ) : (
          <div className="pp-history-wrap"><HistoryView history={p.history} onOpen={setViewing} onDelete={p.onDelete} onClear={p.onClear} onAdd={p.onAdd} /></div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Small "Save" + "Add to Passport" pair used across workspaces. Snapshots are taken at click time. */
export function EvidenceActions({ make, onAdd, onSave, testId, saveLabel = "Save" }: { make: () => EvidenceSnapshot; onAdd: (e: EvidenceSnapshot) => void; onSave?: (e: EvidenceSnapshot) => void; testId: string; saveLabel?: string }) {
  return (
    <div className="evidence-actions" data-testid={testId}>
      {onSave && <button type="button" className="btn btn--secondary btn--sm" onClick={() => onSave(make())} data-testid={`${testId}-save`}><Save size={14} aria-hidden />{saveLabel}</button>}
      <button type="button" className="btn btn--secondary btn--sm" onClick={() => onAdd(make())} data-testid={`${testId}-add`}>Add to Passport</button>
    </div>
  );
}
