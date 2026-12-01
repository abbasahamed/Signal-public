import { describe, expect, it } from "vitest";
import { compareOperators, operatorKey, operatorsByCount, pct, radiosFor } from "@/lib/compare";
import { distanceToBBox } from "@/lib/scope";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import { parseUrlState, serializeUrlState } from "@/lib/url-state";
import type { BBox } from "@/lib/types";
import { SYNTH_ACQUIRED_AT as AT } from "../fixtures/synthetic";

/** SYNTHETIC cells. MCC 001 = ITU test network; operator names come from an injected-free resolution (unresolved). */
let cid = 0;
const cell = (radio: string, mnc: number, lat: number, lon: number) => {
  const r = normaliseOcidRow(`${radio},1,${mnc},1,${++cid},,${lon},${lat},1000,,1,,,0`, { acquiredAt: AT, coordinatePrecisionDecimals: 2 });
  if (!r.ok) throw new Error(r.reason);
  return r.record;
};
const A = "Unknown operator (1-1)", B = "Unknown operator (1-2)"; // MCC 001 is a test network: no assignment, shown by code
const cells = [
  cell("GSM", 1, 12.81, 80.03), cell("LTE", 1, 12.81, 80.03), cell("UMTS", 1, 12.82, 80.03),
  cell("GSM", 2, 12.81, 80.03), cell("GSM", 2, 12.83, 80.05),
  cell("LTE", 3, 12.84, 80.06),
];

describe("compareOperators (synthetic)", () => {
  const c = compareOperators(cells, A, B);
  it("counts records and distinct reported coordinates per assignment", () => {
    expect([c.a.records, c.a.coordinates, c.b.records, c.b.coordinates]).toEqual([3, 2, 2, 2]);
  });
  it("technology distribution with percentages of each assignment's records", () => {
    expect(c.a.radios).toEqual([
      { radio: "GSM", count: 1, pct: 33.3 }, { radio: "UMTS", count: 1, pct: 33.3 }, { radio: "LTE", count: 1, pct: 33.3 },
    ]);
    expect(c.b.radios.map((r) => [r.radio, r.count, r.pct])).toEqual([["GSM", 2, 100], ["UMTS", 0, 0], ["LTE", 0, 0]]);
  });
  it("shared and exclusive coordinates", () => {
    expect([c.shared, c.onlyA, c.onlyB]).toEqual([1, 1, 1]);
    expect(c.locations.map((l) => [l.key, l.kind, l.a, l.b])).toEqual([
      ["12.81,80.03", "shared", 2, 1], ["12.82,80.03", "a", 1, 0], ["12.83,80.05", "b", 0, 1],
    ]);
  });
  it("is deterministic regardless of input order", () => {
    expect(compareOperators([...cells].reverse(), A, B)).toEqual(c);
  });
  it("empty assignment yields zeros and null percentages", () => {
    const e = compareOperators(cells, A, "Unknown operator (1-99)");
    expect(e.b).toMatchObject({ records: 0, coordinates: 0 });
    expect(e.b.radios.every((r) => r.count === 0 && r.pct === null)).toBe(true);
    expect([e.shared, e.onlyA, e.onlyB]).toEqual([0, 2, 0]);
  });
  it("same assignment on both sides is flagged and not double-counted", () => {
    const s = compareOperators(cells, A, A);
    expect(s.sameOperator).toBe(true);
    expect(s.locations.every((l) => l.kind === "a")).toBe(true);
  });
  it("unresolved assignments are labelled by MCC-MNC, never guessed", () => {
    expect(operatorKey(cells[0])).toBe("Unknown operator (1-1)");
    expect(c.a.resolved).toBe(false);
  });
  it("scan scope filters by geodesic radius and reports partial scope", () => {
    const bbox: BBox = [80.02, 12.8, 80.04, 12.82];
    const s = compareOperators(cells, A, B, { scan: { centre: { lat: 12.81, lon: 80.03 }, radiusM: 1200 }, scopeBbox: bbox });
    expect([s.a.records, s.b.records]).toEqual([3, 1]); // 12.82,80.03 is ~1.1 km away; 12.83,80.05 is ~3 km
    expect(s.scope).toMatchObject({ kind: "scan", status: "partial", radiusM: 1200 });
    const out = compareOperators(cells, A, B, { scan: { centre: { lat: 13.08, lon: 80.27 }, radiusM: 1000 }, scopeBbox: bbox });
    expect(out.scope.status).toBe("outside");
    expect(out.a.records + out.b.records).toBe(0);
  });
  it("radios: GSM/UMTS/LTE always, plus others present", () => {
    expect(radiosFor(cells)).toEqual(["GSM", "UMTS", "LTE"]);
    expect(radiosFor([])).toEqual(["GSM", "UMTS", "LTE"]);
  });
  it("operatorsByCount orders by count then name", () => {
    expect(operatorsByCount(cells).map((o) => o.key)).toEqual([A, B, "Unknown operator (1-3)"]);
  });
  it("pct rounds to one decimal and handles zero totals", () => {
    expect([pct(1, 3), pct(2, 3), pct(0, 0)]).toEqual([33.3, 66.7, null]);
  });
  it("distanceToBBox is 0 inside and positive outside", () => {
    const bbox: BBox = [80.0, 12.8, 80.1, 12.9];
    expect(distanceToBBox({ lat: 12.85, lon: 80.05 }, bbox)).toBe(0);
    expect(distanceToBBox({ lat: 13.0, lon: 80.05 }, bbox)).toBeCloseTo(11_119, -2);
  });
});

