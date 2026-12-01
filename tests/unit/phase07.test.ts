import { describe, expect, it } from "vitest";
import { GET, HEAD } from "@/app/api/measure/latency/route";
import { countBy, distanceMeters, recordsWithinRadius } from "@/lib/geo";
import { pathLengthM, pointToSegment, validateRoute } from "@/lib/route";
import { parseUrlState } from "@/lib/url-state";
import { normaliseOcidRow } from "@/lib/normalize-ocid";
import { SYNTH_ACQUIRED_AT } from "../fixtures/synthetic";

describe("Phase 07 geographic reference checks", () => {
  it("uses longitude and latitude in order across the date line", () => {
    const centre = { lat: 1, lon: 179.99 };
    const fix = normaliseOcidRow("LTE,1,1,1,123,,-179.99,1,1000,,1,,,0", { acquiredAt: SYNTH_ACQUIRED_AT });
    if (!fix.ok) throw new Error(fix.reason);
    const expected = 2 * 6_371_008.8 * Math.asin(Math.cos(Math.PI / 180) * Math.sin(0.01 * Math.PI / 180));
    expect(distanceMeters(centre, fix.record)).toBeCloseTo(expected, 6);
    expect(recordsWithinRadius([fix.record], centre, expected + 1e-6)).toHaveLength(1);
    expect(recordsWithinRadius([fix.record], centre, expected - 1)).toHaveLength(0);
  });

  it("projects a point near a segment start and rejects a route with no movement", () => {
    const a = { lat: 0, lon: 80 };
    const b = { lat: 0, lon: 80.01 };
    const point = { lat: 0.000001, lon: 80.000001 };
    const metresPerDegree = Math.PI * 6_371_008.8 / 180;
    expect(pathLengthM([a, b])).toBeCloseTo(0.01 * metresPerDegree, 6);
    const projection = pointToSegment(point, a, b);
    expect(projection.distanceM).toBeCloseTo(0.000001 * metresPerDegree, 6);
    expect(projection.alongM).toBeCloseTo(0.000001 * metresPerDegree, 6);
    expect(validateRoute([a, a])).toEqual({ ok: false, errors: ["zero_length"] });
  });
});

describe("Phase 07 input boundaries", () => {
  it("rejects an invalid scan centre and bounds parsing", () => {
    expect(parseUrlState("?scan=0,0,2000")).toEqual({ state: {}, rejected: ["scan"] });
    expect(parseUrlState("?at=12.82,80.04,14&at=13,80,13").rejected).toContain("at");
    expect(parseUrlState("?route=" + "x".repeat(4096))).toEqual({ state: {}, rejected: ["query"] });
    expect(Object.keys(countBy(["constructor", "__proto__", "__proto__"], (v) => v))).toHaveLength(2);
    expect(Object.hasOwn(countBy(["__proto__"], (v) => v), "__proto__")).toBe(true);
  });

  it("enforces the empty-response latency contract for both supported methods", async () => {
    const origin = "https://signal.test/api/measure/latency";
    for (const method of [GET, HEAD]) {
      for (const [query, status] of [["", 200], ["?bytes=0", 200], ["?bytes=0&during=stability&r=-1-1", 200], ["?bytes=1", 400], ["?bytes=0&bytes=1", 400], ["?bytes=0&extra=1", 400]] as const) {
        const result = method(new Request(origin + query));
        expect(result.status).toBe(status);
        expect(result.headers.get("cache-control")).toContain("no-store");
        expect(await result.text()).toBe("");
      }
    }
  });
});
