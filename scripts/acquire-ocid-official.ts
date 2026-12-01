/**
 * Primary source: OpenCelliD official per-MCC exports (CC BY-SA 4.0).
 * Requires OPENCELLID_API_KEY in .env.local. Each file may be downloaded twice per day.
 * The key is never logged; URLs are printed with the token redacted.
 */
import { createWriteStream, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { RAW, USER_AGENT, ensureDir, loadEnv, stamp } from "./common";

loadEnv();
const key = process.env.OPENCELLID_API_KEY?.trim();
const files = (process.env.OPENCELLID_MCC_FILES ?? "404,405").split(",").map((s) => s.trim()).filter(Boolean);
if (!key) {
  console.error("BLOCKED: OPENCELLID_API_KEY is not set. Copy .env.example to .env.local and add your OpenCelliD token.");
  process.exit(2);
}
const dir = ensureDir(join(RAW, "opencellid"));
const acquiredAt = new Date().toISOString();
let failures = 0;
for (const mcc of files) {
  if (!/^\d{3}$/.test(mcc)) { console.error(`Skipping invalid MCC "${mcc}"`); failures++; continue; }
  const url = `https://opencellid.org/ocid/downloads?token=${encodeURIComponent(key)}&type=mcc&file=${mcc}.csv.gz`;
  const shown = url.replace(encodeURIComponent(key), "<redacted>");
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(600_000) });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !res.body || type.includes("json") || type.includes("html")) {
    const text = (await res.text()).slice(0, 200).replaceAll(key, "<redacted>");
    console.error(`FAILED ${shown}: HTTP ${res.status} ${text}`);
    failures++;
    continue;
  }
  const out = join(dir, `mcc-${mcc}-${stamp(new Date(acquiredAt))}.csv.gz`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(out));
  writeFileSync(`${out}.meta.json`, JSON.stringify({ url: shown, acquiredAt, mcc, licence: "CC-BY-SA-4.0" }, null, 2));
  console.log(`OpenCelliD MCC ${mcc} -> ${out}`);
}
process.exit(failures ? 1 : 0);
