import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { hasStreetDetail, packZoomAt, parsePack } from "@/lib/local-basemap";

/** Phase 08.4.3: the offline regional basemap pack (public/basemap/region.pack). */
const file = readFileSync("public/basemap/region.pack");
const real = parsePack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));

function makePack(header: object, body = Buffer.alloc(0), magic = "SGB1") {
  const h = Buffer.from(JSON.stringify(header));
  const head = Buffer.alloc(8); head.write(magic, 0, "ascii"); head.writeUInt32LE(h.length, 4);
  const b = Buffer.concat([head, h, body]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
const styles = { light: { version: 8, sources: {}, layers: [] }, dark: { version: 8, sources: {}, layers: [] } };

describe("offline basemap pack", () => {
  it("rejects malformed packs", () => {
    expect(() => parsePack(makePack({ styles, index: {} }, Buffer.alloc(0), "XXXX"))).toThrow(/Not a basemap pack/);
    expect(() => parsePack(makePack({ styles, index: { "t/0/0/0": [0, 10] } }, Buffer.alloc(4)))).toThrow(/Corrupt/);
    expect(() => parsePack(makePack({ index: {} }))).toThrow(/no styles/);
    expect(() => parsePack(new ArrayBuffer(4))).toThrow();
  });

  it("the shipped pack is self-contained: no external URL in its styles, every entry decompresses", () => {
    for (const theme of ["light", "dark"] as const) {
      const st = real.styles[theme] as unknown as { layers: unknown[]; sprite: string; glyphs: string; sources: Record<string, { tiles?: string[]; url?: string }> };
      // Every URL MapLibre would request is local (the only https links are the attribution credits).
      expect(JSON.stringify(st.layers)).not.toMatch(/https?:\/\//);
      expect(st.sprite).toMatch(/^signal-local:/);
      for (const src of Object.values(st.sources)) { expect(src.url).toBeUndefined(); expect(src.tiles?.every((t) => t.startsWith("signal-local://"))).toBe(true); }
      expect(real.styles[theme].glyphs).toMatch(/^signal-local:/);
      expect(Object.keys(real.styles[theme].sources)).toEqual(["openmaptiles"]);
    }
    for (const [o, l] of Object.values(real.index)) expect(gunzipSync(real.bytes.subarray(o, o + l)).length).toBeGreaterThan(0);
    expect(Object.keys(real.index).filter((k) => k.startsWith("s/"))).toEqual(expect.arrayContaining(["s/sprite.json", "s/sprite.png", "s/sprite@2x.json", "s/sprite@2x.png"]));
  });

  it("keeps the attribution the licences require", () => {
    const attribution = (real.styles.light.sources.openmaptiles as { attribution?: string }).attribution ?? "";
    expect(attribution).toMatch(/OpenMapTiles/);
    expect(attribution).toMatch(/OpenStreetMap/);
  });

  it("covers the study area at street level, the region coarser, and nothing far away", () => {
    expect(packZoomAt(12.82, 80.04, real)).toBe(14);
    expect(hasStreetDetail(12.82, 80.04, real)).toBe(true);
    expect(packZoomAt(13.0827, 80.2757, real)).toBe(12); // central Chennai
    expect(hasStreetDetail(13.0827, 80.2757, real)).toBe(false);
    expect(packZoomAt(28.6139, 77.209, real)).toBeNull(); // Delhi
    expect(hasStreetDetail(51.5, -0.12, real)).toBe(false);
    for (const z of [10, 11, 12, 13, 14]) expect(Object.keys(real.index).some((k) => k.startsWith(`t/${z}/`))).toBe(true);
  });

  it("stays within the hosting budget and the provider's offline-download limits", () => {
    expect(file.length).toBeLessThan(12 * 1024 * 1024);
    expect(Object.keys(real.index).filter((k) => k.startsWith("t/")).length).toBeLessThanOrEqual(3000);
  });

  it("round-trips a synthetic entry", () => {
    const gz = gzipSync(Buffer.from("tile"));
    const p = parsePack(makePack({ styles, coverage: [{ zooms: [14], bbox: [0, 0, 1, 1] }], index: { "t/14/0/0": [0, gz.length] } }, gz));
    expect(gunzipSync(p.bytes.subarray(0, gz.length)).toString()).toBe("tile");
    expect(packZoomAt(0.5, 0.5, p)).toBe(14);
  });
});
