/**
 * The device position (Phase 08.4.1). Held in memory only: never written to URLs, storage, snapshots,
 * exports or logs. Every field comes from the browser; nothing is estimated or invented.
 */
export interface DevicePosition {
  lat: number;
  lon: number;
  /** Browser-reported 95%-ish horizontal accuracy radius in metres; null when not reported. */
  accuracyM: number | null;
  /** Degrees clockwise from north; only kept when the browser reports it while moving (speed ≥ 1 m/s). */
  headingDeg: number | null;
  /** Fix time (ms since epoch) as reported by the browser. */
  at: number;
}
/** A fix older than this is labelled as possibly out of date (no automatic re-request). */
export const STALE_AFTER_MS = 2 * 60_000;

export function fromGeolocation(pos: { coords: { latitude: number; longitude: number; accuracy?: number | null; heading?: number | null; speed?: number | null }; timestamp: number }): DevicePosition {
  const { latitude, longitude, accuracy, heading, speed } = pos.coords;
  const acc = typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy > 0 ? accuracy : null;
  const moving = typeof speed === "number" && Number.isFinite(speed) && speed >= 1;
  const hd = moving && typeof heading === "number" && Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : null;
  return { lat: latitude, lon: longitude, accuracyM: acc, headingDeg: hd, at: pos.timestamp };
}
export const isStale = (p: DevicePosition, now: number) => now - p.at > STALE_AFTER_MS;
export const fmtAccuracy = (m: number | null) => (m === null ? "not reported" : m >= 1000 ? `±${(m / 1000).toFixed(1)} km` : `±${Math.round(m)} m`);

/**
 * Classifies a GeolocationPositionError without falsely reporting timeout while a browser permission prompt is still open.
 */
export function classifyGeolocationError(
  code: number,
  permState: PermissionState | null,
  elapsedMs: number,
  promptGraceMs = 1500,
): "pending" | "denied" | "timeout" | "unavailable" {
  if (code === 1) return "denied";
  if (code === 3) {
    if (permState === "prompt" && elapsedMs >= promptGraceMs) return "pending";
    return "timeout";
  }
  return "unavailable";
}
