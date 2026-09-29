"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ACCENT_COOKIE, LOCALE_COOKIE, isAccent, isLocale } from "@/i18n/config";
import { ApiError, orchestrator } from "@/lib/api";
import type { AgentRole, Approval, HealingPolicy, MemoryKind, MemoryScope, ModelsOverview, RepoRevision, RevisionPolicy, Run, WorkflowGraph } from "@/lib/types";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

async function wrap<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Unexpected error" };
  }
}

const YEAR = 60 * 60 * 24 * 365;

export async function setLocale(locale: string) {
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: YEAR, sameSite: "lax" });
  revalidatePath("/", "layout");
}

export async function setAccent(accent: string) {
  if (!isAccent(accent)) return;
  (await cookies()).set(ACCENT_COOKIE, accent, { path: "/", maxAge: YEAR, sameSite: "lax" });
  revalidatePath("/", "layout");
}

export async function launchRun(
  productId: string,
  input: {
    graph: WorkflowGraph;
    goal: string;
    stages?: AgentRole[];
    instructions?: string | null;
    requireApprovals?: boolean;
    maxAttemptsPerStage?: number;
    maxDevWorkItems?: number;
    costLimitUsd?: number;
  },
) {
  return wrap(() => orchestrator<Run>(`/products/${productId}/runs`, { method: "POST", json: input }));
}

export async function decideApproval(id: string, input: { decision: "approved" | "rejected"; note?: string | null; amountUsd?: number }) {
  return wrap(() => orchestrator<Approval>(`/approvals/${id}/decision`, { method: "POST", json: { note: null, ...input } }));
}

export async function cancelRun(id: string) {
  return wrap(() => orchestrator<{ ok: true }>(`/runs/${id}/cancel`, { method: "POST", json: {} }));
}

export async function retryRun(id: string) {
  return wrap(() => orchestrator<{ ok: true }>(`/runs/${id}/retry`, { method: "POST", json: {} }));
}

export interface IntakeMessage {
  role: "user" | "assistant";
  content: string;
}

export interface IntakeTurn {
  reply: string;
  blueprint: {
    coreProblem: string | null;
    solution: string | null;
    targetAudience: string | null;
    businessModel: string | null;
    technicalConstraints: string | null;
  };
  missing: Array<keyof IntakeTurn["blueprint"]>;
  complete: boolean;
}

export async function intakeTurn(input: { messages: IntakeMessage[]; blueprint: IntakeTurn["blueprint"] }) {
  return wrap(() => orchestrator<IntakeTurn>("/intake/turn", { method: "POST", json: input }));
}

export async function approveBlueprint(input: {
  name: string;
  monthlyBudgetUsd: number;
  blueprint: IntakeTurn["blueprint"];
  graph?: "build" | "growth";
}) {
  return wrap(() => orchestrator<{ productId: string; runId: string }>("/intake/approve", { method: "POST", json: input }));
}

export async function createVenture(input: { slug: string; name: string; tagline?: string | null; description?: string | null; monthlyBudgetUsd?: number; repoUrl?: string | null }) {
  return wrap(() => orchestrator<{ id: string }>("/products", { method: "POST", json: input }));
}

export async function updateVenture(id: string, input: Record<string, unknown>) {
  return wrap(() => orchestrator<{ id: string }>(`/products/${id}`, { method: "PATCH", json: input }));
}

export async function setRevisionPolicy(id: string, input: Partial<RevisionPolicy>) {
  return wrap(() => orchestrator<RevisionPolicy>(`/products/${id}/revision-policy`, { method: "PUT", json: input }));
}

export async function setHealingPolicy(id: string, input: Partial<HealingPolicy>) {
  return wrap(() => orchestrator<HealingPolicy>(`/products/${id}/healing-policy`, { method: "PUT", json: input }));
}

export async function checkModels() {
  return wrap(() => orchestrator<ModelsOverview["health"]>("/system/models/check", { method: "POST", json: {} }));
}

/** Switch one role to another model (verified by the orchestrator first), or back to .env with null. */
export async function setModelOverride(slot: string, model: string | null) {
  return wrap(() => orchestrator<{ slots: ModelsOverview["slots"] }>(`/system/models/${encodeURIComponent(slot)}`, { method: "PUT", json: { model } }));
}

export async function setModelPolicy(autoSwitch: boolean) {
  return wrap(() => orchestrator<{ autoSwitch: boolean }>("/system/models-policy", { method: "PUT", json: { autoSwitch } }));
}

export async function syncRevisions(id: string) {
  return wrap(() => orchestrator<{ revision: RepoRevision | null }>(`/products/${id}/revisions/sync`, { method: "POST", json: {} }));
}

export async function recordMetrics(id: string, input: { mrrUsd: number; activeUsers?: number; signups?: number; cacUsd?: number | null; ltvUsd?: number | null; churnRate?: number | null }) {
  return wrap(() => orchestrator(`/products/${id}/metrics`, { method: "POST", json: input }));
}

export async function teachMemory(input: { scope: MemoryScope; productId?: string | null; agentRole?: AgentRole | null; kind: MemoryKind; content: string; tags?: string[] }) {
  return wrap(() => orchestrator<{ id: string; merged: boolean }>("/memories", { method: "POST", json: input }));
}
