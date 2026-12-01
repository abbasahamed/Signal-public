/**
 * Primary source, API path: OpenCelliD /cell/getInArea (CC BY-SA 4.0), used when the per-country
 * export is unavailable (Phase 01.1: MCC 404/405 exports returned FILE_NOT_FOUND).
 *
 * Constraints (docs.opencellid.org): key required; 1,000 credits/day; BBOX ≤ 4 km²; ≤ 50 cells per call;
 * coordinates for MCC 404–406 are rounded to 2 decimals. Because positions snap to a 0.01° grid,
 * we query one ~0.9 × 0.9 km box per grid point (no overlaps), paginate, and check completeness
 * against /cell/getInAreaSize. Hard credit cap: OCID_MAX_CREDITS (default 400). Key is never logged.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RAW, USER_AGENT, ensureDir, loadEnv, stamp } from "./common";

loadEnv();
const key = process.env.OPENCELLID_API_KEY?.trim();
if (!key) { console.error("BLOCKED: OPENCELLID_API_KEY is not set."); process.exit(2); }
const MAX = Number(process.env.OCID_MAX_CREDITS ?? 400);
// Study area: grid points around Kattankulathur (default 12.79–12.85 N, 80.01–80.07 E = 7 × 7 points).
const [lat0, lat1, lon0, lon1] = (process.env.OCID_STUDY_AREA ?? "12.79,12.85,80.01,80.07").split(",").map(Number);
const STEP = 0.01, HALF = 0.004;
let credits = 0;

async function call(path: string, params: Record<string, string | number>) {
  if (credits >= MAX) throw new Error(`credit cap ${MAX} reached`);
  credits++;
  const qs = new URLSearchParams({ key: key!, format: "json", ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  const res = await fetch(`https://opencellid.org/cell/${path}?${qs}`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(60_000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`${path} HTTP ${res.status} code ${body.code ?? "?"}: ${String(body.error ?? "").replaceAll(key!, "<redacted>")}`);
  await new Promise((r) => setTimeout(r, 150));
  return body;
}

const cells: Record<string, unknown>[] = [];
const boxes: { lat: number; lon: number; expected: number; fetched: number; unique: number }[] = [];
const acquiredAt = new Date().toISOString();
let stopped: string | null = null;
outer: for (let la = lat0; la <= lat1 + 1e-9; la += STEP) for (let lo = lon0; lo <= lon1 + 1e-9; lo += STEP) {
  const lat = Math.round(la * 100) / 100, lon = Math.round(lo * 100) / 100;
  const BBOX = `${(lat - HALF).toFixed(3)},${(lon - HALF).toFixed(3)},${(lat + HALF).toFixed(3)},${(lon + HALF).toFixed(3)}`;
  try {
    const { count } = await call("getInAreaSize", { BBOX });
    const seen = new Map<string, Record<string, unknown>>();
    for (let offset = 0; offset < count; offset += 50) {
      const page = await call("getInArea", { BBOX, limit: 50, offset });
      for (const c of page.cells ?? []) seen.set(`${c.radio}:${c.mcc}-${c.mnc}-${c.lac}-${c.tac}-${c.cellid}`, c);
      if ((page.cells ?? []).length < 50) break;
    }
    cells.push(...seen.values());
    boxes.push({ lat, lon, expected: count, fetched: seen.size, unique: seen.size });
  } catch (e) { stopped = (e as Error).message; break outer; }
}
const dir = ensureDir(join(RAW, "opencellid-api"));
const out = join(dir, `study-${stamp(new Date(acquiredAt))}.json`);
const summary = { acquiredAt, studyArea: { lat0, lat1, lon0, lon1, step: STEP, half: HALF }, creditsUsed: credits, stoppedEarly: stopped, boxes: boxes.length,
  expectedTotal: boxes.reduce((s, b) => s + b.expected, 0), fetchedTotal: cells.length, incompleteBoxes: boxes.filter((b) => b.fetched !== b.expected).length };
writeFileSync(out, JSON.stringify({ summary, boxes, cells }));
console.log(JSON.stringify(summary));
process.exit(stopped ? 1 : 0);
