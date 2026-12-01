import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..");
export const RAW = join(ROOT, "data", "raw");
export const PROCESSED = join(ROOT, "data", "processed");
export const PUBLIC_DATA = join(ROOT, "public", "data");
export const USER_AGENT = "Signal-PoC/0.1 (JioCoder Hackathon 2026; data feasibility study)";

export function ensureDir(p: string): string {
  mkdirSync(p, { recursive: true });
  return p;
}

/** Load .env.local / .env if present without printing values. */
export function loadEnv(): void {
  for (const f of [".env.local", ".env"]) {
    const p = join(ROOT, f);
    if (existsSync(p)) process.loadEnvFile(p);
  }
}

/** Newest file in dir whose name starts with prefix (names embed sortable timestamps). */
export function latestFile(dir: string, prefix: string, suffix: string): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith(suffix)).sort();
  return files.length ? join(dir, files[files.length - 1]) : null;
}

export const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, "-");
