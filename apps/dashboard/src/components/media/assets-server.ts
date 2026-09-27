import "server-only";
import { ORCHESTRATOR_URL } from "@/lib/api";
import type { Asset } from "./types";

/**
 * Lists stored assets. Returns null when the orchestrator is unreachable (render the "orchestrator down"
 * state) and [] when the endpoint answers with an error (e.g. an orchestrator without the assets API yet),
 * so a page never 404s just because recordings are unavailable.
 */
export async function listAssets(q: { productId?: string; runId?: string; kind?: Asset["kind"]; limit?: number }): Promise<Asset[] | null> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") params.set(k, String(v));
  const headers: HeadersInit = process.env.ORCHESTRATOR_API_KEY ? { "x-api-key": process.env.ORCHESTRATOR_API_KEY } : {};
  let res: Response;
  try {
    res = await fetch(`${ORCHESTRATOR_URL}/assets?${params}`, { headers, cache: "no-store" });
  } catch {
    return null;
  }
  if (!res.ok) return [];
  const rows = (await res.json().catch(() => [])) as unknown;
  return Array.isArray(rows) ? (rows as Asset[]) : [];
}
