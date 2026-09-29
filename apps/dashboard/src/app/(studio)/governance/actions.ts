"use server";

import { revalidatePath } from "next/cache";
import { ApiError, ORCHESTRATOR_URL, orchestrator } from "@/lib/api";
import type { ActionDetail, AutonomyMode, IncidentSeverity, IncidentStatus, KillSwitchState } from "@/components/governance/types";

export type GovResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string; status?: number };

const PATHS = ["/governance", "/integrations", "/trail"];

async function wrap<T>(fn: () => Promise<T>, revalidate = true): Promise<GovResult<T>> {
  try {
    const data = await fn();
    if (revalidate) for (const p of PATHS) revalidatePath(p);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof ApiError) return { ok: false, error: err.message, status: err.status };
    return { ok: false, error: "Unexpected error" };
  }
}

/**
 * `orchestrator()` always parses a JSON body; the connection and policy-delete routes answer 204 No Content.
 * Same headers and error mapping, but tolerant of an empty body.
 */
async function noContent(path: string, init: RequestInit & { json?: unknown }): Promise<void> {
  const headers = new Headers(init.headers);
  if (process.env.ORCHESTRATOR_API_KEY) headers.set("x-api-key", process.env.ORCHESTRATOR_API_KEY);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(`${ORCHESTRATOR_URL}${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body, cache: "no-store" });
  } catch {
    throw new ApiError(503, "orchestrator_unreachable", `Cannot reach the orchestrator at ${ORCHESTRATOR_URL}`);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, body.error ?? "error", body.message ?? res.statusText);
  }
}

const q = (productId: string | null | undefined) => (productId ? `?productId=${encodeURIComponent(productId)}` : "");

// ─── Kill switch ─────────────────────────────────────────────────────────────

export async function setKillSwitch(engaged: boolean, reason: string | null) {
  return wrap(() => orchestrator<KillSwitchState>("/kill-switch", { method: "POST", json: { engaged, reason: reason?.trim() || null } }));
}

// ─── Autonomy policies ───────────────────────────────────────────────────────

export async function savePolicy(input: {
  productId: string | null;
  scope: string;
  mode: AutonomyMode;
  trustThreshold: number;
  maxAutoPerDay: number;
  cooldownHours: number;
  reconfirmEvery: number;
  note: string | null;
}) {
  return wrap(() => orchestrator<{ id: string }>("/autonomy/policies", { method: "PUT", json: { ...input, note: input.note?.trim() || null } }));
}

export async function deletePolicy(id: string) {
  return wrap(() => noContent(`/autonomy/policies/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

// ─── Integrations ────────────────────────────────────────────────────────────

export async function saveConnection(integration: string, input: { productId: string | null; credentials: Record<string, string>; settings?: Record<string, unknown> }) {
  return wrap(() =>
    noContent(`/integrations/${encodeURIComponent(integration)}/connection`, { method: "PUT", json: { productId: input.productId, credentials: input.credentials, settings: input.settings ?? {} } }),
  );
}

export async function disconnectIntegration(integration: string, productId: string | null) {
  return wrap(() => noContent(`/integrations/${encodeURIComponent(integration)}/connection${q(productId)}`, { method: "DELETE" }));
}

export async function testIntegration(integration: string, productId: string | null) {
  return wrap(() => orchestrator<{ ok: boolean; detail: string; source?: string }>(`/integrations/${encodeURIComponent(integration)}/test`, { method: "POST", json: { productId } }));
}

// ─── Action audit log ────────────────────────────────────────────────────────

/** Read (not a mutation): the full audit record for the drawer, fetched on demand. */
export async function loadAction(id: string) {
  return wrap(() => orchestrator<ActionDetail>(`/actions/${encodeURIComponent(id)}`, { method: "GET" }), false);
}

export async function setActionOutcome(id: string, outcome: "good" | "bad" | "unknown", note: string | null) {
  return wrap(() => orchestrator<{ ok: true }>(`/actions/${encodeURIComponent(id)}/outcome`, { method: "POST", json: { outcome, note: note?.trim() || null } }));
}

// ─── Incidents ───────────────────────────────────────────────────────────────

export async function reportIncident(input: { productId: string; title: string; severity: IncidentSeverity; evidence: string | null }) {
  return wrap(() => orchestrator<{ id: string }>("/incidents", { method: "POST", json: { ...input, evidence: input.evidence?.trim() || null } }));
}

/** "Heal now": starts a heal run (the fix is approved by the CEO before anything runs). */
export async function healIncident(id: string) {
  return wrap(() => orchestrator<{ state: string; runId?: string; approvalId?: string; reason?: string }>(`/incidents/${encodeURIComponent(id)}/heal`, { method: "POST", json: {} }));
}

export async function updateIncident(id: string, patch: { status?: IncidentStatus; rootCause?: string; fixSummary?: string }) {
  return wrap(() => orchestrator<{ ok: true }>(`/incidents/${encodeURIComponent(id)}`, { method: "PATCH", json: patch }));
}
