/**
 * Phase 09.2: Acquire OpenCelliD worldwide export (`cell_towers.csv.gz`, CC BY-SA 4.0) once,
 * stream-filter MCC 404/405/406 in memory without decompressing the global file to disk,
 * write `data/raw/opencellid/india-404-405-406.csv.gz`, and emit exact verification metrics.
 * Note: Do NOT issue preflight HEAD requests against `download.unwiredlabs.com`; the host counts
 * HEAD requests against the 2-downloads-per-file-per-day rate limit.
 */
import { closeSync, createReadStream, createWriteStream, existsSync, openSync, mkdtempSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { distanceMeters, inBBox } from "../src/lib/geo";
import { normaliseOcidRow } from "../src/lib/normalize-ocid";
import type { BBox } from "../src/lib/types";
import { PROCESSED, RAW, USER_AGENT, ensureDir, loadEnv } from "./common";

import { checkQuota, coordinateDecimals, downloadOcid, inspectCsvLine, meter, ocidLines, OCID_EXPORT, OCID_HEADER, OcidAcquisitionError } from "./ocid-india-stream";

const INDIA_BBOX: BBox = [68.0, 6.5, 97.5, 37.5];
const INDIA_MCCS = new Set([404, 405, 406]);
const CITIES: readonly { name: string; lat: number; lon: number; radiusM: number }[] = [
  { name: "Mumbai", lat: 19.076, lon: 72.8777, radiusM: 15_000 },
  { name: "Delhi", lat: 28.6139, lon: 77.209, radiusM: 15_000 },
  { name: "Bengaluru", lat: 12.9716, lon: 77.5946, radiusM: 15_000 },
  { name: "Hyderabad", lat: 17.385, lon: 78.4867, radiusM: 15_000 },
  { name: "Chennai", lat: 13.0827, lon: 80.2707, radiusM: 15_000 },
  { name: "Kolkata", lat: 22.5726, lon: 88.3639, radiusM: 15_000 },
  { name: "Pune", lat: 18.5204, lon: 73.8567, radiusM: 15_000 },
  { name: "Ahmedabad", lat: 23.0225, lon: 72.5714, radiusM: 15_000 },
  { name: "Kattankulathur", lat: 12.823, lon: 80.044, radiusM: 5_000 },
];

const MAX_DOWNLOAD = 5_000_000_000;
const MAX_TEMP_DISK = 15_000_000_000;
const MAX_DECODED = 15_000_000_000;
// Phase 09.2 evidence, kept here so a clean checkout still observes the known cooldown.
const PHASE_092_ATTEMPT = "2026-12-01T15:43:35+05:30";
const STORAGE_RESERVE = 256 * 1024 * 1024;
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

async function run() {
  loadEnv();
  const ocidDir = ensureDir(join(RAW, "opencellid"));
  ensureDir(PROCESSED);
  const globalPath = join(ocidDir, "cell_towers.csv.gz");
  const metaPath = globalPath + ".meta.json";
  const filteredPath = join(ocidDir, "india-404-405-406.csv.gz");
  const quotaPath = join(PROCESSED, "india-ocid-blocked.json");
  const attemptPath = join(ocidDir, "world-export-attempt.json");
  const lock = join(ocidDir, ".india-export.lock");
  closeSync(openSync(lock, "wx", 0o600));
  let runDir: string | undefined;
  try {
    runDir = mkdtempSync(join(ocidDir, ".india-run-"));
    const downloaded = join(runDir, "world.csv.gz");
    const filtered = join(runDir, "india.csv.gz");
    const reuse = existsSync(globalPath) && existsSync(metaPath) && !process.argv.includes("--redownload");
    const disk = statfsSync(ocidDir);
    const free = Number(disk.bavail) * Number(disk.bsize) - STORAGE_RESERVE;
    if (free <= 0) throw new OcidAcquisitionError("Insufficient temporary disk space");
    const budget = Math.min(free, MAX_TEMP_DISK);
    let downloadMeta: { acquiredAt: string; bytes: number; sha256: string; httpStatus?: number };
    if (reuse) {
      downloadMeta = readJson(metaPath);
    } else {
      if (!process.argv.includes("--download-after-reset")) throw new OcidAcquisitionError("An authorised retry requires --download-after-reset");
      const key = process.env.OPENCELLID_API_KEY?.trim();
      if (!key) throw new OcidAcquisitionError("OPENCELLID_API_KEY is unavailable");
      const now = new Date();
      checkQuota(now.getTime(), PHASE_092_ATTEMPT);
      checkQuota(now.getTime(), existsSync(quotaPath) ? readJson(quotaPath).attemptedAt : undefined);
      checkQuota(now.getTime(), existsSync(attemptPath) ? readJson(attemptPath).attemptedAt : undefined);
      writeFileSync(attemptPath, JSON.stringify({ attemptedAt: now.toISOString() }), { mode: 0o600 });
      try {
        downloadMeta = { acquiredAt: now.toISOString(), ...await downloadOcid(fetch, key, downloaded, Math.min(MAX_DOWNLOAD, budget), USER_AGENT) };
      } catch (error) {
        if (error instanceof OcidAcquisitionError && error.message === "Provider rate limit") {
          writeFileSync(join(PROCESSED, "india-ocid-retry-blocked.json"), JSON.stringify({ attemptedAt: now.toISOString(), endpoint: OCID_EXPORT, reason: error.message }, null, 2));
        }
        throw error;
      }
    }
    if (!Number.isFinite(Date.parse(downloadMeta.acquiredAt)) || !/^[a-f0-9]{64}$/.test(downloadMeta.sha256) ||
        !Number.isSafeInteger(downloadMeta.bytes) || downloadMeta.bytes <= 0 || downloadMeta.bytes > MAX_DOWNLOAD) {
      throw new OcidAcquisitionError("Invalid cached export metadata");
    }
    const outputLimit = budget - (reuse ? 0 : downloadMeta.bytes);
    if (outputLimit <= 0) throw new OcidAcquisitionError("Insufficient space for filtered output");
    const acquiredAt = downloadMeta.acquiredAt;
    const input = meter(downloadMeta.bytes);
    const decoded = meter(MAX_DECODED);
    const output = meter(outputLimit);
    let headerLine: string | null = null;
    let globalRows = 0;
    let indiaRawRows = 0;
    let outsideBboxCount = 0;
    const rejectedReasons: Record<string, number> = {};
    const byMcc: Record<string, number> = {};
    const byRadio: Record<string, number> = {};
    const byMccMnc: Record<string, number> = {};
    const decimalsHist: Record<string, number> = {};
    const updatedByQuarter: Record<string, number> = {};
    const createdByYear: Record<string, number> = {};
    const cityCounts: Record<string, number> = Object.fromEntries(CITIES.map((c) => [c.name, 0]));
    const grid1deg = new Map<string, number>();
    const uniqueCoords = new Set<string>();
    const seenCells = new Map<string, number>(); // cell tuple -> latest updated unix
    let exactDuplicates = 0;
    let conflictingDuplicates = 0;
    let minCreated = Infinity, maxCreated = -Infinity;
    let minUpdated = Infinity, maxUpdated = -Infinity;
    const updatedSamples: number[] = [];
    const outsideSamples: Array<{ mcc: number; mnc: number; lat: number; lon: number; radio: string }> = [];

    async function* filterIndia(source: AsyncIterable<Buffer>) {
      let first = true;
      yield OCID_HEADER + String.fromCharCode(10);
      for await (const line of ocidLines(source)) {
        const row = inspectCsvLine(line, first);
        first = false;
        if (row.header) { headerLine = OCID_HEADER; continue; }
        globalRows++;
        const mccVal = Number(row.fields[1]);
        if (!INDIA_MCCS.has(mccVal)) continue;

        indiaRawRows++;
        byMcc[String(mccVal)] = (byMcc[String(mccVal)] ?? 0) + 1;
        yield row.fields.join(",") + String.fromCharCode(10);

        const res = normaliseOcidRow(line, { acquiredAt, coordinatePrecisionDecimals: null });
        if (!res.ok) {
          rejectedReasons[res.reason] = (rejectedReasons[res.reason] ?? 0) + 1;
          continue;
        }
        const r = res.record;
        const parts = row.fields;
        const updatedUnix = parts[12] ? Number(parts[12]) : NaN;
        const createdUnix = parts[11] ? Number(parts[11]) : NaN;

        const idKey = `${r.radio}:${r.mcc}-${r.mnc}-${r.areaCode}-${r.cellId}`;
        const prevUpdated = seenCells.get(idKey);
        if (prevUpdated !== undefined) {
          if (prevUpdated === updatedUnix) exactDuplicates++;
          else conflictingDuplicates++;
        }
        seenCells.set(idKey, Number.isNaN(updatedUnix) ? 0 : updatedUnix);

        const inIndia = inBBox(r.lat, r.lon, INDIA_BBOX);
        if (!inIndia) {
          outsideBboxCount++;
          if (outsideSamples.length < 15) outsideSamples.push({ mcc: r.mcc!, mnc: r.mnc!, lat: r.lat, lon: r.lon, radio: r.radio! });
        }

        byRadio[r.radio!] = (byRadio[r.radio!] ?? 0) + 1;
        const tuple = `${r.mcc}-${r.mnc}`;
        byMccMnc[tuple] = (byMccMnc[tuple] ?? 0) + 1;

        const dec = Math.max(coordinateDecimals(parts[6]), coordinateDecimals(parts[7]));
        const decKey = dec >= 6 ? "6+" : String(dec);
        decimalsHist[decKey] = (decimalsHist[decKey] ?? 0) + 1;
        uniqueCoords.add(`${r.lat},${r.lon}`);

        if (!Number.isNaN(createdUnix) && createdUnix > 0) {
          if (createdUnix < minCreated) minCreated = createdUnix;
          if (createdUnix > maxCreated) maxCreated = createdUnix;
          const yr = new Date(createdUnix * 1000).getUTCFullYear().toString();
          createdByYear[yr] = (createdByYear[yr] ?? 0) + 1;
        }
        if (!Number.isNaN(updatedUnix) && updatedUnix > 0) {
          if (updatedUnix < minUpdated) minUpdated = updatedUnix;
          if (updatedUnix > maxUpdated) maxUpdated = updatedUnix;
          const d = new Date(updatedUnix * 1000);
          const q = `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
          updatedByQuarter[q] = (updatedByQuarter[q] ?? 0) + 1;
          if (indiaRawRows % 10 === 0) updatedSamples.push(updatedUnix);
        }

        if (inIndia) {
          const gKey = `${Math.floor(r.lat)}_${Math.floor(r.lon)}`;
          grid1deg.set(gKey, (grid1deg.get(gKey) ?? 0) + 1);
          for (const c of CITIES) {
            if (Math.abs(r.lat - c.lat) <= 0.2 && Math.abs(r.lon - c.lon) <= 0.2 && distanceMeters({ lat: r.lat, lon: r.lon }, c) <= c.radiusM) {
              cityCounts[c.name]++;
            }
          }
        }
      }
      if (first || globalRows === 0) throw new OcidAcquisitionError("OpenCelliD export has no data rows");
    }
    await pipeline(createReadStream(reuse ? globalPath : downloaded), input.stream, createGunzip(), decoded.stream,
      filterIndia, createGzip({ level: 6 }), output.stream, createWriteStream(filtered, { flags: "wx", mode: 0o600 }));
    const verified = input.result();
    if (verified.sha256 !== downloadMeta.sha256 || verified.bytes !== downloadMeta.bytes) throw new OcidAcquisitionError("Export checksum or size mismatch");
    const { bytes: filteredBytes, sha256: filteredSha } = output.result();
    updatedSamples.sort((a, b) => a - b);
    const qtl = (p: number) => updatedSamples.length ? new Date(updatedSamples[Math.min(updatedSamples.length - 1, Math.floor(updatedSamples.length * p))] * 1000).toISOString() : null;
    const sortedGrid = [...grid1deg.entries()].sort((a, b) => b[1] - a[1]);
    const report = {
      download: { endpoint: OCID_EXPORT, acquiredAt, bytes: verified.bytes, sha256: verified.sha256, httpStatus: downloadMeta.httpStatus },
      schema: { headerLine, headerless: headerLine === null, matchesExpected: true },
      filteredOutput: { file: "data/raw/opencellid/india-404-405-406.csv.gz", bytes: filteredBytes, sha256: filteredSha },
      counts: {
        globalRowsProcessed: globalRows,
        indiaRawRows,
        byMcc,
        validIndiaRecords: indiaRawRows - Object.values(rejectedReasons).reduce((a, b) => a + b, 0),
        rejectedCount: Object.values(rejectedReasons).reduce((a, b) => a + b, 0),
        rejectedReasons,
        uniqueCellIds: seenCells.size,
        exactDuplicates,
        conflictingDuplicates,
        outsideIndiaBBox: outsideBboxCount,
        outsideSamples,
        uniqueReportedPositions: uniqueCoords.size,
      },
      radioBreakdown: byRadio,
      mccMncCount: Object.keys(byMccMnc).length,
      mccMncBreakdown: Object.fromEntries(Object.entries(byMccMnc).sort((a, b) => b[1] - a[1])),
      coordinateDecimalsHistogram: decimalsHist,
      timestamps: {
        createdMin: Number.isFinite(minCreated) ? new Date(minCreated * 1000).toISOString() : null,
        createdMax: Number.isFinite(maxCreated) ? new Date(maxCreated * 1000).toISOString() : null,
        updatedMin: Number.isFinite(minUpdated) ? new Date(minUpdated * 1000).toISOString() : null,
        updatedP50: qtl(0.5),
        updatedP90: qtl(0.9),
        updatedMax: Number.isFinite(maxUpdated) ? new Date(maxUpdated * 1000).toISOString() : null,
        createdByYear,
        updatedByQuarter: Object.fromEntries(Object.entries(updatedByQuarter).sort()),
      },
      cities15kmRadius: cityCounts,
      geographicGrid1Deg: {
        populatedCells: grid1deg.size,
        medianRecordsPer1DegCell: sortedGrid.length ? sortedGrid[Math.floor(sortedGrid.length / 2)][1] : 0,
        top10Cells: sortedGrid.slice(0, 10),
        lowDensityUnder100: sortedGrid.filter(([, n]) => n < 100).length,
      },
    };

    if (!reuse) {
      writeFileSync(join(runDir, "world.meta.json"), JSON.stringify(report.download, null, 2), { mode: 0o600 });
      renameSync(downloaded, globalPath);
      renameSync(join(runDir, "world.meta.json"), metaPath);
    }
    renameSync(filtered, filteredPath);
    writeFileSync(join(PROCESSED, "india-ocid-probe.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      globalRows,
      indiaRawRows,
      uniqueCellIds: seenCells.size,
      uniqueCoords: uniqueCoords.size,
      mccMncCount: Object.keys(byMccMnc).length,
      byRadio,
      cities15kmRadius: cityCounts,
    }, null, 2));

  } finally {
    if (runDir) rmSync(runDir, { recursive: true, force: true });
    rmSync(lock, { force: true });
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof OcidAcquisitionError ? error.message : "OpenCelliD gzip, CSV or filesystem verification failed");
  process.exitCode = 1;
});
