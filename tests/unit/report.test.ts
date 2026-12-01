import { describe, expect, it } from "vitest";
import { groupByCoordinate } from "@/lib/aggregate";
import { diagnose, diagnoseStability } from "@/lib/diagnostics/doctor";
import { normalise } from "@/lib/diagnostics/normalize";
import { stabilityMetrics } from "@/lib/diagnostics/stats";
import type { StabilitySample, StabilitySession } from "@/lib/diagnostics/types";
import { compareLocations } from "@/lib/location-compare";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import { csvCell, csvTables, passportJson, toCsv } from "@/lib/report/export";
import { clearHistory, deleteEntry, HISTORY_KEY, HISTORY_LIMITS, loadHistory, saveEntry, toEntry, type KV } from "@/lib/report/history";
import {
  createPassport, forExport, hasLocation, parsePassport, snapLocationCompare, snapRoute, snapScan, snapStability, snapThroughput, stripSensitive, withoutLocation,
} from "@/lib/report/passport";
import { analyseRoute } from "@/lib/route";
import type { BBox, SignalRecord } from "@/lib/types";
import { SYNTH_ACQUIRED_AT as AT } from "../fixtures/synthetic";

/** SYNTHETIC records and TEST DATA measurement fixtures only. */
let cid = 0;
const cell = (radio: string, lat: number, lon: number): SignalRecord => {
  const r = normaliseOcidRow(`${radio},1,1,1,${++cid},,${lon},${lat},1000,,1,,,0`, { acquiredAt: AT, coordinatePrecisionDecimals: 2 });
  if (!r.ok) throw new Error(r.reason);
  return r.record;
};
const op = (r: SignalRecord) => r.networkOperator ?? `Unresolved ${r.mcc}-${r.mnc}`;
const SCOPE: BBox = [80.006, 12.786, 80.074, 12.854];
const cells = [cell("LTE", 12.82, 80.04), cell("GSM", 12.82, 80.04), cell("UMTS", 12.83, 80.05)];
const NOW = new Date("2026-12-01T10:00:00Z");
const throughput = normalise({ downloadBps: 80e6, uploadBps: 30e6, latencyMs: 21, jitterMs: 3, downLoadedLatencyMs: 40, upLoadedLatencyMs: 35 },
  { providerId: "mock", endpoint: "mock.test.invalid", startedAt: "2026-12-01T09:00:00Z", completedAt: "2026-12-01T09:00:12Z" });
const samples: StabilitySample[] = Array.from({ length: 12 }, (_, i) => ({ seq: i, scheduledAtMs: i * 1000, startedAtMs: i * 1000, durationMs: 20 + i, outcome: "ok", status: 200, hidden: false }));
const session: StabilitySession = { id: "s", providerId: "mock", endpoint: "mock.test.invalid", startedAt: "2026-12-01T09:05:00Z", plannedDurationMs: 12000, intervalMs: 1000, timeoutMs: 2000,
  elapsedMs: 12000, status: "completed", failure: null, samples, metrics: stabilityMetrics(samples), reliability: { hiddenSlots: 0, lateSlots: 0, unreliable: false } };
const manifest = { schemaVersion: 1 as const, region: { id: "r", name: "R", bbox: [79.85, 12.55, 80.4, 13.35] as BBox }, generatedAt: AT, blocked: [],
  layers: [{ id: "ocid", file: "o", source: "opencellid" as const, recordType: "estimated_cell" as const, licence: "CC-BY-SA-4.0", attribution: { text: "OCID", url: "https://opencellid.org", licenceUrl: "https://cc" },
    acquiredAt: "2026-11-30T16:48:33Z", sourceSnapshotAt: null, recordCount: 3, dataBbox: null, sha256: "", bytes: 0, scope: { description: "Study", bbox: SCOPE }, coordinatePrecisionDecimals: 2 }] };
const loc = compareLocations({ lat: 12.82, lon: 80.04, radiusM: 1000, label: "Home" }, { lat: 12.83, lon: 80.05, radiusM: 1000, label: "B" }, cells, [], SCOPE, op);
const pts = [{ lat: 12.81, lon: 80.03 }, { lat: 12.84, lon: 80.06 }];
const route = analyseRoute({ waypoints: pts, halfWidthM: 1000, groups: groupByCoordinate(cells), scopeBbox: SCOPE, operatorOf: op });
const evidence = () => [
  snapThroughput(throughput, diagnose(throughput), { now: NOW, id: "t1" }),
  snapStability(session, diagnoseStability(session), { now: NOW, id: "s1" }),
  snapLocationCompare(loc, { now: NOW, id: "l1" }),
  snapRoute(pts, route, { now: NOW, id: "r1" }),
];
const mem = (): KV & { data: Map<string, string> } => { const data = new Map<string, string>(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }; };

