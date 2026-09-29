import "server-only";
import { notFound } from "next/navigation";
import type {
  AgentEvent,
  AgentInfo,
  AgentStats,
  Approval,
  Artifact,
  ArtifactMeta,
  Health,
  Memory,
  MetricsSnapshot,
  ModelsOverview,
  Overview,
  ProductDetail,
  ProductSummary,
  Run,
  RunDetail,
  SpendPoint,
  UsageRow,
} from "./types";

export const ORCHESTRATOR_URL = process.env.ORCHESTRATOR_URL ?? "http://localhost:4100";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Server-side call to the orchestrator. The API key never reaches the browser. */
export async function orchestrator<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (process.env.ORCHESTRATOR_API_KEY) headers.set("x-api-key", process.env.ORCHESTRATOR_API_KEY);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`${ORCHESTRATOR_URL}${path}`, {
      ...init,
      headers,
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(503, "orchestrator_unreachable", `Cannot reach the orchestrator at ${ORCHESTRATOR_URL}`);
  }
  if (!res.ok) {
    // A missing or malformed id in a page URL is a 404 for the reader, not a crash.
    if (!init.method && [400, 404, 414].includes(res.status)) notFound();
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, body.error ?? "error", body.message ?? res.statusText);
  }
  // 204 No Content (e.g. saving credentials, deleting a policy) has no body.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
};

/** /health answers 503 with a body when a dependency is down: surface that as "degraded", not "unreachable". */
async function health(): Promise<Health> {
  const headers: HeadersInit = process.env.ORCHESTRATOR_API_KEY ? { "x-api-key": process.env.ORCHESTRATOR_API_KEY } : {};
  let res: Response;
  try {
    res = await fetch(`${ORCHESTRATOR_URL}/health`, { headers, cache: "no-store" });
  } catch {
    throw new ApiError(503, "orchestrator_unreachable", `Cannot reach the orchestrator at ${ORCHESTRATOR_URL}`);
  }
  if (res.ok || res.status === 503) return (await res.json()) as Health;
  throw new ApiError(res.status, "error", res.statusText);
}

export const api = {
  health,
  overview: () => orchestrator<Overview>("/overview"),
  products: () => orchestrator<ProductSummary[]>("/products"),
  product: (id: string) => orchestrator<ProductDetail>(`/products/${id}`),
  productMetrics: (id: string, limit = 90) => orchestrator<MetricsSnapshot[]>(`/products/${id}/metrics${qs({ limit })}`),
  productSpend: (id: string, days = 30) => orchestrator<SpendPoint[]>(`/products/${id}/spend${qs({ days })}`),
  productUsage: (id: string) => orchestrator<UsageRow[]>(`/products/${id}/usage`),
  runs: (p: { productId?: string; status?: string; limit?: number } = {}) => orchestrator<Run[]>(`/runs${qs(p)}`),
  run: (id: string) => orchestrator<RunDetail>(`/runs/${id}`),
  approvals: (p: { status?: string; productId?: string; limit?: number } = {}) => orchestrator<Approval[]>(`/approvals${qs(p)}`),
  approval: (id: string) => orchestrator<Approval>(`/approvals/${id}`),
  artifacts: (p: { productId: string; type?: string; limit?: number }) => orchestrator<ArtifactMeta[]>(`/artifacts${qs(p)}`),
  artifact: (id: string) => orchestrator<Artifact>(`/artifacts/${id}`),
  agents: () => orchestrator<AgentInfo[]>("/agents"),
  systemModels: () => orchestrator<ModelsOverview>("/system/models"),
  agentStats: () => orchestrator<AgentStats[]>("/agents/stats"),
  memories: (p: { scope?: string; productId?: string; agentRole?: string; q?: string; limit?: number } = {}) => orchestrator<Memory[]>(`/memories${qs(p)}`),
  events: (p: { productId?: string; runId?: string; limit?: number } = {}) => orchestrator<AgentEvent[]>(`/events${qs(p)}`),
};

/** Runs a request and returns null when the orchestrator is down, so pages can render an honest empty state. */
export async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof ApiError && err.status === 503) return null;
    throw err;
  }
}
