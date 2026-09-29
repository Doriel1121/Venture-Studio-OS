import { and, desc, eq, inArray, ne, or, isNull, sql } from "drizzle-orm";
import type { AgentRole, ApprovalType } from "@vsos/shared";
import { approvals, changeLog, products, repoRevisions, toolInvocations, workflowRuns, type Database } from "@vsos/db";
import { parseGithubRepo } from "./github-snapshot.js";
import type { EventBus } from "../services/events.js";
import { dispatchPendingRevisions, settleRevisionReview } from "./dispatch.js";

/** Decisions that describe the product or its code. Budget and action approvals are not revision-bound. */
export const CODE_BOUND_APPROVALS = ["prd", "design", "architecture", "pull_request", "release"] as const satisfies readonly ApprovalType[];

export type RevisionClassification = "covered" | "in_scope" | "contract_code" | "contract_product" | "blueprint";
export type RevisionDisposition = "received" | "none" | "pending_ack" | "pending_review" | "rerun_queued" | "escalated" | "deferred" | "superseded" | "acknowledged" | "declined";

export interface RepoEvent {
  fullName: string;
  branch: string;
  commitSha: string;
  beforeSha: string | null;
  message: string;
  paths: string[];
  event: "push" | "pull_request";
}

const ZERO = /^0+$/;
const BLUEPRINT_SHIFT = /\b(pivot|new product|new market|different audience|new business model|out of scope)\b/i;
const IN_SCOPE_COMMIT = /^(test|docs|chore|style|ci|build)(\([^)]+\))?!?:/i;
const IN_SCOPE_PATH = /(^|\/)(__tests__|tests?|e2e|spec|fixtures?)\//i;
const IN_SCOPE_FILE = /\.(test|spec)\.(c|m)?[jt]sx?$|\.(md|txt)$/i;
const PRODUCT_PATH = /(^|\/)(docs\/)?(prd|product|requirements|roadmap|personas?)(\/|\.|$)/i;
const CODE_PATH = /(^|\/)(src|app|packages|api|schema|migrations?|prisma)\//i;
const CODE_FILE = /(^|\/)(package\.json|schema\.(prisma|sql|ts))$|\.sql$/i;

export interface RevisionRunCreator {
  create(
    productId: string,
    input: {
      graph: "build";
      goal: string;
      stages: AgentRole[];
      instructions: string;
      maxDevWorkItems: number;
      costLimitUsd?: number;
      revision?: { branch: string; sha: string; beforeSha: string | null };
    },
  ): Promise<{ id: string }>;
}

/** GitHub delivery → the commit the studio should judge. Branch deletes and tags are ignored. */
export function parseGithubRepoEvent(event: string | undefined, payload: unknown): RepoEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  const fullName = (body.repository as { full_name?: string } | undefined)?.full_name;
  if (!fullName) return null;

  if (event === "push") {
    const ref = String(body.ref ?? "");
    if (!ref.startsWith("refs/heads/")) return null;
    const after = String(body.after ?? "");
    if (!after || ZERO.test(after)) return null;
    const commits = Array.isArray(body.commits) ? (body.commits as Array<Record<string, unknown>>) : [];
    const paths = new Set<string>();
    const messages: string[] = [];
    for (const commit of commits) {
      if (typeof commit.message === "string") messages.push(commit.message);
      for (const key of ["added", "removed", "modified"] as const) {
        const list = commit[key];
        if (!Array.isArray(list)) continue;
        for (const path of list) if (typeof path === "string") paths.add(path);
      }
    }
    const head = body.head_commit as { message?: string } | null;
    if (messages.length === 0 && head?.message) messages.push(head.message);
    const before = typeof body.before === "string" && !ZERO.test(body.before) ? body.before : null;
    return { fullName, branch: ref.slice("refs/heads/".length), commitSha: after, beforeSha: before, message: messages.join("\n").slice(0, 2_000), paths: [...paths].slice(0, 200), event: "push" };
  }

  if (event === "pull_request") {
    const action = body.action;
    if (action !== "synchronize" && action !== "opened") return null;
    const pr = body.pull_request as { head?: { ref?: string; sha?: string }; title?: string; body?: string } | undefined;
    if (!pr?.head?.sha || !pr.head.ref) return null;
    return {
      fullName,
      branch: pr.head.ref,
      commitSha: pr.head.sha,
      beforeSha: null,
      message: [pr.title, pr.body].filter((part): part is string => !!part).join("\n").slice(0, 2_000),
      paths: [],
      event: "pull_request",
    };
  }
  return null;
}

function isInScopePath(path: string): boolean {
  if (PRODUCT_PATH.test(path) || /token/i.test(path)) return false;
  if (IN_SCOPE_PATH.test(path) || IN_SCOPE_FILE.test(path)) return true;
  if (CODE_PATH.test(path) || CODE_FILE.test(path)) return false;
  return /\.(css|scss)$/i.test(path);
}

/**
 * A commit the studio itself just pushed is already approved.
 * Anything else is judged from the message and the paths, without calling a model.
 */