describe("URL state", () => {
  it("round-trips a full state with fixed ordering and rounding", () => {
    const q = serializeUrlState({ workspace: "compare", a: "Bharti Airtel Ltd.", b: "Unresolved 405-869", radio: "LTE", op: "BSNL", kind: "telecom_facility",
      view: { lat: 12.823123456, lon: 80.044, zoom: 12.3456 }, scan: { lat: 12.8231, lon: 80.0442, r: 2000.4 } });
    expect(q).toBe("?w=compare&a=Bharti+Airtel+Ltd.&b=Unresolved+405-869&op=BSNL&radio=LTE&kind=telecom_facility&at=12.82312%2C80.044%2C12.35&scan=12.8231%2C80.0442%2C2000");
    const { state, rejected } = parseUrlState(q);
    expect(rejected).toEqual([]);
    expect(state).toEqual({ workspace: "compare", a: "Bharti Airtel Ltd.", b: "Unresolved 405-869", op: "BSNL", radio: "LTE", kind: "telecom_facility",
      view: { lat: 12.82312, lon: 80.044, zoom: 12.35 }, scan: { lat: 12.8231, lon: 80.0442, r: 2000 } });
  });
  it("omits defaults", () => expect(serializeUrlState({ workspace: "explore" })).toBe(""));
  it("compare area round-trips and rejects unknown values", () => {
    expect(parseUrlState(serializeUrlState({ workspace: "compare", area: "scan" })).state).toEqual({ workspace: "compare", area: "scan" });
    expect(parseUrlState("?in=everywhere").rejected).toEqual(["in"]);
  });
  it.each([
    ["w=admin", "w"], ["radio=5G", "radio"], ["kind=antenna", "kind"],
    ["at=91,80,12", "at"], ["at=12.8,80,40", "at"], ["at=12.8,80", "at"], ["at=abc,80,12", "at"], ["at=1e3,80,12", "at"],
    ["scan=12.8,80.04,50", "scan"], ["scan=12.8,80.04,999999", "scan"], ["scan=12.8,80.04,1.5", "scan"],
    ["a=%3Cscript%3E", "a"], [`b=${"x".repeat(81)}`, "b"], ["op=javascript:alert(1)", "op"],
  ])("rejects %s", (q, key) => {
    const { state, rejected } = parseUrlState(`?${q}`);
    expect(rejected).toEqual([key]);
    expect(Object.keys(state)).toEqual([]);
  });
  it("keeps valid keys when others are invalid", () => {
    const { state, rejected } = parseUrlState("?w=compare&radio=5G&a=BSNL");
    expect(state).toEqual({ workspace: "compare", a: "BSNL" });
    expect(rejected).toEqual(["radio"]);
  });
});
