import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { gzipSync, gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { checkQuota, coordinateDecimals, downloadOcid, inspectCsvLine, meter, OCID_HEADER, ocidLines } from "../../scripts/ocid-india-stream";

it("detects a rate-limit JSON body inside HTTP 200 and makes exactly one direct GET", async () => {
  const folder = await mkdtemp(join(tmpdir(), "signal-ocid-test-"));
  const testToken = "fixture-token";
  const fetcher = vi.fn((_url: URL | RequestInfo, _init?: RequestInit) => {
    void _init;
    return Promise.resolve(new Response('{"status":"error","message":"RATE_LIMITED","detail":"fixture-token"}'));
  });
  try {
    await expect(downloadOcid(fetcher, testToken, join(folder, "limited.gz"), 10_000, "test"))
      .rejects.toThrow(/^Provider rate limit$/);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.any(URL), expect.objectContaining({ method: "GET", redirect: "error" }));
  } finally { await rm(folder, { recursive: true, force: true }); }
});

it("streams valid gzip, enforces actual streamed bytes and rejects malformed schema", async () => {
  const folder = await mkdtemp(join(tmpdir(), "signal-ocid-test-"));
  const valid = Buffer.from(OCID_HEADER + "\nLTE,404,40,20,321,1,80.000123,12.01,20,1,1,1000000,1000010,0\n");
  const gzip = gzipSync(valid);
  const fetcher = vi.fn(async () => new Response(new Uint8Array(gzip)));
  try {
    const dest = join(folder, "valid.gz");
    expect(await downloadOcid(fetcher, "fixture-token", dest, gzip.length, "test")).toMatchObject({ bytes: gzip.length, httpStatus: 200 });
    expect(gunzipSync(await readFile(dest))).toEqual(valid);
    expect(() => gunzipSync(gzip.subarray(0, -1))).toThrow();
    await expect(downloadOcid(fetcher, "fixture-token", join(folder, "budget.gz"), gzip.length - 1, "test")).rejects.toThrow(/budget/);
    const lines = await Array.fromAsync(ocidLines(Readable.from([valid.subarray(0, 15), valid.subarray(15)])));
    expect(coordinateDecimals("8.004423e1")).toBe(5);
    expect(coordinateDecimals("8000e-2")).toBe(0);
    expect(coordinateDecimals("12.1200")).toBe(2);
    expect(inspectCsvLine(lines[0], true)).toEqual({ header: true });
    expect(inspectCsvLine(lines[1], true)).toMatchObject({ header: false, fields: expect.arrayContaining(["80.000123"]) });
    expect(() => inspectCsvLine(lines[0].replace("mcc,net", "net,mcc"), true)).toThrow(/schema/);
    const bounded = meter(10);
    bounded.stream.end(Buffer.alloc(11));
    await expect(Array.fromAsync(bounded.stream)).rejects.toThrow(/budget/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

it("requires the prior attempt's cooldown to elapse", () => {
  const prior = "2026-12-01T09:00:00Z";
  expect(() => checkQuota(Date.parse("2026-12-02T08:59:59Z"), prior)).toThrow(/cooldown/);
  expect(() => checkQuota(Date.parse("2026-12-02T09:00:00Z"), prior)).not.toThrow();
});