export function classifyRevision(input: { paths: string[]; message: string; knownSha: boolean }): { source: "studio" | "external"; classification: RevisionClassification } {
  if (input.knownSha) return { source: "studio", classification: "covered" };
  const message = input.message.trim();
  if (BLUEPRINT_SHIFT.test(message)) return { source: "external", classification: "blueprint" };
  if (input.paths.length > 0 && input.paths.every(isInScopePath)) return { source: "external", classification: "in_scope" };
  if (input.paths.length === 0 && IN_SCOPE_COMMIT.test(message)) return { source: "external", classification: "in_scope" };
  if (input.paths.some((path) => PRODUCT_PATH.test(path))) return { source: "external", classification: "contract_product" };
  return { source: "external", classification: "contract_code" };
}

/** Stages to rerun. Null means no swarm: the commit is already covered, only needs an acknowledgement, or must stop. */
export function revisionStages(classification: RevisionClassification): AgentRole[] | null {
  if (classification === "contract_code") return ["cto", "dev"];
  if (classification === "contract_product") return ["cpo"];
  return null;
}

function staleTypes(classification: RevisionClassification): readonly ApprovalType[] {
  if (classification === "contract_code") return ["architecture", "pull_request", "release"];
  if (classification === "contract_product" || classification === "blueprint") return CODE_BOUND_APPROVALS;
  return [];
}

function sameRepo(repoUrl: string | null, fullName: string): boolean {
  const parsed = parseGithubRepo(repoUrl);
  return !!parsed && `${parsed.owner}/${parsed.repo}`.toLowerCase() === fullName.toLowerCase();
}

async function knownStudioSha(db: Database, productId: string, event: RepoEvent): Promise<boolean> {
  const [logged] = await db
    .select({ id: changeLog.id })
    .from(changeLog)
    .where(and(eq(changeLog.productId, productId), sql`(${changeLog.refs}->>'commitSha' = ${event.commitSha} OR ${changeLog.refs}->>'mergeSha' = ${event.commitSha})`))
    .limit(1);
  if (logged) return true;
  const [tool] = await db
    .select({ id: toolInvocations.id })
    .from(toolInvocations)
    .where(
      and(
        eq(toolInvocations.productId, productId),
        eq(toolInvocations.toolId, "github.propose_change"),
        sql`(${toolInvocations.output}->>'commitSha' = ${event.commitSha} OR (${toolInvocations.status} = 'executing' AND ${toolInvocations.input}->>'branch' = ${event.branch}))`,
      ),
    )
    .limit(1);
  return !!tool;
}

/**
 * When the CEO answers a revision decision, close the revision. An acknowledgement also moves the bound SHA forward;
 * an approved "start a review?" launches the review.
 */
export async function settleRevisionDecision(
  deps: { db: Database; runs: RevisionRunCreator; events: EventBus },
  approval: { id: string; productId: string; payload: unknown },
  decision: "approved" | "rejected",
): Promise<void> {
  const db = deps.db;
  const payload = (approval.payload ?? {}) as { kind?: string; sha?: string };
  if (payload.kind === "revision_review") return settleRevisionReview(deps, approval, decision);
  if (payload.kind !== "revision_ack" && payload.kind !== "revision_escalation") return;
  if (payload.kind === "revision_ack" && decision === "approved" && payload.sha) {
    await db
      .update(approvals)
      .set({ baseSha: payload.sha })
      .where(
        and(
          eq(approvals.productId, approval.productId),
          eq(approvals.status, "approved"),
          eq(approvals.revisionStatus, "current"),
          inArray(approvals.type, [...CODE_BOUND_APPROVALS]),
          ne(approvals.id, approval.id),
        ),
      );
  }
  await db
    .update(repoRevisions)
    .set({ disposition: decision === "approved" ? "acknowledged" : "declined" })
    .where(eq(repoRevisions.approvalId, approval.id));
}

/**
 * Record a branch move and act on it.
 * Covered studio commits keep existing approvals. In-scope edits ask for one acknowledgement.
 * Contract edits stale the affected approvals and queue only that slice. A blueprint conflict escalates and does not start a swarm.
 */
