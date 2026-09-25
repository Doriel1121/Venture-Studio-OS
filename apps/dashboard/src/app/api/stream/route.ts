import { ORCHESTRATOR_URL } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Proxies the orchestrator's SSE stream so the browser never needs the API key or CORS. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const upstreamUrl = new URL(`${ORCHESTRATOR_URL}/events/stream`);
  for (const k of ["productId", "runId"]) {
    const v = url.searchParams.get(k);
    if (v) upstreamUrl.searchParams.set(k, v);
  }
  const headers: HeadersInit = process.env.ORCHESTRATOR_API_KEY ? { "x-api-key": process.env.ORCHESTRATOR_API_KEY } : {};
  try {
    const upstream = await fetch(upstreamUrl, { headers, signal: req.signal, cache: "no-store" });
    if (!upstream.ok || !upstream.body) return new Response("upstream unavailable", { status: 502 });
    return new Response(upstream.body, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
    });
  } catch {
    return new Response("orchestrator unreachable", { status: 503 });
  }
}
