import type { NextRequest } from "next/server";
import { ORCHESTRATOR_URL } from "@/lib/api";
import { SESSION_COOKIE, authConfigured, verifySession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PASS_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges", "cache-control", "x-content-sha256"] as const;


/**
 * Streams a stored asset (QA recording, screenshot, report) from the orchestrator, so the browser never
 * needs the API key. Byte ranges are forwarded for video seeking. `src/proxy.ts` already gates every
 * route on the session; this handler checks it again so the file can never leak if the matcher changes.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (authConfigured()) {
    const ok = await verifySession(process.env.DASHBOARD_SESSION_SECRET ?? "", req.cookies.get(SESSION_COOKIE)?.value);
    if (!ok) return new Response("unauthorized", { status: 401 });
  }

  const { id } = await params;
  if (!UUID.test(id)) return new Response("not found", { status: 404 });

  const headers = new Headers();
  if (process.env.ORCHESTRATOR_API_KEY) headers.set("x-api-key", process.env.ORCHESTRATOR_API_KEY);
  const range = req.headers.get("range");
  if (range) headers.set("range", range);

  let upstream: Response;
  try {
    upstream = await fetch(`${ORCHESTRATOR_URL}/assets/${id}/content`, { headers, signal: req.signal, cache: "no-store" });
  } catch {
    return new Response("orchestrator unreachable", { status: 503 });
  }

  if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
    await upstream.body?.cancel().catch(() => {});
    return new Response(upstream.status === 404 ? "not found" : "upstream unavailable", { status: upstream.status === 404 ? 404 : 502 });
  }

  const out = new Headers({ "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" });
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(upstream.status === 416 ? null : upstream.body, { status: upstream.status, headers: out });
}