export async function ingestRepoEvent(deps: { db: Database; runs: RevisionRunCreator; events: EventBus }, event: RepoEvent): Promise<{ ignored: true } | { revisionId: string; classification: RevisionClassification; disposition: string }> {
  const candidates = await deps.db.select({ id: products.id, repoUrl: products.repoUrl }).from(products).where(sql`${products.repoUrl} is not null`);
  const product = candidates.find((row) => sameRepo(row.repoUrl, event.fullName));
  if (!product) return { ignored: true };

  const knownSha = await knownStudioSha(deps.db, product.id, event);
  const { source, classification } = classifyRevision({ paths: event.paths, message: event.message, knownSha });

  const [created] = await deps.db
    .insert(repoRevisions)
    .values({
      productId: product.id,
      repo: event.fullName,
      branch: event.branch,
      commitSha: event.commitSha,
      beforeSha: event.beforeSha,
      source,
      event: event.event,
      changedPaths: event.paths,
      commitMessage: event.message || null,
      classification,
      disposition: "received",
    })
    .onConflictDoNothing({ target: [repoRevisions.productId, repoRevisions.commitSha, repoRevisions.branch] })
    .returning();

  const row =
    created ??
    (
      await deps.db
        .select()
        .from(repoRevisions)
        .where(and(eq(repoRevisions.productId, product.id), eq(repoRevisions.commitSha, event.commitSha), eq(repoRevisions.branch, event.branch)))
        .limit(1)
    )[0];
  if (!row) return { ignored: true };
  const [claimed] = await deps.db
    .update(repoRevisions)
    .set({ disposition: "working" })
    .where(and(eq(repoRevisions.id, row.id), eq(repoRevisions.disposition, "received")))
    .returning();
  if (!claimed) {
    const [current] = await deps.db.select().from(repoRevisions).where(eq(repoRevisions.id, row.id));
    return { revisionId: row.id, classification: (current?.classification ?? row.classification) as RevisionClassification, disposition: current?.disposition ?? row.disposition };
  }

  const [latest] = await deps.db.select({ id: repoRevisions.id }).from(repoRevisions).where(eq(repoRevisions.productId, product.id)).orderBy(desc(repoRevisions.createdAt)).limit(1);
  if (latest?.id === row.id) {
    await deps.db.update(products).set({ headSha: event.commitSha, headBranch: event.branch }).where(eq(products.id, product.id));
  }

  const short = event.commitSha.slice(0, 7);
  let disposition: RevisionDisposition = "none";
  let runId: string | null = null;
  let approvalId: string | null = null;

  if (classification === "covered") {
    await deps.db
      .update(approvals)
      .set({ baseSha: event.commitSha })
      .where(and(eq(approvals.productId, product.id), eq(approvals.status, "approved"), eq(approvals.revisionStatus, "current"), inArray(approvals.type, [...CODE_BOUND_APPROVALS])));
    disposition = "none";
  } else {
    const types = staleTypes(classification);
    if (types.length) {
      await deps.db
        .update(approvals)
        .set({ revisionStatus: "stale" })
        .where(
          and(
            eq(approvals.productId, product.id),
            eq(approvals.status, "approved"),
            eq(approvals.revisionStatus, "current"),
            inArray(approvals.type, [...types]),
            or(isNull(approvals.baseSha), ne(approvals.baseSha, event.commitSha)),
          ),
        );
    }

    if (classification === "in_scope" || classification === "blueprint") {
      const escalation = classification === "blueprint";
      const [approval] = await deps.db
        .insert(approvals)
        .values({
          dedupeKey: `revision:${product.id}:${event.commitSha}:${event.branch}`,
          productId: product.id,
          runId: null,
          taskId: null,
          type: escalation ? "escalation" : "other",
          requestedBy: "devops",
          title: escalation ? `Blueprint conflict on ${event.branch} @ ${short}` : `Acknowledge ${event.branch} @ ${short}`,
          summary: escalation
            ? `Commits on ${event.branch} describe a scope change the approved blueprint does not allow. Approving records that you saw the conflict. It does not change the blueprint and does not start a swarm.\n\n${event.message.slice(0, 800)}`
            : `Branch ${event.branch} moved to ${short}. The diff stays inside the approved contracts, so the existing artifacts stay in force once you acknowledge it.\n\n${event.paths.slice(0, 20).join(", ")}\n\n${event.message.slice(0, 800)}`,
          payload: { kind: escalation ? "revision_escalation" : "revision_ack", sha: event.commitSha, branch: event.branch, beforeSha: event.beforeSha, paths: event.paths.slice(0, 40), classification, message: event.message.slice(0, 1_500) },
          baseSha: event.commitSha,
        })
        .onConflictDoNothing({ target: approvals.dedupeKey })
        .returning();
      const [saved] = approval
        ? [approval]
        : await deps.db.select().from(approvals).where(eq(approvals.dedupeKey, `revision:${product.id}:${event.commitSha}:${event.branch}`)).limit(1);
      approvalId = saved?.id ?? null;
      disposition = escalation ? "escalated" : "pending_ack";
    } else {
      // Contract edits wait for the dispatcher, which applies the venture's policy (off / ask / auto, daily cap)
      // and folds several pushes into one review.
      disposition = "deferred";
    }
  }

  await deps.db.update(repoRevisions).set({ disposition, runId, approvalId }).where(eq(repoRevisions.id, row.id));
  await deps.events.emit({
    productId: product.id,
    runId,
    type: "revision.recorded",
    agentRole: "devops",
    message:
      classification === "covered"
        ? `Studio commit ${short} on ${event.branch} is already approved`
        : `Branch ${event.branch} moved to ${short} (${classification.replaceAll("_", " ")})`,
    data: { revisionId: row.id, sha: event.commitSha, beforeSha: event.beforeSha, branch: event.branch, classification, disposition, source },
  });
  if (disposition === "deferred") {
    await dispatchPendingRevisions(deps, product.id);
    const [after] = await deps.db.select({ disposition: repoRevisions.disposition }).from(repoRevisions).where(eq(repoRevisions.id, row.id));
    return { revisionId: row.id, classification, disposition: after?.disposition ?? disposition };
  }
  return { revisionId: row.id, classification, disposition };
}
