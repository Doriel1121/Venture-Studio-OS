import { and, count, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { AgentRole } from "@vsos/shared";
import { approvals, products, repoRevisions, workflowRuns, type Database } from "@vsos/db";
import { loadUpstream } from "../agents/context.js";
import { AGENTS, resolvePipeline } from "../agents/registry.js";
import type { EventBus } from "../services/events.js";
import { WorkflowStore } from "../services/workflow-store.js";
import type { RevisionRunCreator } from "./revisions.js";

/**
 * What a venture does when its repository moves outside the studio.
 * off  — record and reconcile approvals only; never start agents.
 * ask  — put one "start a review?" decision in the CEO inbox (default: nothing costs money until approved).
 * auto — start the review directly, up to dailyCap runs per 24h; past the cap it falls back to ask.
 */
export const REVISION_MODES = ["off", "ask", "auto"] as const;
export type RevisionMode = (typeof REVISION_MODES)[number];

export const RevisionPolicySchema = z.object({
  mode: z.enum(REVISION_MODES).default("ask"),
  dailyCap: z.number().int().min(0).max(20).default(3),
  costLimitUsd: z.number().positive().max(200).default(10),
});
export type RevisionPolicy = z.infer<typeof RevisionPolicySchema>;

export function revisionPolicy(settings: unknown): RevisionPolicy {
  const raw = (settings as { revisions?: unknown } | null | undefined)?.revisions;
  const parsed = RevisionPolicySchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : RevisionPolicySchema.parse({});
}

type Deps = { db: Database; runs: RevisionRunCreator; events: EventBus };
type RevisionRow = typeof repoRevisions.$inferSelect;

const ACTIVE_RUN = ["queued", "running", "paused"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const short = (sha: string) => sha.slice(0, 7);

/**
 * Every review starts with the Product Analyst (what changed, profile, impact on approvals). Product-scope edits
 * then go to the CPO, code edits to the CTO and Dev; a mix gets all three in pipeline order.
 */
export function reviewStages(rows: Array<Pick<RevisionRow, "classification">>): AgentRole[] {
  const product = rows.some((r) => r.classification === "contract_product");
  const code = rows.some((r) => r.classification === "contract_code");
  return ["analyst", ...(product ? (["cpo"] as const) : []), ...(code || !product ? (["cto", "dev"] as const) : [])];
}

const NO_RUN = "00000000-0000-0000-0000-000000000000";

/**
 * A review can only start where approved upstream work exists (the CTO needs an approved PRD, Dev an approved
 * architecture). Add the missing prerequisite stages instead of letting the run fail on its first step.
 */
export async function withPrerequisites(db: Database, productId: string, stages: AgentRole[]): Promise<AgentRole[]> {
  const store = new WorkflowStore(db);
  const set = new Set(stages);
  for (let changed = true; changed; ) {
    changed = false;
    for (const role of [...set]) {
      const def = AGENTS[role];
      const missing = (def?.requires ?? []).filter((r) => !set.has(r));
      if (!def || missing.length === 0) continue;
      const upstream = await loadUpstream(store, AGENTS, def, productId, NO_RUN);
      for (const r of missing) {
        if (!upstream[r]) {
          set.add(r);
          changed = true;
        }
      }
    }
  }
  return resolvePipeline("build", [...set]);
}

/** Several commits waiting behind a mission become one review of the newest tip. Rows must be oldest first. */
export function coalesce(rows: RevisionRow[]) {
  const latest = rows.at(-1)!;
  const paths = [...new Set(rows.flatMap((r) => r.changedPaths ?? []))].slice(0, 200);
  const messages = rows
    .filter((r) => r.commitMessage)
    .map((r) => `${short(r.commitSha)} ${r.commitMessage}`)
    .join("\n")
    .slice(0, 2_000);
  return { latest, beforeSha: rows[0]!.beforeSha, paths, messages, stages: reviewStages(rows), commits: rows.map((r) => r.commitSha) };
}

function reviewInstructions(c: ReturnType<typeof coalesce>): string {
  const list = c.paths.slice(0, 80).join("\n");
  return [
    `Branch ${c.latest.branch} moved to ${c.latest.commitSha}${c.beforeSha ? ` from ${c.beforeSha}` : ""}${c.commits.length > 1 ? ` across ${c.commits.length} recorded pushes` : ""}.`,
    `Review only this delta. Update what the approved artifacts say about the product where the code now differs, and flag approvals it invalidates.`,
    c.messages ? `Commits:\n${c.messages.slice(0, 1_500)}` : "",
    list ? `Changed paths:\n${list}` : "No file list was available. Read the commit itself.",
    "The approved Product Blueprint is immutable. Do not widen, replace, or contradict it. If this delta conflicts with the blueprint, say so and stop.",
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 4_000);
}

async function launchReview(deps: Deps, productId: string, c: ReturnType<typeof coalesce>, policy: RevisionPolicy) {
  return deps.runs.create(productId, {
    graph: "build",
    goal: `Review revision ${short(c.latest.commitSha)} on ${c.latest.branch} without widening the approved blueprint.`,
    stages: c.stages,
    instructions: reviewInstructions(c),
    maxDevWorkItems: 1,
    costLimitUsd: policy.costLimitUsd,
    revision: { branch: c.latest.branch, sha: c.latest.commitSha, beforeSha: c.beforeSha },
  });
}

/**
 * Turn every revision waiting on this venture into at most one review, respecting the venture's policy.
 * Safe to call from anywhere (webhook, page open, watcher, run end): rows are claimed atomically, so concurrent
 * callers never start two reviews. In auto mode a mission already in flight keeps revisions deferred until it
 * ends; in ask mode the decision is put in the inbox right away (asking costs nothing) and the CEO chooses when.
 */
export async function dispatchPendingRevisions(deps: Deps, productId: string): Promise<{ disposition: string; runId?: string; approvalId?: string } | null> {
  const [product] = await deps.db.select({ settings: products.settings }).from(products).where(eq(products.id, productId));
  if (!product) return null;
  const policy = revisionPolicy(product.settings);

  if (policy.mode === "auto") {
    const [active] = await deps.db
      .select({ id: workflowRuns.id })
      .from(workflowRuns)
      .where(and(eq(workflowRuns.productId, productId), inArray(workflowRuns.status, [...ACTIVE_RUN])))
      .limit(1);
    if (active) return null;
  }

  const claimed = await deps.db
    .update(repoRevisions)
    .set({ disposition: "working" })
    .where(and(eq(repoRevisions.productId, productId), eq(repoRevisions.disposition, "deferred")))
    .returning();
  if (claimed.length === 0) return null;
  // An unanswered "start a review?" for an older tip is folded into the new one, so the CEO answers once.
  const folded = await deps.db
    .update(repoRevisions)
    .set({ disposition: "working" })
    .where(and(eq(repoRevisions.productId, productId), eq(repoRevisions.disposition, "pending_review")))
    .returning();
  const rows = [...folded, ...claimed].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const ids = rows.map((r) => r.id);
  const c = coalesce(rows);

  try {
    c.stages = await withPrerequisites(deps.db, productId, c.stages);
    if (policy.mode === "off") {
      await deps.db.update(repoRevisions).set({ disposition: "none" }).where(inArray(repoRevisions.id, ids));
      await deps.events.emit({ productId, type: "revision.skipped", agentRole: "devops", message: `Auto-analysis is off: ${short(c.latest.commitSha)} on ${c.latest.branch} was recorded without a review`, data: { revisionId: c.latest.id } });
      return { disposition: "none" };
    }

    const oldApprovals = folded.map((r) => r.approvalId).filter((id): id is string => !!id);
    if (oldApprovals.length) {
      await deps.db
        .update(approvals)
        .set({ status: "expired", decidedAt: new Date(), decisionNote: `Superseded by ${short(c.latest.commitSha)}` })
        .where(and(inArray(approvals.id, oldApprovals), eq(approvals.status, "pending")));
    }

    const [{ n } = { n: 0 }] = await deps.db
      .select({ n: count() })
      .from(repoRevisions)
      .where(and(eq(repoRevisions.productId, productId), gte(repoRevisions.dispatchedAt, new Date(Date.now() - DAY_MS))));
    const capped = policy.mode === "auto" && n >= policy.dailyCap;

    if (policy.mode === "auto" && !capped) {
      const run = await launchReview(deps, productId, c, policy);
      await deps.db.update(repoRevisions).set({ disposition: "superseded", runId: run.id, approvalId: null }).where(inArray(repoRevisions.id, ids));
      await deps.db.update(repoRevisions).set({ disposition: "rerun_queued", dispatchedAt: new Date() }).where(eq(repoRevisions.id, c.latest.id));
      await deps.events.emit({ productId, runId: run.id, type: "revision.review_started", agentRole: "devops", message: `Reviewing ${short(c.latest.commitSha)} on ${c.latest.branch}: ${c.stages.join(", ")}`, data: { revisionId: c.latest.id, commits: c.commits, stages: c.stages } });
      return { disposition: "rerun_queued", runId: run.id };
    }

    const dedupeKey = await freshDedupeKey(deps.db, `revision-review:${productId}:${c.latest.commitSha}:${c.latest.branch}`);
    await deps.db
      .insert(approvals)
      .values({
        dedupeKey,
        productId,
        runId: null,
        taskId: null,
        type: "other",
        requestedBy: "devops",
        title: `Review ${c.latest.branch} @ ${short(c.latest.commitSha)}?`,
        summary: [
          `The repository moved outside the studio${c.commits.length > 1 ? ` (${c.commits.length} pushes, folded into one review)` : ""}. Approve to start a review by ${c.stages.join(", ")} of this delta only, capped at $${policy.costLimitUsd}. Every stage output still needs your approval.`,
          capped ? `Auto-analysis reached its daily cap of ${policy.dailyCap}, so this one waits for you.` : "",
          c.paths.length ? c.paths.slice(0, 20).join(", ") + (c.paths.length > 20 ? ` … +${c.paths.length - 20}` : "") : "",
          c.messages.slice(0, 800),
        ]
          .filter(Boolean)
          .join("\n\n"),
        payload: { kind: "revision_review", revisionId: c.latest.id, sha: c.latest.commitSha, branch: c.latest.branch, beforeSha: c.beforeSha, commits: c.commits, stages: c.stages, paths: c.paths.slice(0, 40), costLimitUsd: policy.costLimitUsd, reason: capped ? "daily_cap" : "ask" },
        baseSha: c.latest.commitSha,
      })
      .onConflictDoNothing({ target: approvals.dedupeKey });
    const [approval] = await deps.db.select().from(approvals).where(eq(approvals.dedupeKey, dedupeKey)).limit(1);
    await deps.db.update(repoRevisions).set({ disposition: "superseded", approvalId: approval!.id }).where(inArray(repoRevisions.id, ids));
    await deps.db.update(repoRevisions).set({ disposition: "pending_review" }).where(eq(repoRevisions.id, c.latest.id));
    await deps.events.emit({ productId, type: "revision.review_requested", agentRole: "devops", message: `Asked the CEO whether to review ${short(c.latest.commitSha)} on ${c.latest.branch}`, data: { revisionId: c.latest.id, approvalId: approval!.id, reason: capped ? "daily_cap" : "ask" } });
    return { disposition: "pending_review", approvalId: approval!.id };
  } catch (err) {
    // Release the claim so the next caller retries; nothing was lost.
    await deps.db.update(repoRevisions).set({ disposition: "deferred" }).where(and(inArray(repoRevisions.id, ids), eq(repoRevisions.disposition, "working")));
    await deps.events.emit({ productId, type: "revision.deferred", message: `Revision ${short(c.latest.commitSha)} could not be dispatched`, data: { error: err instanceof Error ? err.message : "error" } });
    return null;
  }
}

/**
 * De-duplicates concurrent asks for the same thing, but only while the earlier decision is still pending: once it was
 * answered (or expired), asking again for the same commit or incident must create a new decision, not reuse the old one.
 */
export async function freshDedupeKey(db: Database, base: string): Promise<string> {
  const [prior] = await db.select({ status: approvals.status }).from(approvals).where(eq(approvals.dedupeKey, base)).limit(1);
  if (!prior || prior.status === "pending") return base;
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(approvals).where(sql`${approvals.dedupeKey} like ${`${base}#%`}`);
  return `${base}#${n + 1}`;
}

/** The CEO answered a "start a review?" decision. */
export async function settleRevisionReview(deps: Deps, approval: { id: string; productId: string; payload: unknown }, decision: "approved" | "rejected"): Promise<void> {
  const payload = (approval.payload ?? {}) as { kind?: string };
  if (payload.kind !== "revision_review") return;
  const rows = await deps.db.select().from(repoRevisions).where(eq(repoRevisions.approvalId, approval.id));
  const latest = rows.find((r) => r.disposition === "pending_review");
  if (!latest) return;
  if (decision === "rejected") {
    await deps.db.update(repoRevisions).set({ disposition: "declined" }).where(eq(repoRevisions.id, latest.id));
    return;
  }
  const [product] = await deps.db.select({ settings: products.settings }).from(products).where(eq(products.id, approval.productId));
  const c = coalesce(rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()));
  c.stages = await withPrerequisites(deps.db, approval.productId, c.stages);
  const run = await launchReview(deps, approval.productId, c, revisionPolicy(product?.settings));
  await deps.db.update(repoRevisions).set({ runId: run.id }).where(eq(repoRevisions.approvalId, approval.id));
  await deps.db.update(repoRevisions).set({ disposition: "rerun_queued", dispatchedAt: new Date() }).where(eq(repoRevisions.id, latest.id));
  await deps.events.emit({ productId: approval.productId, runId: run.id, type: "revision.review_started", agentRole: "devops", message: `Reviewing ${short(c.latest.commitSha)} on ${c.latest.branch}: ${c.stages.join(", ")}`, data: { revisionId: latest.id, approvalId: approval.id } });
}
