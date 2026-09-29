import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { IncidentSeverity } from "@vsos/shared";
import { approvals, incidents, products, workflowRuns, type Database } from "@vsos/db";
import type { EventBus } from "../services/events.js";
import { freshDedupeKey } from "../repo/dispatch.js";

/**
 * What a venture does when a production incident opens (or a fixed one comes back).
 * off  — record only.
 * ask  — one "Heal this incident?" decision in the CEO inbox (default).
 * auto — start a heal run for incidents at or above minSeverity, up to dailyCap per 24h; below the threshold or past
 *        the cap it asks. Either way the fix itself is approved by the CEO before any sandbox run or pull request,
 *        and no agent ever merges.
 */
export const HEAL_MODES = ["off", "ask", "auto"] as const;
export const HealPolicySchema = z.object({
  mode: z.enum(HEAL_MODES).default("ask"),
  minSeverity: z.enum(["low", "medium", "high", "critical"]).default("high"),
  dailyCap: z.number().int().min(0).max(10).default(2),
  costLimitUsd: z.number().positive().max(100).default(5),
  /** Circuit breaker: after this many heal attempts on one incident (e.g. fixes that regressed), stop and escalate. */
  maxAttempts: z.number().int().min(1).max(5).default(2),
});
export type HealPolicy = z.infer<typeof HealPolicySchema>;

export function healPolicy(settings: unknown): HealPolicy {
  const raw = (settings as { healing?: unknown } | null | undefined)?.healing;
  const parsed = HealPolicySchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : HealPolicySchema.parse({});
}

