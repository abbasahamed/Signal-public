import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromGeolocation, isStale, STALE_AFTER_MS } from "@/lib/device-location";
import { distanceMeters } from "@/lib/geo";
import { compareOperators, operatorKey, operatorsByCount } from "@/lib/compare";
import { brandKey, CODES, IDENTITIES, identify, legacyOperatorParam, MAJOR_GROUPS, majorOf, operatorSearchText, UNKNOWN_BRAND } from "@/lib/operator-identity";
import { VERIFIED_OPERATORS } from "@/lib/operators";
import { fromFeature, type SignalFeatureCollection } from "@/lib/geojson";
import { parseUrlState, serializeUrlState } from "@/lib/url-state";

/** The REAL published dataset (1,021 OpenCelliD records), read unchanged from disk. */
const fc = JSON.parse(readFileSync("public/data/chennai-chengalpattu/ocid.geojson", "utf8")) as SignalFeatureCollection;
const cells = fc.features.map(fromFeature);

describe("operator identity registry", () => {
  it("keeps every ITU assignee verbatim and agrees with the verified ITU table", () => {
    for (const c of CODES.filter((x) => x.assignee)) {
      expect(VERIFIED_OPERATORS[`${c.mcc}-${c.mnc}`]?.operator).toBe(c.assignee);
      expect(c.sources[0].url).toContain("itu.int");
    }
  });
  it("classifies evidence: official, directory, historical (with lineage)", () => {
    const b = (mcc: number, mnc: number) => identify({ mcc, mnc });
    expect([b(404, 40).key, b(404, 40).evidence, b(404, 40).major]).toEqual(["Airtel", "official", "airtel"]);
    expect(b(404, 94).key).toBe("Airtel");
    expect([b(404, 64).key, b(404, 64).evidence]).toEqual(["BSNL", "official"]);
    expect([b(405, 869).key, b(405, 869).evidence, b(405, 869).major]).toEqual(["Jio", "directory", "jio"]);
    expect([b(405, 852).key, b(405, 852).evidence, b(405, 852).major]).toEqual(["Vi (legacy Idea)", "directory", "vi"]);
    expect([b(404, 84).key, b(404, 84).evidence, b(404, 84).major]).toEqual(["Vodafone (Vi lineage)", "historical", "vi"]);
    expect(b(404, 43).key).toBe("Vodafone (Vi lineage)");
    expect([b(404, 41).key, b(404, 41).major]).toEqual(["Aircel (legacy)", "other"]);
    expect([b(405, 44).key, b(405, 44).major]).toEqual(["Tata Docomo (legacy)", "other"]);
    expect([b(405, 20).key, b(405, 20).major]).toEqual(["Reliance Communications (legacy)", "other"]);
  });
  it("directory matches cite three independent directories with verbatim entries", () => {
    for (const code of ["405-869", "405-852"]) {
      const c = CODES.find((x) => `${x.mcc}-${x.mnc}` === code)!;
      expect(c.assignee).toBeNull();
      expect(c.sources.map((s) => new URL(s.url).hostname)).toEqual(["mcc-mnc.org", "www.e164.com", "docs.melissa.com"]);
      expect(c.directoryEntries).toHaveLength(3);
    }
    expect(CODES.find((x) => x.mnc === 869)!.directoryEntries.join(" ")).toMatch(/Jio|JIO/);
  });
  it("never maps Reliance Communications to Jio, and never moves Tata or Aircel to a successor", () => {
    expect(identify({ mcc: 405, mnc: 20 }).key).not.toMatch(/Jio/);
    expect(identify({ mcc: 405, mnc: 20 }).major).toBe("other");
    expect(identify({ mcc: 405, mnc: 44 }).major).toBe("other");
    expect(identify({ mcc: 404, mnc: 41 }).major).toBe("other");
    for (const i of Object.values(IDENTITIES)) if (i.evidence !== "official") expect(i.limitation).toMatch(/may not reflect who operates this cell today/);
  });
  it("unlisted codes fall back by code and are never merged", () => {
    expect(identify({ mcc: 1, mnc: 1 }).key).toBe("Unknown operator (1-1)");
    expect(identify({ mcc: 1, mnc: 2 }).key).not.toBe(identify({ mcc: 1, mnc: 1 }).key);
    expect(identify({ mcc: 1, mnc: 1 })).toMatchObject({ brand: UNKNOWN_BRAND, evidence: "unresolved", major: "other" });
    expect(identify({ mcc: null, mnc: null }).key).toBe("Unknown operator (no code)");
  });
  it("search text covers brand, major group, historical assignee, successor and MCC/MNC", () => {
    const t = operatorSearchText({ mcc: 404, mnc: 84 });
    for (const x of ["Vodafone (Vi lineage)", "Vi", "Hutchison Essar South Ltd.", "404-84", "Vodafone Idea"]) expect(t).toContain(x);
    expect(operatorSearchText({ mcc: 405, mnc: 869 })).toContain("Jio");
    expect(operatorSearchText({ mcc: 405, mnc: 20 })).not.toMatch(/Jio/);
  });
  it("links from every earlier scheme still resolve", () => {
    expect(legacyOperatorParam("Bharti Airtel Ltd.")).toBe("Airtel");
    expect(legacyOperatorParam("Aircell Cellular Ltd")).toBe("Aircel (legacy)");
    expect(legacyOperatorParam("Unresolved 405-869")).toBe("Jio");
    expect(legacyOperatorParam("Unknown operator (405-869)")).toBe("Jio");
    expect(legacyOperatorParam("Unknown operator (405-852)")).toBe("Vi (legacy Idea)");
    expect(legacyOperatorParam("Hutch/Vodafone (legacy)")).toBe("Vodafone (Vi lineage)");
    expect(legacyOperatorParam("Hutchison Essar South Ltd.")).toBe("Vodafone (Vi lineage)");
    expect(legacyOperatorParam("Reliance Jio")).toBeNull();
    expect(parseUrlState(serializeUrlState({ workspace: "explore", mo: "jio" })).state.mo).toBe("jio");
    expect(parseUrlState("?mo=airtel2").rejected).toContain("mo");
  });
});

