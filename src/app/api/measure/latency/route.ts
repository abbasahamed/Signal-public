/**
 * Same-origin latency probe for the Stability Monitor (Phase 04.1). Operator-owned: it runs wherever Signal
 * is deployed, so no third-party endpoint permission is involved. Returns an empty, uncacheable body.
 * Only bytes=0 is accepted; this is not a bandwidth endpoint. Nothing is logged or stored.
 */
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store, max-age=0", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" };

function probe(req: Request) {
  const search = new URL(req.url).search;
  const query = new URLSearchParams(search);
  const valid = search === "" || search === "?bytes=0" || (
    search.length <= 72 && query.size === 3 && query.get("bytes") === "0"
    && query.get("during") === "stability" && /^(-1|\d{1,2})-\d{1,10}$/.test(query.get("r") ?? "")
  );
  return new Response(null, { status: valid ? 200 : 400, headers: HEADERS });
}

export { probe as GET, probe as HEAD };
