import { isMajorGroup, type MajorGroup } from "./operator-identity";
import { LABEL_RE, parseArea, serializeArea, type AreaSpec } from "./location-compare";
import { isValidLatLon } from "./geo";
import { parseRoute, ROUTE_LIMITS, serializeRoute, type LatLon } from "./route";
import { RADIOS } from "./types";

export type Workspace = "explore" | "compare" | "diagnose" | "insights";
export interface UrlState {
  workspace?: Workspace;
  a?: string;
  b?: string;
  radio?: string;
  /** Major operator group filter. */
  mo?: MajorGroup;
  op?: string;
  kind?: string;
  view?: { lat: number; lon: number; zoom: number };
  scan?: { lat: number; lon: number; r: number };
  /** Compare area: the whole study area (default) or the Area Scan. */
  area?: "scan";
  /** Insights mode, manually drawn route waypoints, corridor half-width (m) and density grid size. */
  im?: "route" | "density";
  route?: LatLon[];
  cw?: number;
  grid?: 1 | 2;
  /** Compare mode and the two user-defined areas (Location Compare). */
  cm?: "loc";
  la?: AreaSpec;
  lb?: AreaSpec;
}

const KINDS = ["communication_tower", "communication_mast", "telecom_facility", "other_tagged"];
/** Operator keys are brand names (e.g. "Aircel (legacy)", "Unknown operator (405-852)"), or legacy ITU names / "Unresolved MCC-MNC" from older links. */
const NAME = /^[\p{L}\p{N} .,()&/'+-]{1,80}$/u;
const num = (v: string) => (/^-?\d{1,3}(\.\d{1,7})?$/.test(v) ? Number(v) : NaN);

/**
 * Parses and validates link parameters. Anything malformed or out of range is dropped and reported in
 * `rejected`; nothing from the URL is trusted beyond these shapes. Membership checks (does this operator
 * exist in the loaded data?) happen later against the dataset.
 */
export function parseUrlState(search: string): { state: UrlState; rejected: string[] } {
  if (search.length > 4096) return { state: {}, rejected: ["query"] };
  const p = new URLSearchParams(search);
  const state: UrlState = {};
  const rejected: string[] = [];
  const take = (k: string, ok: (v: string) => boolean, set: (v: string) => void) => {
    const values = p.getAll(k);
    if (!values.length) return;
    if (values.length === 1 && ok(values[0])) set(values[0]); else rejected.push(k);
  };
  take("w", (v) => v === "explore" || v === "compare" || v === "diagnose" || v === "insights", (v) => { state.workspace = v as Workspace; });
  take("a", (v) => NAME.test(v), (v) => { state.a = v; });
  take("b", (v) => NAME.test(v), (v) => { state.b = v; });
  take("op", (v) => NAME.test(v), (v) => { state.op = v; });
  take("in", (v) => v === "scan", () => { state.area = "scan"; });
  take("mo", (v) => isMajorGroup(v), (v) => { state.mo = v as MajorGroup; });
  take("radio", (v) => (RADIOS as readonly string[]).includes(v), (v) => { state.radio = v; });
  take("kind", (v) => KINDS.includes(v), (v) => { state.kind = v; });
  take("at", (v) => {
    const [la, lo, z] = v.split(",").map(num);
    return v.split(",").length === 3 && la >= -85 && la <= 85 && lo >= -180 && lo <= 180 && z >= 2 && z <= 18;
  }, (v) => { const [lat, lon, zoom] = v.split(",").map(Number); state.view = { lat, lon, zoom }; });
  take("scan", (v) => {
    const parts = v.split(",");
    const [la, lo] = parts.map(num);
    const r = /^\d{1,5}$/.test(parts[2] ?? "") ? Number(parts[2]) : NaN;
    return parts.length === 3 && isValidLatLon(la, lo) && r >= 100 && r <= 50000;
  }, (v) => { const [lat, lon, r] = v.split(",").map(Number); state.scan = { lat, lon, r }; });
  take("im", (v) => v === "route" || v === "density", (v) => { state.im = v as "route" | "density"; });
  take("route", (v) => parseRoute(v) !== null, (v) => { state.route = parseRoute(v)!; });
  take("cw", (v) => /^\d{3,4}$/.test(v) && Number(v) >= ROUTE_LIMITS.minHalfWidthM && Number(v) <= ROUTE_LIMITS.maxHalfWidthM, (v) => { state.cw = Number(v); });
  take("grid", (v) => v === "1" || v === "2", (v) => { state.grid = Number(v) as 1 | 2; });
  take("cm", (v) => v === "loc", () => { state.cm = "loc"; });
  for (const side of ["a", "b"] as const) {
    const lab = p.get(`n${side}`);
    if (lab !== null && !LABEL_RE.test(lab)) rejected.push(`n${side}`);
    const label = lab !== null && LABEL_RE.test(lab) ? lab : null;
    take(`l${side}`, (v) => parseArea(v, label, side.toUpperCase()) !== null, (v) => { state[`l${side}`] = parseArea(v, label, side.toUpperCase())!; });
  }
  return { state, rejected };
}

const r5 = (n: number) => Number(n.toFixed(5));

/** Fixed key order and rounding, so the same state always produces the same link. */
export function serializeUrlState(s: UrlState): string {
  const p = new URLSearchParams();
  if (s.workspace && s.workspace !== "explore") p.set("w", s.workspace);
  if (s.a) p.set("a", s.a);
  if (s.b) p.set("b", s.b);
  if (s.op) p.set("op", s.op);
  if (s.radio) p.set("radio", s.radio);
  if (s.mo) p.set("mo", s.mo);
  if (s.kind) p.set("kind", s.kind);
  if (s.view) p.set("at", `${r5(s.view.lat)},${r5(s.view.lon)},${Number(s.view.zoom.toFixed(2))}`);
  if (s.area === "scan") p.set("in", "scan");
  if (s.scan) p.set("scan", `${r5(s.scan.lat)},${r5(s.scan.lon)},${Math.round(s.scan.r)}`);
  if (s.im && s.im !== "route") p.set("im", s.im);
  if (s.route && s.route.length >= 2) p.set("route", serializeRoute(s.route));
  if (s.cw) p.set("cw", String(Math.round(s.cw)));
  if (s.grid && s.grid !== 1) p.set("grid", String(s.grid));
  if (s.cm === "loc") p.set("cm", "loc");
  for (const side of ["a", "b"] as const) {
    const a = s[`l${side}`];
    if (!a) continue;
    p.set(`l${side}`, serializeArea(a));
    if (a.label !== side.toUpperCase()) p.set(`n${side}`, a.label);
  }
  const q = p.toString();
  return q ? `?${q}` : "";
}