describe("brand aggregation on the real dataset", () => {
  const counts = operatorsByCount(cells);
  it("preserves the total, loses no record and duplicates none", () => {
    expect(cells).toHaveLength(1021);
    expect(new Set(cells.map((r) => r.id)).size).toBe(1021);
    expect(counts.reduce((a, c) => a + c.count, 0)).toBe(1021);
    expect(new Set(cells.map((r) => `${r.lat},${r.lon}`)).size).toBe(27);
  });
  it("groups only documented common brands; counts match the raw codes", () => {
    const raw = (codes: string[]) => cells.filter((r) => codes.includes(`${r.mcc}-${r.mnc}`)).length;
    const n = Object.fromEntries(counts.map((c) => [c.key, c.count]));
    expect(n.Airtel).toBe(raw(["404-40", "404-94"]));
    expect(n["Vodafone (Vi lineage)"]).toBe(raw(["404-84", "404-43"]));
    expect(n["Tata Docomo (legacy)"]).toBe(raw(["405-44", "405-35"]));
    expect(n.Jio).toBe(raw(["405-869"]));
    expect(n["Vi (legacy Idea)"]).toBe(raw(["405-852"]));
    expect(Object.keys(n).sort()).toEqual(["Aircel (legacy)", "Airtel", "BSNL", "Jio", "Reliance Communications (legacy)",
      "Tata Docomo (legacy)", "Vi (legacy Idea)", "Vodafone (Vi lineage)"]);
  });
  it("major groups partition every record exactly once", () => {
    const m = Object.fromEntries(MAJOR_GROUPS.map((g) => [g.id, cells.filter((r) => majorOf(r) === g.id).length]));
    expect(Object.values(m).reduce((a, b) => a + b, 0)).toBe(1021);
    const raw = (codes: string[]) => cells.filter((r) => codes.includes(`${r.mcc}-${r.mnc}`)).length;
    expect(m).toEqual({ jio: raw(["405-869"]), airtel: raw(["404-40", "404-94"]), vi: raw(["405-852", "404-84", "404-43"]), bsnl: raw(["404-64"]), other: raw(["404-41", "405-44", "405-35", "405-20"]) });
  });
  it("the raw record is untouched: networkOperator stays the verbatim assignee", () => {
    const r = cells.find((c) => c.mcc === 404 && c.mnc === 41)!;
    expect(r.networkOperator).toBe("Aircell Cellular Ltd");
    expect(operatorKey(r)).toBe(brandKey(r));
    expect(compareOperators(cells, "Airtel", "BSNL").a.records).toBe(cells.filter((c) => c.networkOperator === "Bharti Airtel Ltd.").length);
  });
});

describe("device position", () => {
  const pos = (o: Partial<{ accuracy: number; heading: number | null; speed: number | null }>, t = 1_000) =>
    ({ coords: { latitude: 12.8234, longitude: 80.0456, accuracy: 35, heading: null, speed: null, ...o }, timestamp: t });
  it("keeps the browser-reported accuracy and never invents one", () => {
    expect(fromGeolocation(pos({})).accuracyM).toBe(35);
    expect(fromGeolocation(pos({ accuracy: 0 })).accuracyM).toBeNull();
    expect(fromGeolocation(pos({ accuracy: Number.NaN })).accuracyM).toBeNull();
  });
  it("shows heading only when reported while moving", () => {
    expect(fromGeolocation(pos({ heading: 90, speed: 0 })).headingDeg).toBeNull();
    expect(fromGeolocation(pos({ heading: null, speed: 3 })).headingDeg).toBeNull();
    expect(fromGeolocation(pos({ heading: 450, speed: 3 })).headingDeg).toBe(90);
  });
  it("is stale after two minutes", () => {
    const p = fromGeolocation(pos({}, 0));
    expect(isStale(p, STALE_AFTER_MS)).toBe(false);
    expect(isStale(p, STALE_AFTER_MS + 1)).toBe(true);
  });
  it("nearest reported coordinate distance matches an independent haversine", () => {
    const me = { lat: 12.8234, lon: 80.0456 };
    const R = 6371008.8, d2r = Math.PI / 180;
    const hav = (a: typeof me, b: typeof me) => 2 * R * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * d2r) / 2) ** 2 + Math.cos(a.lat * d2r) * Math.cos(b.lat * d2r) * Math.sin(((b.lon - a.lon) * d2r) / 2) ** 2));
    const nearest = Math.min(...cells.map((c) => distanceMeters(me, c)));
    expect(Math.abs(nearest - Math.min(...cells.map((c) => hav(me, c))))).toBeLessThan(0.01);
  });
});