const RANK: Record<IncidentSeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const ACTIVE = ["queued", "running", "paused"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface HealRunCreator {
  create(productId: string, input: { graph: "build"; goal: string; stages: ["sre"]; instructions: string; maxDevWorkItems: number; costLimitUsd: number; incident: { id: string } }): Promise<{ id: string }>;
}

type Deps = { db: Database; runs: HealRunCreator; events: EventBus };
export type HealAttempt = { runId: string; at: string; outcome: string; fixSummary: string | null };
export type HealDispatch =
  | { state: "started"; runId: string }
  | { state: "asked"; approvalId: string }
  | { state: "skipped"; reason: string }
  | { state: "circuit_open"; approvalId: string };

const attemptsOf = (metadata: unknown): HealAttempt[] => ((metadata as { healAttempts?: HealAttempt[] } | null)?.healAttempts ?? []).slice();

async function launch(deps: Deps, incident: typeof incidents.$inferSelect, policy: HealPolicy): Promise<string> {
  const attempts = attemptsOf(incident.metadata);
  const run = await deps.runs.create(incident.productId, {
    graph: "build",
    goal: `Heal incident: ${incident.title}`.slice(0, 1_900),
    stages: ["sre"],
    instructions: [
      `Heal production incident ${incident.id} (${incident.severity}, ${incident.occurrences} occurrence(s)).`,
      attempts.length ? `Attempt ${attempts.length + 1}: ${attempts.length} earlier fix(es) did not hold.` : "",
      "Reproduce it with a failing test first, then propose the minimal fix. Do not change scope.",
    ]
      .filter(Boolean)
      .join(" "),
    maxDevWorkItems: 0,
    costLimitUsd: policy.costLimitUsd,
    incident: { id: incident.id },
  });
  attempts.push({ runId: run.id, at: new Date().toISOString(), outcome: "in_progress", fixSummary: null });
  await deps.db
    .update(incidents)
    .set({ status: "triaging", runId: run.id, metadata: { ...incident.metadata, healAttempts: attempts } })
    .where(eq(incidents.id, incident.id));
  await deps.events.emit({ productId: incident.productId, runId: run.id, agentRole: "sre", type: "heal.started", message: `Healing started: ${incident.title}`, data: { incidentId: incident.id, attempt: attempts.length } });
  return run.id;
}

/**
 * Decides what happens to an incident: start a heal run, ask the CEO, or stop (circuit breaker, no repository,
 * a fix already waiting for merge, a heal already running). `force` is an explicit CEO request ("Heal now").
 */
export async function dispatchIncident(deps: Deps, incidentId: string, opts: { force?: boolean } = {}): Promise<HealDispatch> {
  const [incident] = await deps.db.select().from(incidents).where(eq(incidents.id, incidentId));
  if (!incident) return { state: "skipped", reason: "unknown incident" };
  const [product] = await deps.db.select({ repoUrl: products.repoUrl, settings: products.settings }).from(products).where(eq(products.id, incident.productId));
  if (!product?.repoUrl) return { state: "skipped", reason: "the venture has no repository to fix" };
  const policy = healPolicy(product.settings);

  if (["resolved", "ignored"].includes(incident.status) && !opts.force) return { state: "skipped", reason: `incident is ${incident.status}` };
  if (incident.status === "fix_proposed" && !opts.force) return { state: "skipped", reason: "a fix is already waiting for review / merge" };
  const [active] = await deps.db
    .select({ id: workflowRuns.id })
    .from(workflowRuns)
    .where(and(eq(workflowRuns.productId, incident.productId), inArray(workflowRuns.status, [...ACTIVE]), sql`${workflowRuns.input}->'incident'->>'id' = ${incident.id}`))
    .limit(1);
  if (active) return { state: "skipped", reason: "a heal run for this incident is already in progress" };

  const attempts = attemptsOf(incident.metadata);
  if (attempts.length >= policy.maxAttempts && !opts.force) {
    // Circuit breaker: repeated fixes did not hold. Stop healing automatically and put it in front of the CEO.
    const dedupeKey = await freshDedupeKey(deps.db, `heal-circuit:${incident.id}:${attempts.length}`);
    await deps.db
      .insert(approvals)
      .values({
        dedupeKey,
        productId: incident.productId,
        runId: null,
        taskId: null,
        type: "escalation",
        requestedBy: "sre",
        title: `Auto-healing stopped: ${incident.title}`.slice(0, 300),
        summary: `${attempts.length} heal attempt(s) did not hold (${attempts.map((a) => a.outcome).join(", ")}). The studio stopped healing this incident on its own. Approve to try once more with your guidance in the note, or reject to leave it for a human.`,
        payload: { kind: "heal_request", incidentId: incident.id, circuitBreaker: true, attempts },
      })
      .onConflictDoNothing({ target: approvals.dedupeKey });
    const [a] = await deps.db.select({ id: approvals.id }).from(approvals).where(eq(approvals.dedupeKey, dedupeKey));
    await deps.events.emit({ productId: incident.productId, agentRole: "sre", type: "heal.circuit_open", message: `Auto-healing stopped after ${attempts.length} attempts: ${incident.title}`, data: { incidentId: incident.id, approvalId: a!.id } });
    return { state: "circuit_open", approvalId: a!.id };
  }

  if (opts.force) return { state: "started", runId: await launch(deps, incident, policy) };
  if (policy.mode === "off") return { state: "skipped", reason: "auto-healing is off for this venture" };

  const [{ n } = { n: 0 }] = await deps.db
    .select({ n: sql<number>`count(*)::int` })
    .from(workflowRuns)
    .where(and(eq(workflowRuns.productId, incident.productId), gte(workflowRuns.createdAt, new Date(Date.now() - DAY_MS)), sql`${workflowRuns.input}->'incident' is not null and ${workflowRuns.input}->'incident' <> 'null'::jsonb`));
  const severe = RANK[incident.severity] >= RANK[policy.minSeverity];
  if (policy.mode === "auto" && severe && n < policy.dailyCap) return { state: "started", runId: await launch(deps, incident, policy) };

  const reason = policy.mode === "auto" ? (severe ? "daily_cap" : "below_threshold") : "ask";
  const dedupeKey = await freshDedupeKey(deps.db, `heal:${incident.id}:${attempts.length}`);
  await deps.db
    .insert(approvals)
    .values({
      dedupeKey,
      productId: incident.productId,
      runId: null,
      taskId: null,
      type: "other",
      requestedBy: "sre",
      title: `Heal incident: ${incident.title}?`.slice(0, 300),
      summary: [
        `${incident.severity} · ${incident.occurrences} occurrence(s) · ${incident.source}${incident.culprit ? ` · ${incident.culprit}` : ""}.`,
        `Approve to let the Incident Responder find the root cause, reproduce it with a failing test and propose a fix (capped at $${policy.costLimitUsd}). You approve the fix before anything runs in the sandbox or reaches GitHub; nothing is merged automatically.`,
        reason === "daily_cap" ? `Automatic healing reached its daily cap of ${policy.dailyCap}.` : reason === "below_threshold" ? `Below the automatic threshold (${policy.minSeverity}).` : "",
        attempts.length ? `This incident regressed after ${attempts.length} earlier fix(es).` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      payload: { kind: "heal_request", incidentId: incident.id, reason, attempts },
    })
    .onConflictDoNothing({ target: approvals.dedupeKey });
  const [a] = await deps.db.select({ id: approvals.id, status: approvals.status }).from(approvals).where(eq(approvals.dedupeKey, dedupeKey));
  if (a!.status === "pending") await deps.events.emit({ productId: incident.productId, agentRole: "sre", type: "heal.requested", message: `Asked the CEO whether to heal: ${incident.title}`, data: { incidentId: incident.id, approvalId: a!.id, reason } });
  return { state: "asked", approvalId: a!.id };
}

/** The CEO answered "Heal this incident?" (or the circuit-breaker escalation). */
export async function settleHealDecision(deps: Deps, approval: { id: string; productId: string; payload: unknown; decisionNote?: string | null }, decision: "approved" | "rejected"): Promise<void> {
  const payload = (approval.payload ?? {}) as { kind?: string; incidentId?: string };
  if (payload.kind !== "heal_request" || !payload.incidentId) return;
  if (decision === "rejected") {
    await deps.events.emit({ productId: approval.productId, agentRole: "sre", type: "heal.declined", message: "The CEO declined to heal this incident", data: { incidentId: payload.incidentId } });
    return;
  }
  await dispatchIncident(deps, payload.incidentId, { force: true });
}

/** A heal PR was merged: the incident is resolved, and it will be flagged as regressed if the error comes back. */
export async function resolveIncidentByChange(db: Database, events: EventBus, changeId: string, mergeSha: string | null): Promise<void> {
  const [incident] = await db.select().from(incidents).where(eq(incidents.fixChangeId, changeId));
  if (!incident) return;
  const attempts = attemptsOf(incident.metadata).map((a) => (a.runId === incident.runId ? { ...a, outcome: "merged", fixSummary: incident.fixSummary } : a));
  await db
    .update(incidents)
    .set({ status: "resolved", resolvedAt: new Date(), metadata: { ...incident.metadata, healAttempts: attempts, mergedAt: new Date().toISOString(), mergeSha } })
    .where(eq(incidents.id, incident.id));
  await events.emit({ productId: incident.productId, agentRole: "sre", type: "heal.resolved", message: `Fix merged: ${incident.title} is resolved (it reopens as regressed if the error returns)`, data: { incidentId: incident.id, changeId } });
}

/** A heal run ended without a fix (cancelled or failed for good): the incident is open again. */
export async function releaseIncident(db: Database, runInput: unknown, outcome: string): Promise<void> {
  const ref = (runInput as { incident?: { id: string } | null } | null)?.incident;
  if (!ref) return;
  const [incident] = await db.select().from(incidents).where(eq(incidents.id, ref.id));
  if (!incident || !["triaging", "fixing"].includes(incident.status)) return;
  const attempts = attemptsOf(incident.metadata).map((a) => (a.runId === incident.runId ? { ...a, outcome } : a));
  await db.update(incidents).set({ status: "open", metadata: { ...incident.metadata, healAttempts: attempts } }).where(eq(incidents.id, incident.id));
}
