import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
import { OCID_COLUMNS } from "../src/lib/normalize-ocid";

export const OCID_HEADER = OCID_COLUMNS.join(",");
export const OCID_EXPORT = "https://download.unwiredlabs.com/ocid/downloads";
export const RESET_WAIT_MS = 24 * 60 * 60 * 1_000;
export class OcidAcquisitionError extends Error {}

export function checkQuota(now: number, previousAttempt: string | undefined): void {
  if (previousAttempt !== undefined) {
    const last = Date.parse(previousAttempt);
    if (!Number.isFinite(last)) throw new OcidAcquisitionError("Invalid local quota record");
    if (now < last + RESET_WAIT_MS) throw new OcidAcquisitionError("Quota cooldown has not elapsed since the previous attempt");
  }
}

export function meter(limit: number) {
  const hash = createHash("sha256");
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > limit) { callback(new OcidAcquisitionError("Stream byte budget exceeded")); return; }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  return { stream, result: () => ({ bytes, sha256: hash.digest("hex") }) };
}

function rateLimited(prefix: Buffer): boolean {
  return /rate[_ -]?limit|download.{0,80}quota/i.test(prefix.toString("utf8"));
}

export async function downloadOcid(fetcher: typeof fetch, token: string, dest: string, limit: number, userAgent: string) {
  const url = new URL(OCID_EXPORT);
  url.searchParams.set("token", token);
  url.searchParams.set("file", "cell_towers.csv.gz");
  let res: Response;
  try {
    res = await fetcher(url, { method: "GET", redirect: "error", headers: { "User-Agent": userAgent },
      signal: AbortSignal.timeout(900_000) });
  } catch {
    throw new OcidAcquisitionError("Export connection failed");
  }
  if (!res.body) throw new OcidAcquisitionError("Export returned no response body");
  if (Number(res.headers.get("content-length")) > limit) {
    await res.body.cancel();
    throw new OcidAcquisitionError("Export exceeds compressed download budget");
  }
  const size = meter(limit);
  const verifyGzipPrefix = async function* (source: AsyncIterable<Buffer>) {
    let prefix = Buffer.alloc(0);
    let verified = false;
    for await (const chunk of source) {
      if (verified) { yield chunk; continue; }
      const needed = 4_096 - prefix.length;
      prefix = Buffer.concat([prefix, chunk.subarray(0, needed)]);
      if (res.ok && prefix.length >= 2 && prefix[0] === 0x1f && prefix[1] === 0x8b) {
        verified = true;
        yield prefix;
        yield chunk.subarray(needed);
        continue;
      }
      if (prefix.length === 4_096) break;
    }
    if (!verified) throw new OcidAcquisitionError(res.status === 429 || rateLimited(prefix) ?
      "Provider rate limit" : "Export did not return a successful gzip response");
  };
  try {
    await pipeline(Readable.fromWeb(res.body as never), size.stream, verifyGzipPrefix, createWriteStream(dest, { flags: "wx", mode: 0o600 }));
  } catch (error) {
    if (error instanceof OcidAcquisitionError) throw error;
    throw new OcidAcquisitionError("Export stream failed");
  }
  return { ...size.result(), httpStatus: res.status };
}

const CSV_COLUMNS = OCID_COLUMNS.length;
const integer = /^-?\d+$/;
const decimal = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
export function inspectCsvLine(line: string, first: boolean): { header: true } | { header: false; fields: string[] } {
  line = line.trim().replace(/^\uFEFF/, "");
  if (first && line === OCID_HEADER) return { header: true };
  const fields = line.split(",");
  // The provider supports headerless exports. Validate the documented positional schema before using it.
  if (fields.length !== CSV_COLUMNS || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(fields[0]) ||
      ![1, 2, 3, 4].every((i) => integer.test(fields[i])) || ![6, 7].every((i) => decimal.test(fields[i])) ||
      ![5, 8, 9, 10, 11, 12, 13].every((i) => !fields[i] || integer.test(fields[i]))) {
    throw new OcidAcquisitionError("CSV does not match the documented OpenCelliD positional schema");
  }
  return { header: false, fields };
}

/** Count delivered nonzero decimals without confusing exponent text or padding with precision. */
export function coordinateDecimals(field: string): number {
  const [mantissa, exponent = "0"] = field.trim().toLowerCase().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const trailing = (whole + fraction).match(/0+$/)?.[0].length ?? 0;
  return Number(field) === 0 ? 0 : Math.max(0, fraction.length - Number(exponent) - trailing);
}

export async function* ocidLines(source: AsyncIterable<Buffer>) {
  const decoder = new StringDecoder("utf8");
  let carry = "";
  for await (const chunk of source) {
    const parts = (carry + decoder.write(chunk)).split("\n");
    carry = parts.pop()!;
    for (const line of parts) {
      if (line.length > 4_096) throw new OcidAcquisitionError("CSV row exceeds the line budget");
      if (line.trim()) yield line.replace(/\r$/, "");
    }
    if (carry.length > 4_096) throw new OcidAcquisitionError("CSV row exceeds the line budget");
  }
  carry += decoder.end();
  if (carry.trim()) yield carry.replace(/\r$/, "");
}