describe("snapshots and report", () => {
  it("creates a versioned report with sources, methodology and limitations", () => {
    const p = createPassport({ title: "  Campus\u0007 check ", evidence: evidence(), manifest, now: NOW, id: "p1" });
    expect(p).toMatchObject({ schema: "signal.passport", version: 1, id: "p1", createdAt: NOW.toISOString(), title: "Campus check", summary: null, declaredContext: null });
    expect(p.sources[0]).toMatchObject({ source: "opencellid", acquiredAt: "2026-11-30T16:48:33Z", precisionDecimals: 2, scopeBbox: SCOPE });
    expect(p.limitations.join(" ")).toMatch(/not towers/);
    expect(p.evidence.map((e) => e.kind)).toEqual(["throughput", "stability", "location-compare", "route"]);
    expect(p.evidence[0].testData).toBe(true); // mock provider → flagged TEST DATA
  });
  it("snapshots are immutable copies: later changes to the source never alter them", () => {
    const live = JSON.parse(JSON.stringify(throughput));
    const s = snapThroughput(live, [], { now: NOW });
    live.downloadMbps = 1; live.samples.download.push({ bytes: 1, mbps: 1, durationMs: 1, transferBytes: null });
    expect(s.result.downloadMbps).toBe(80);
    expect(s.result.samples.download).toHaveLength(0);
    expect(Object.isFrozen(s.result)).toBe(true);
    expect(() => { (s.result as { downloadMbps: number }).downloadMbps = 5; }).toThrow();
    const p = createPassport({ title: "x", evidence: [s], manifest, now: NOW });
    expect(Object.isFrozen(p.evidence[0])).toBe(true);
  });
  it("location comparison snapshot drops the per-record id list", () => {
    const s = snapLocationCompare(loc, { now: NOW });
    expect(JSON.stringify(s)).not.toContain("cellIds");
    expect(s.a.records).toBe(loc.a.records);
  });
  it("missing evidence: an empty report is valid and holds no invented sections", () => {
    const p = createPassport({ title: "", evidence: [], manifest: null, now: NOW });
    expect(p.title).toBe("Connectivity Passport");
    expect(p.evidence).toEqual([]);
    expect(p.sources).toEqual([]);
    expect(parsePassport(JSON.parse(JSON.stringify(p))).ok).toBe(true);
  });
  it("section selection is recorded", () => {
    const p = createPassport({ title: "x", evidence: [], manifest, now: NOW, sections: { methodology: false } });
    expect(p.options.sections).toEqual({ summary: true, findings: true, limitations: true, methodology: false });
  });
  it("too much evidence is refused", () => {
    expect(() => createPassport({ title: "x", evidence: Array.from({ length: 31 }, (_, i) => snapThroughput(throughput, [], { now: NOW, id: `t${i}` })), manifest, now: NOW })).toThrow();
  });
});

describe("validation", () => {
  const good = () => JSON.parse(JSON.stringify(createPassport({ title: "x", evidence: evidence(), manifest, now: NOW })));
  it("accepts a round-tripped report and rejects malformed or unknown versions", () => {
    expect(parsePassport(good()).ok).toBe(true);
    expect(parsePassport(null)).toEqual({ ok: false, error: "not_object" });
    expect(parsePassport({ ...good(), schema: "other" })).toEqual({ ok: false, error: "wrong_schema" });
    expect(parsePassport({ ...good(), version: 2 })).toEqual({ ok: false, error: "unsupported_version" });
    expect(parsePassport({ ...good(), title: 5 })).toEqual({ ok: false, error: "invalid_fields" });
    expect(parsePassport({ ...good(), evidence: [{ kind: "rumour", id: "x", title: "x", capturedAt: AT, testData: false }] })).toEqual({ ok: false, error: "invalid_evidence" });
    const bad = good(); bad.evidence[3].lengthM = "far";
    expect(parsePassport(bad).ok).toBe(false);
  });
  it("rejects malformed nested data and unknown fields before rendering or downloading a stored report", () => {
    const invalid = [
      (p: ReturnType<typeof good>) => { p.evidence[0].findings = [null]; },
      (p: ReturnType<typeof good>) => { p.evidence[1].session.metrics.spikeSeqs = null; },
      (p: ReturnType<typeof good>) => { delete p.evidence[2].a.spec; },
      (p: ReturnType<typeof good>) => { p.evidence[3].segments = [null]; },
      (p: ReturnType<typeof good>) => { p.sources[0].scopeBbox = [null]; },
      (p: ReturnType<typeof good>) => { p.evidence[3].extra = { coordinates: [12.12345, 80.12345] }; },
    ];
    for (const change of invalid) {
      const p = good(); change(p);
      expect(parsePassport(p).ok).toBe(false);
    }
  });
});

