import { coordKey } from "./aggregate";
import { brandKey, UNKNOWN_BRAND } from "./operator-identity";
import { distanceMeters } from "./geo";
import { scanRegionsStatus, type ScopeStatus } from "./scope";
import { RADIOS, type BBox, type SignalRecord } from "./types";

/** Operator key used across Signal: the documented brand identity (src/lib/operator-identity.ts). */
export const operatorKey = (r: SignalRecord): string => brandKey(r);

/** Radios always shown in comparisons (even at zero) plus any other radio present in the data. */
const BASE_RADIOS = ["GSM", "UMTS", "LTE"];

export interface RadioShare { radio: string; count: number; /** % of this operator's records, 1 dp; null when it has none. */ pct: number | null }
export interface OperatorSummary {
  key: string;
  resolved: boolean;
  records: number;
  coordinates: number;
  radios: RadioShare[];
}
export type LocationKind = "shared" | "a" | "b";
export interface CompareLocation { key: string; lat: number; lon: number; a: number; b: number; kind: LocationKind }
export interface CompareScope {
  kind: "study" | "scan";
  /** For scans: how the circle relates to the cellular study area. */
  status: ScopeStatus | null;
  centre: { lat: number; lon: number } | null;
  radiusM: number | null;
}
export interface Comparison {
  a: OperatorSummary;
  b: OperatorSummary;
  sameOperator: boolean;
  shared: number;
  onlyA: number;
  onlyB: number;
  locations: CompareLocation[];
  scope: CompareScope;
}

export function pct(n: number, total: number): number | null {
  return total > 0 ? Math.round((n / total) * 1000) / 10 : null;
}

export function radiosFor(cells: readonly SignalRecord[]): string[] {
  const present = new Set(cells.map((r) => r.radio).filter((r): r is NonNullable<typeof r> => !!r));
  return RADIOS.filter((r) => BASE_RADIOS.includes(r) || present.has(r));
}

function summarise(key: string, recs: readonly SignalRecord[], radios: readonly string[]): OperatorSummary {
  const coords = new Set(recs.map((r) => coordKey(r.lat, r.lon)));
  return {
    key,
    resolved: !key.startsWith(UNKNOWN_BRAND),
    records: recs.length,
    coordinates: coords.size,
    radios: radios.map((radio) => {
      const count = recs.filter((r) => r.radio === radio).length;
      return { radio, count, pct: pct(count, recs.length) };
    }),
  };
}

/**
 * Compares two historical network assignments over cell records — counts only.
 * Deterministic: locations sorted by key; no ranking, no quality inference.
 * With `scan`, only records within the geodesic radius are included and the scope status is reported.
 */
export function compareOperators(
  cells: readonly SignalRecord[],
  a: string,
  b: string,
  opts: { scan?: { centre: { lat: number; lon: number }; radiusM: number } | null; scopeBbox?: BBox | null; scopeRegions?: readonly BBox[]; operatorOf?: typeof operatorKey } = {},
): Comparison {
  const regions = opts.scopeRegions ?? (opts.scopeBbox ? [opts.scopeBbox] : []);
  const radios = radiosFor(cells);
  const inScope = opts.scan
    ? cells.filter((r) => distanceMeters(opts.scan!.centre, r) <= opts.scan!.radiusM)
    : cells;
  const resolve = opts.operatorOf ?? operatorKey;
  const recsA = inScope.filter((r) => resolve(r) === a);
  const recsB = inScope.filter((r) => resolve(r) === b);
  const byLoc = new Map<string, CompareLocation>();
  const add = (r: SignalRecord, side: "a" | "b") => {
    const key = coordKey(r.lat, r.lon);
    const loc = byLoc.get(key) ?? { key, lat: r.lat, lon: r.lon, a: 0, b: 0, kind: "a" as LocationKind };
    loc[side]++;
    byLoc.set(key, loc);
  };
  recsA.forEach((r) => add(r, "a"));
  if (a !== b) recsB.forEach((r) => add(r, "b"));
  const locations = [...byLoc.values()]
    .map((l) => ({ ...l, kind: (l.a > 0 && l.b > 0 ? "shared" : l.a > 0 ? "a" : "b") as LocationKind }))
    .sort((x, y) => x.key.localeCompare(y.key));
  return {
    a: summarise(a, recsA, radios),
    b: summarise(b, recsB, radios),
    sameOperator: a === b,
    shared: locations.filter((l) => l.kind === "shared").length,
    onlyA: locations.filter((l) => l.kind === "a").length,
    onlyB: locations.filter((l) => l.kind === "b").length,
    locations,
    scope: opts.scan
      ? { kind: "scan", status: regions.length ? scanRegionsStatus(opts.scan.centre, opts.scan.radiusM, regions) : null, centre: opts.scan.centre, radiusM: opts.scan.radiusM }
      : { kind: "study", status: null, centre: null, radiusM: null },
  };
}

/** Operators present in the data, most records first, ties by name (deterministic default selection). */
export function operatorsByCount(cells: readonly SignalRecord[]): { key: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of cells) m.set(operatorKey(r), (m.get(operatorKey(r)) ?? 0) + 1);
  return [...m.entries()].map(([key, count]) => ({ key, count })).sort((x, y) => y.count - x.count || x.key.localeCompare(y.key));
}
