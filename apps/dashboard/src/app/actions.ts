"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ACCENT_COOKIE, DENSITY_COOKIE, LOCALE_COOKIE, isAccent, isDensity, isLocale } from "@/i18n/config";
import { ApiError, orchestrator } from "@/lib/api";
import type { AgentRole, Approval, HealingPolicy, MemoryKind, MemoryScope, ModelsOverview, PreviewCandidate, PreviewProfile, PreviewRow, PreviewSource, PreviewSources, PreviewState, RepoAccessReport, RepoRevision, RepoSetup, RevisionPolicy, Run, WorkflowGraph } from "@/lib/types";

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

export async function setDensity(density: string) {
  if (!isDensity(density)) return;
  (await cookies()).set(DENSITY_COOKIE, density, { path: "/", maxAge: YEAR, sameSite: "lax" });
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

export interface DeliveryItem {
  workItemId: string;
  title: string;
  branch: string;
  state: "opened" | "missing";
  prNumber: number | null;
  prUrl: string | null;
  baseBranch: string | null;
  error?: string;
}

export async function getDelivery(runId: string) {
  return read(() => orchestrator<{ repoUrl: string | null; items: DeliveryItem[] }>(`/runs/${runId}/delivery`));
}

export interface BuildPlan {
  architectureId: string | null;
  planned: Array<{ id: string; title: string }>;
  built: string[];
  remaining: Array<{ id: string; title: string }>;
}

export async function getBuildPlan(productId: string) {
  return read(() => orchestrator<BuildPlan>(`/products/${productId}/build-plan`));
}

/** Opens the mission's missing pull requests (in order, stacked). */
export async function deliverRun(runId: string) {
  return wrap(() => orchestrator<{ items: DeliveryItem[] }>(`/runs/${runId}/deliver`, { method: "POST", json: {} }));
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

// ─── Venture workspace (repository + previews) ─────────────────────────────────
// Reads skip revalidation: they are polled while a preview builds.
async function read<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Unexpected error" };
  }
}

export async function getRepoSetup(productId: string) {
  return read(() => orchestrator<RepoSetup>(`/products/${productId}/repo`));
}
export async function verifyRepo(productId: string, repoUrl: string) {
  return read(() => orchestrator<RepoAccessReport>(`/products/${productId}/repo/verify`, { method: "POST", json: { repoUrl } }));
}
export async function connectRepo(productId: string, repoUrl: string, force = false) {
  return wrap(() => orchestrator<RepoAccessReport>(`/products/${productId}/repo`, { method: "PUT", json: { repoUrl, force } }));
}
export async function disconnectRepo(productId: string) {
  return wrap(() => orchestrator<undefined>(`/products/${productId}/repo`, { method: "DELETE" }));
}
export async function createRepo(productId: string, input: { owner: string | null; name: string; description: string | null; private: boolean }) {
  return wrap(() => orchestrator<RepoAccessReport>(`/products/${productId}/repo/create`, { method: "POST", json: input }));
}
export async function initializeRepo(productId: string) {
  return wrap(() => orchestrator<RepoAccessReport>(`/products/${productId}/repo/initialize`, { method: "POST", json: {} }));
}
export async function getPreviewState(productId: string) {
  return read(() => orchestrator<PreviewState>(`/products/${productId}/preview`));
}
export async function getPreviewSources(productId: string) {
  return read(() => orchestrator<PreviewSources>(`/products/${productId}/preview/sources`));
}
export async function detectPreview(productId: string) {
  return read(() => orchestrator<{ candidates: PreviewCandidate[]; truncated: boolean; defaultBranch: string }>(`/products/${productId}/preview/detect`, { method: "POST", json: {} }));
}
export async function savePreviewProfile(productId: string, profile: PreviewProfile) {
  return read(() => orchestrator<PreviewProfile>(`/products/${productId}/preview/profile`, { method: "PUT", json: profile }));
}
export async function startPreview(productId: string, source: PreviewSource, acknowledgeUnapproved = false) {
  return read(() => orchestrator<PreviewRow>(`/products/${productId}/previews`, { method: "POST", json: { source, acknowledgeUnapproved } }));
}
export async function stopPreview(id: string) {
  return read(() => orchestrator<PreviewRow>(`/previews/${id}/stop`, { method: "POST", json: {} }));
}
export async function extendPreview(id: string, minutes = 60) {
  return read(() => orchestrator<PreviewRow>(`/previews/${id}/extend`, { method: "POST", json: { minutes } }));
}
export async function getPreviewLogs(id: string) {
  return read(() => orchestrator<{ build: string; app: string }>(`/previews/${id}/logs?tail=400`));
}
export async function sendPreviewFeedback(id: string, input: { kind: "bug" | "idea" | "design"; text: string; severity?: "low" | "medium" | "high" | "critical" }) {
  return wrap(() => orchestrator<{ kind: string; incidentId?: string; memoryId?: string; role?: string; heal?: { state: string } | null }>(`/previews/${id}/feedback`, { method: "POST", json: input }));
}

// ─── Figma design source and Vercel readiness ──────────────────────────────────
export interface FigmaSettings {
  fileKey: string;
  fileName: string;
  fileUrl: string;
  source: "styles" | "variables";
  pushTokens: boolean;
}
export interface VercelReadiness {
  connected: boolean;
  account: string | null;
  project: { name: string; exists: boolean; linkedRepo: string | null; framework: string | null; productionUrl: string | null } | null;
  repoMatches: boolean | null;
  previewEnv: { present: string[]; missing: string[] } | null;
  database?: { needed: boolean; neonConnected: boolean };
  notes: string[];
}
export async function getFigma(productId: string) {
  return read(() => orchestrator<{ connected: boolean; settings: FigmaSettings | null }>(`/products/${productId}/figma`));
}
export async function setFigma(productId: string, input: { fileUrl: string | null; source: "styles" | "variables"; pushTokens: boolean }) {
  return wrap(() => orchestrator<{ settings: FigmaSettings | null }>(`/products/${productId}/figma`, { method: "PUT", json: input }));
}
export async function getVercelReadiness(productId: string) {
  return read(() => orchestrator<VercelReadiness>(`/products/${productId}/vercel`));
}
