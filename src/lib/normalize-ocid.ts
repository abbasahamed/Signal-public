import { isValidLatLon } from "./geo";
import { resolveOperator } from "./operators";
import { RADIOS, type NormaliseResult, type Radio } from "./types";

/** Column order of OpenCelliD exports (docs.opencellid.org/docs/downloads/database-format). */
export const OCID_COLUMNS = [
  "radio", "mcc", "net", "area", "cell", "unit", "lon", "lat",
  "range", "samples", "changeable", "created", "updated", "averageSignal",
] as const;

const INT = /^-?\d+$/;
const NUM = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;

function int(v: string | undefined): number | null {
  if (v === undefined || v.trim() === "") return null;
  return INT.test(v.trim()) ? Number(v.trim()) : NaN;
}

function iso(unix: number | null): string | null {
  return unix === null || Number.isNaN(unix) ? null : new Date(unix * 1000).toISOString();
}

export interface OcidContext {
  acquiredAt: string;
  /** Coordinates delivered rounded (API: 2 decimals for MCC 404–406). null = full precision export. */
  coordinatePrecisionDecimals?: number | null;
}

export function normaliseOcidRow(line: string, ctx: OcidContext): NormaliseResult {
  const cols = line.trim().split(",");
  if (cols.length !== OCID_COLUMNS.length) return { ok: false, reason: `column_count_${cols.length}` };
  const [radioRaw, mccS, netS, areaS, cellS, unitS, lonS, latS, rangeS, samplesS, , createdS, updatedS] = cols;
  const radio = radioRaw.trim().toUpperCase() as Radio;
  if (!RADIOS.includes(radio)) return { ok: false, reason: "unknown_radio" };
  if (!NUM.test(lonS.trim()) || !NUM.test(latS.trim())) return { ok: false, reason: "non_numeric_coordinate" };
  const lat = Number(latS), lon = Number(lonS);
  if (!isValidLatLon(lat, lon)) return { ok: false, reason: "invalid_coordinate" };
  const mcc = int(mccS), mnc = int(netS), area = int(areaS), cell = int(cellS), unit = int(unitS);
  const range = int(rangeS), samples = int(samplesS), created = int(createdS), updated = int(updatedS);
  if (mcc === null || Number.isNaN(mcc) || mcc < 1 || mcc > 999) return { ok: false, reason: "invalid_mcc" };
  if (mnc === null || Number.isNaN(mnc) || mnc < 0) return { ok: false, reason: "invalid_mnc" };
  if (area === null || Number.isNaN(area) || area < 0) return { ok: false, reason: "invalid_area" };
  if (cell === null || Number.isNaN(cell) || cell < 0) return { ok: false, reason: "invalid_cell" };
  for (const [v, name] of [[unit, "unit"], [range, "range"], [samples, "samples"], [created, "created"], [updated, "updated"]] as const) {
    if (v !== null && (Number.isNaN(v) || v < 0)) return { ok: false, reason: `invalid_${name}` };
  }
  const tuple = `${radio}:${mcc}-${mnc}-${area}-${cell}`;
  return {
    ok: true,
    record: {
      id: `ocid:${tuple}`,
      lat, lon,
      recordType: "estimated_cell",
      mcc, mnc,
      networkOperator: resolveOperator(mcc, mnc),
      infrastructureOperator: null,
      infrastructureKind: null,
      mobilePhoneTagged: null,
      radio,
      cellId: cell,
      areaCode: area,
      unit: unit !== null && unit >= 0 ? unit : null,
      observationCount: samples,
      sourceRangeMeters: range,
      firstSeenAt: iso(created),
      lastUpdatedAt: iso(updated),
      name: null,
      uncertainty: {
        kind: "source_range_estimate",
        meters: range,
        coordinatePrecisionDecimals: ctx.coordinatePrecisionDecimals ?? null,
      },
      provenance: { source: "opencellid", sourceRef: tuple, licence: "CC-BY-SA-4.0", acquiredAt: ctx.acquiredAt },
    },
  };
}

/** Cell object returned by /cell/getInArea?format=json. */
export interface OcidApiCell {
  radio: string; mcc: number; mnc: number; lac: number; tac?: number; cellid: number;
  lat: number; lon: number; range?: number; samples?: number;
}

/**
 * Adapts an API cell to the export column order and reuses normaliseOcidRow.
 * - Area code: TAC for LTE when present, else LAC.
 * - The API returns no created/updated timestamps → null.
 * - API `samples` is 1 when no upstream count is available (documented), so 1 is treated as unknown → null.
 */
export function normaliseOcidApiCell(c: OcidApiCell, ctx: OcidContext): NormaliseResult {
  if (!c || typeof c !== "object") return { ok: false, reason: "malformed_element" };
  const area = c.radio === "LTE" && c.tac ? c.tac : c.lac;
  const samples = typeof c.samples === "number" && c.samples > 1 ? c.samples : "";
  const row = [c.radio, c.mcc, c.mnc, area, c.cellid, "", c.lon, c.lat, c.range ?? "", samples, 1, "", "", 0].map((v) => (v === undefined || v === null ? "" : String(v))).join(",");
  return normaliseOcidRow(row, ctx);
}
