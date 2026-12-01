/**
 * Measurement provider configuration (Phase 04.1).
 *   NEXT_PUBLIC_MEASUREMENT_PROVIDER = same-origin (default) | self-hosted | cloudflare | disabled
 *   NEXT_PUBLIC_SPEED_TARGET         = origin serving /__down and /__up (required for self-hosted)
 * Safe default: "same-origin" (stability only; throughput OFF) until an authorised endpoint is configured.
 * "cloudflare": recognised for an explanatory disabled state while hosted endpoint permission is unconfirmed.
 * "self-hosted": your own deployment of cloudflare/worker-speedtest-template (throughput + latency).
 * "same-origin": Signal's own /api/measure/latency route — latency sampling only (no throughput).
 * "disabled": no measurement requests at all.
 */
export type ProviderMode = "cloudflare" | "self-hosted" | "same-origin" | "disabled";

export interface ProviderConfig {
  mode: ProviderMode;
  /** Host shown to the user. */
  endpoint: string;
  /** URL for a tiny latency probe (bytes=0), or null when disabled. */
  latencyUrl: string | null;
  throughputAvailable: boolean;
  throughputOrigin?: string;
  authorisation: "unconfirmed" | "operator-owned" | "none";
}

export function resolveProviderConfig(env: { mode?: string; target?: string; origin?: string } = {
  mode: process.env.NEXT_PUBLIC_MEASUREMENT_PROVIDER, target: process.env.NEXT_PUBLIC_SPEED_TARGET,
}): ProviderConfig { // no origin by default: same-origin uses a relative URL (identical on server and client)
  const mode = (["cloudflare", "self-hosted", "same-origin", "disabled"] as const).find((m) => m === env.mode)
    ?? "same-origin";
  if (mode === "disabled") return { mode, endpoint: "none", latencyUrl: null, throughputAvailable: false, authorisation: "none" };
  if (mode === "same-origin") {
    const origin = env.origin ?? "";
    return { mode, endpoint: origin ? new URL(origin).host : "this site", latencyUrl: `${origin}/api/measure/latency?bytes=0`, throughputAvailable: false, authorisation: "operator-owned" };
  }
  if (mode === "self-hosted") {
    let url: URL | null = null;
    try { if (env.target) url = new URL(env.target); } catch { /* malformed configuration stays disabled */ }
    if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))
      || url.hostname.replace(/\.$/, "") === "speed.cloudflare.com" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return { mode: "disabled", endpoint: "none", latencyUrl: null, throughputAvailable: false, authorisation: "none" };
    }
    return { mode, endpoint: url.host, latencyUrl: `${url.origin}/__down?bytes=0`, throughputAvailable: true, throughputOrigin: url.origin, authorisation: "operator-owned" };
  }
  return { mode: "cloudflare", endpoint: "none", latencyUrl: null, throughputAvailable: false, authorisation: "unconfirmed" };
}