describe("privacy", () => {
  it("location exclusion removes user-selected coordinates and labels, keeping counts", () => {
    const p = createPassport({ title: "x", evidence: evidence(), manifest, now: NOW });
    expect(p.evidence.some(hasLocation)).toBe(true);
    const q = withoutLocation(p);
    expect(q.options.excludeLocation).toBe(true);
    expect(q.evidence.some(hasLocation)).toBe(false);
    const lc = q.evidence.find((e) => e.kind === "location-compare")!;
    expect(lc.kind === "location-compare" && [lc.a.spec.label, lc.a.spec.lat, lc.a.records]).toEqual(["A", null, loc.a.records]);
    const json = passportJson(p, true);
    expect(json).not.toContain("Home");
    expect(json).not.toMatch(/"lat": 12\.81/);
    const sc = snapScan({ centre: { lat: 12.82, lon: 80.04 }, effectiveM: 1000, scope: "inside", cells: [], cellLocations: 0, structures: [], filtersActive: false }, {}, { now: NOW });
    expect(JSON.stringify(withoutLocation(createPassport({ title: "x", evidence: [sc], manifest, now: NOW })).evidence[0])).not.toContain("12.82");
  });
  it("enforces stored exclusion in all re-exports and discards the report's personal text", () => {
    const p = createPassport({ title: "My private address", summary: "My private address", declaredContext: "My private address",
      evidence: evidence().map((e) => ({ ...e, title: "My private address" })), manifest, now: NOW });
    const stored = parsePassport({ ...p, options: { ...p.options, excludeLocation: true } });
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;
    expect(stored.passport.evidence.some(hasLocation)).toBe(false);
    expect(passportJson(stored.passport, false)).not.toMatch(/private address|Home/);
    expect(csvTables(stored.passport, false).map((table) => table.csv).join("\n")).not.toMatch(/private address|Home/);
    expect(stored.passport.declaredContext).toBeNull();
  });
  it("sensitive fields are stripped recursively from exports", () => {
    expect(stripSensitive({ a: 1, ip: "1.2.3.4", nested: { "cf-meta-latitude": "12", token: "t", keep: [{ apiKey: "k", ok: true }] } }))
      .toEqual({ a: 1, nested: { keep: [{ ok: true }] } });
    const p = createPassport({ title: "x", evidence: evidence(), manifest, now: NOW });
    expect(JSON.parse(passportJson(p, false))).toEqual(JSON.parse(JSON.stringify(forExport(p, false))));
  });
});

