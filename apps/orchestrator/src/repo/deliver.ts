import { and, eq } from "drizzle-orm";
import { approvals, products, workflowRuns } from "@vsos/db";
import type { Container } from "../container.js";
import { codeChanges } from "../agents/devops/context.js";
import { earlierChangeSets, stackFor, type ChangeSet } from "../agents/dev/stack.js";
import type { AgentContext } from "../agents/types.js";
import { AppError, NotFoundError } from "../errors.js";

type Deps = Pick<Container, "db" | "store" | "actions" | "events">;

export interface DeliveryItem {
  workItemId: string;
  title: string;
  branch: string;
  state: "opened" | "missing";
  prNumber: number | null;
  prUrl: string | null;
  /** Base the pull request uses (or would use when opened now): an earlier item's branch when stacked. */
  baseBranch: string | null;
  error?: string;
}

/** The run's change sets and pull requests, shaped like the agent context the stacking logic reads. */
async function deliveryContext(d: Deps, runId: string, productId: string): Promise<Pick<AgentContext, "devChanges" | "runChanges">> {
  const [sets, changes] = await Promise.all([d.store.runArtifactsOfType(productId, runId, "code_change"), d.store.runChanges(runId, productId)]);
  return {
    devChanges: sets.fromRun ? sets.rows.map((a) => ({ artifactId: a.id, role: "dev" as const, type: a.type, title: a.title, version: a.version, origin: "run" as const, output: a.data })) : [],
    // Only this run's own changes count (runChanges falls back to the venture's when a run has none).
    runChanges: changes.filter((c) => c.runId === runId).map((c) => ({ kind: c.kind, title: c.title, status: c.status, refs: c.refs, simulated: c.status === "proposed" })),
  };
}

const asCtx = (part: Pick<AgentContext, "devChanges" | "runChanges">) => part as unknown as AgentContext;

/** Where each approved change set of a mission stands: pull request opened, or not (and what it would stack on). */
export async function deliveryStatus(d: Deps, runId: string): Promise<{ repoUrl: string | null; items: DeliveryItem[] }> {
  const [run] = await d.db.select({ productId: workflowRuns.productId }).from(workflowRuns).where(eq(workflowRuns.id, runId));
  if (!run) throw new NotFoundError("Run", runId);
  const [product] = await d.db.select({ repoUrl: products.repoUrl }).from(products).where(eq(products.id, run.productId));
  const part = await deliveryContext(d, runId, run.productId);
  const sets = earlierChangeSets(asCtx(part), "");
  const prs = new Map(codeChanges(asCtx(part)).filter((c) => c.workItemId).map((c) => [c.workItemId!, c]));
  return {
    repoUrl: product?.repoUrl ?? null,
    items: sets.map((s) => {
      const pr = prs.get(s.workItemId);
      return {
        workItemId: s.workItemId,
        title: s.pullRequest.title,
        branch: s.pullRequest.branch,
        state: pr ? "opened" : "missing",
        prNumber: pr?.prNumber ?? null,
        prUrl: pr?.prUrl ?? null,
        baseBranch: pr ? pr.baseBranch : stackFor(asCtx(part), s).baseBranch,
      };
    }),
  };
}

/**
 * Opens the pull requests a mission could not open (e.g. its repository was empty), in order and stacked: each one
 * builds on the previous one, so they merge in sequence. CEO-initiated: the CEO saw the list and confirmed, which is
 * recorded as the approval of each pull request; guards, kill switch and audit trail apply as for any action.
 * Stops at the first failure (later pull requests would stack on it).
 */
export async function deliverRun(d: Deps, runId: string): Promise<{ items: DeliveryItem[] }> {
  const [run] = await d.db.select({ productId: workflowRuns.productId }).from(workflowRuns).where(eq(workflowRuns.id, runId));
  if (!run) throw new NotFoundError("Run", runId);
  const [product] = await d.db.select({ id: products.id, name: products.name, repoUrl: products.repoUrl }).from(products).where(eq(products.id, run.productId));
  if (!product?.repoUrl) throw new AppError("Connect a repository to this venture first.", "no_repo", 409);
  const repoUrl = product.repoUrl;

  const opened: DeliveryItem[] = [];
  const all = earlierChangeSets(asCtx(await deliveryContext(d, runId, run.productId)), "");
  for (const set of all) {
    const part = await deliveryContext(d, runId, run.productId); // refreshed: includes pull requests just opened
    if (codeChanges(asCtx(part)).some((c) => c.workItemId === set.workItemId)) continue;
    const stack = stackFor(asCtx(part), set);
    const pr = set.pullRequest as ChangeSet["pullRequest"] & { body?: string; labels?: string[] };
    const notes = [
      stack.stackedOn ? `**Stacked on** ${stack.stackedOn.prUrl ? `[#${stack.stackedOn.prNumber ?? "?"}](${stack.stackedOn.prUrl})` : `\`${stack.stackedOn.branch}\``} (${stack.stackedOn.workItemId}): merge that pull request first.` : null,
      stack.carried.length ? `**Also contains** the earlier work item(s) ${stack.carried.map((c) => `\`${c}\``).join(", ")}.` : null,
    ].filter(Boolean);
    const input = {
      repoUrl,
      baseBranch: stack.baseBranch,
      branch: set.pullRequest.branch,
      title: set.pullRequest.title,
      body: [...notes, pr.body ?? ""].filter(Boolean).join("\n\n"),
      labels: [...new Set([...(pr.labels ?? []), "vsos-agent", ...(stack.stackedOn ? ["stacked"] : [])])].slice(0, 10),
      draft: true,
      files: stack.prFiles,
      workItemId: set.workItemId,
    };
    const ctx = { productId: product.id, runId, taskId: null, agentRole: null, product: { id: product.id, name: product.name, repoUrl } };
    let res = await d.actions.request({ toolId: "github.propose_change", input, rationale: `Open the approved change set for ${set.workItemId} as a draft pull request (stacked).`, idempotencyKey: `deliver:${runId}:${set.workItemId}:${Date.now()}` }, ctx);
    if (res.state === "awaiting_approval") {
      await d.db.update(approvals).set({ status: "approved", decidedAt: new Date(), decisionNote: "Confirmed in Code delivery (open the mission's pull requests)" }).where(and(eq(approvals.id, res.approvalId), eq(approvals.status, "pending")));
      res = (await d.actions.executeApproved(res.approvalId)) ?? { state: "denied", invocationId: res.invocationId, reason: "The action could not be executed" };
    }
    const item: DeliveryItem = { workItemId: set.workItemId, title: set.pullRequest.title, branch: set.pullRequest.branch, state: "missing", prNumber: null, prUrl: null, baseBranch: stack.baseBranch };
    if (res.state === "executed" && res.status === "succeeded") {
      const out = res.output as { prNumber?: number; prUrl?: string } | null;
      opened.push({ ...item, state: "opened", prNumber: out?.prNumber ?? null, prUrl: out?.prUrl ?? null });
      continue;
    }
    opened.push({ ...item, error: res.state === "executed" ? (res.error ?? "failed") : res.state === "denied" ? res.reason : "not executed" });
    break;
  }
  await d.events.emit({ productId: run.productId, runId, type: "delivery.completed", message: `Code delivery: ${opened.filter((o) => o.state === "opened").length} pull request(s) opened${opened.some((o) => o.error) ? ", one failed" : ""}`, data: { items: opened } });
  return { items: opened };
}