describe("CSV", () => {
  it("escapes quotes, commas and newlines, and neutralises formula prefixes", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"');
    for (const s of ["+1", "-2", "@SUM(A1)", "\tx"]) expect(csvCell(s).replace(/^"/, "").startsWith("'")).toBe(true);
    for (const s of ["  =1+1", "\nmessage", "\ufeff+1", "＝1+1"]) expect(csvCell(s).replace(/^"/, "").startsWith("'")).toBe(true);
    expect(csvCell(-2)).toBe("-2"); // numbers stay numbers
    expect(csvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [[1, "x\ny"]])).toBe('a,b\r\n1,"x\ny"\r\n');
  });
  it("produces tables for measurements, stability samples, location comparison and route segments", () => {
    const p = createPassport({ title: "x", evidence: evidence(), manifest, now: NOW });
    const t = csvTables(p, false);
    expect(t.map((x) => x.id.split("-")[0])).toEqual(["measurements", "stability", "location", "route"]);
    expect(t[1].csv.trim().split("\r\n")).toHaveLength(13);
    const labelled = createPassport({ title: "x", evidence: [snapLocationCompare(compareLocations({ lat: 12.82, lon: 80.04, radiusM: 1000, label: "=cmd" }, { lat: 12.83, lon: 80.05, radiusM: 1000, label: "B" }, cells, [], SCOPE, op), { now: NOW })], manifest, now: NOW });
    expect(csvTables(labelled, false)[0].csv).toContain("'=cmd");
    expect(csvTables(labelled, true)[0].csv).not.toContain("80.04");
  });
});

describe("history store", () => {
  const entry = (i: number) => toEntry(snapRoute(pts, route, { now: NOW, id: `r${i}` }), new Date(NOW.getTime() + i * 1000), `h${i}`);
  it("saves, lists newest first, deletes and clears", () => {
    const kv = mem();
    expect(loadHistory(kv)).toEqual({ status: "ok", entries: [], invalid: [] });
    saveEntry(kv, entry(1)); saveEntry(kv, entry(2));
    const l = loadHistory(kv);
    expect(l.status === "ok" && l.entries.map((e) => e.id)).toEqual(["h2", "h1"]);
    expect(l.status === "ok" && l.entries[0].summary).toMatch(/km corridor/);
    deleteEntry(kv, "h2");
    expect((loadHistory(kv) as { entries: unknown[] }).entries).toHaveLength(1);
    clearHistory(kv, NOW);
    expect(kv.getItem(HISTORY_KEY)).toBeNull();
  });
  it("a saved passport keeps its evidence even if the draft changes afterwards", () => {
    const kv = mem();
    const ev = evidence();
    const p = createPassport({ title: "x", evidence: ev, manifest, now: NOW });
    saveEntry(kv, toEntry(p, NOW, "p"));
    ev.pop();
    const l = loadHistory(kv);
    expect(l.status === "ok" && (l.entries[0].payload as { evidence: unknown[] }).evidence).toHaveLength(4);
  });
  it("keeps a standalone analysis's source metadata from the save time", () => {
    const kv = mem();
    const currentManifest = structuredClone(manifest);
    saveEntry(kv, toEntry(evidence()[3], NOW, "saved-route", currentManifest));
    currentManifest.layers[0].recordCount = 100;
    const loaded = loadHistory(kv);
    expect(loaded.status === "ok" && loaded.entries[0].sources?.[0].recordCount).toBe(3);
  });
  it("corrupt or newer-version data is never overwritten; reset keeps a backup", () => {
    const kv = mem();
    kv.setItem(HISTORY_KEY, "{not json");
    expect(loadHistory(kv).status).toBe("corrupt");
    expect(saveEntry(kv, entry(1))).toEqual({ ok: false, reason: "blocked" });
    expect(kv.getItem(HISTORY_KEY)).toBe("{not json");
    clearHistory(kv, NOW);
    expect([...kv.data.keys()].some((k) => k.startsWith(`${HISTORY_KEY}.backup-`))).toBe(true);
    kv.setItem(HISTORY_KEY, JSON.stringify({ schema: "signal.history", version: 9, entries: [] }));
    expect(loadHistory(kv)).toEqual({ status: "unsupported", version: 9 });
    expect(saveEntry(kv, entry(1)).ok).toBe(false);
  });
  it("invalid entries are kept untouched, not silently dropped", () => {
    const kv = mem();
    kv.setItem(HISTORY_KEY, JSON.stringify({ schema: "signal.history", version: 1, entries: [{ id: "junk" }] }));
    const l = loadHistory(kv);
    expect(l.status === "ok" && [l.entries.length, l.invalid.length]).toEqual([0, 1]);
    saveEntry(kv, entry(1));
    expect(JSON.parse(kv.getItem(HISTORY_KEY)!).entries).toContainEqual({ id: "junk" });
  });
  it("limits, quota and unavailable storage", () => {
    const kv = mem();
    kv.setItem(HISTORY_KEY, JSON.stringify({ schema: "signal.history", version: 1, entries: Array.from({ length: HISTORY_LIMITS.maxEntries }, (_, i) => entry(i)) }));
    expect(saveEntry(kv, entry(999))).toEqual({ ok: false, reason: "limit_entries" });
    const full: KV = { getItem: () => null, removeItem: () => {}, setItem: () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; } };
    expect(saveEntry(full, entry(1))).toEqual({ ok: false, reason: "quota" });
    expect(loadHistory(null)).toEqual({ status: "unavailable" });
    const throwing: KV = { getItem: () => { throw new Error("denied"); }, setItem: () => {}, removeItem: () => {} };
    expect(loadHistory(throwing)).toEqual({ status: "unavailable" });
  });
});
