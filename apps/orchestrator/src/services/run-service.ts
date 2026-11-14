import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { AGENT_ROLES, ProductBlueprintSchema, WORKFLOW_GRAPHS } from "@vsos/shared";
import { approvals, products, workflowRuns, type Database } from "@vsos/db";
import { resolvePipeline } from "../agents/registry.js";
import { AppError, ConflictError, NotFoundError } from "../errors.js";
import type { RunInput } from "../graph/engine.js";
import type { WorkflowQueue } from "../queue/queue.js";
import type { BudgetService } from "./budget.js";
import type { EventBus } from "./events.js";
import type { ActionGateway } from "../actions/gateway.js";
import { dispatchPendingRevisions } from "../repo/dispatch.js";
import { releaseIncident, settleHealDecision } from "../heal/dispatch.js";
import { settleRevisionDecision } from "../repo/revisions.js";
import { buildPlan } from "./work-queue.js";

/**
 * A review escalation (the critic's pass flag is false) cannot be approved. Heal and revision
 * escalations do not carry `review.passed === false`, so they stay decidable.
 * Returns the refusal, or null when the decision may be recorded.
 */
export function reviewAcceptanceBlock(approval: { type: string; payload: unknown }): string | null {
  if (approval.type !== "escalation") return null;
  const review = (approval.payload as { review?: { passed?: boolean; weightedScore?: number } } | null)?.review;
  if (!review || review.passed !== false) return null;
  const score = typeof review.weightedScore === "number" ? String(review.weightedScore) : "below the bar";
  return `This draft scored ${score} and did not pass review. Send it back to be fixed; the next stage cannot start from a failed draft.`;
}

export const CreateRunSchema = z.object({
  graph: z.enum(WORKFLOW_GRAPHS).default("build"),
  goal: z.string().min(10).max(2_000),
  /** Run only these stages (in pipeline order), e.g. ["cto","dev"] to re-architect from an approved PRD. */
  stages: z.array(z.enum(AGENT_ROLES)).optional(),
  instructions: z.string().max(4_000).nullable().default(null),
  requireApprovals: z.boolean().default(true),
  maxAttemptsPerStage: z.number().int().min(1).max(6).default(3),
  /** How many of the architecture's work items the Dev stage builds. Default: all of them (the plan is the product). */
  maxDevWorkItems: z.number().int().min(0).max(20).default(20),
  costLimitUsd: z.number().positive().max(1_000).optional(),
  /** Set by the revision dispatcher: the repository range this run reviews. */
  revision: z
    .object({ branch: z.string().min(1).max(250), sha: z.string().regex(/^[0-9a-f]{7,40}$/), beforeSha: z.string().regex(/^[0-9a-f]{7,40}$/).nullable() })
    .optional(),
  /** Set by the heal dispatcher: the production incident this run fixes. */
  incident: z.object({ id: z.string().uuid() }).optional(),
});
export type CreateRunInput = z.input<typeof CreateRunSchema>;

export const DecisionSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  note: z.string().max(8_000).nullable().default(null),
  /** Budget approvals only: the amount the CEO authorizes (defaults to the requested amount). */
  amountUsd: z.number().positive().max(100_000).optional(),
});
export type DecisionInput = z.input<typeof DecisionSchema>;

export class RunService {
  constructor(
    private readonly db: Database,
    private readonly queue: WorkflowQueue,
    private readonly budget: BudgetService,
    private readonly events: EventBus,
    private readonly actions?: ActionGateway,
  ) {}

  async create(productId: string, raw: CreateRunInput) {
    const input = CreateRunSchema.parse(raw);
    const [product] = await this.db.select({ id: products.id, name: products.name, blueprint: products.blueprint }).from(products).where(eq(products.id, productId));
    if (!product) throw new NotFoundError("Product", productId);
    const sealed = ProductBlueprintSchema.safeParse(product.blueprint);
    const pipeline = (() => {
      try {
        return resolvePipeline(input.graph, input.stages);
      } catch (err) {
        throw new AppError((err as Error).message, "invalid_stages", 400);
      }
    })();
    const runInput: RunInput = {
      pipeline,
      options: {
        requireApprovals: input.requireApprovals,
        maxAttemptsPerStage: input.maxAttemptsPerStage,
        maxDevWorkItems: input.maxDevWorkItems,
        instructions: input.instructions,
      },
      costLimitUsd: input.costLimitUsd,
      blueprint: sealed.success ? sealed.data : null,
      revision: input.revision ?? null,
      incident: input.incident ?? null,
    };
    // A mission that starts at the Dev stage continues the venture's build plan: the work items not built yet.
    if (pipeline.includes("dev") && !pipeline.includes("cto") && input.graph === "build") {
      const plan = await buildPlan(this.db, productId);
      if (!plan.architectureId) throw new AppError("There is no architecture to build from yet. Run the CTO stage first.", "no_architecture", 409);
      if (!plan.remaining.length) throw new AppError(`Every work item of the approved architecture is already built (${plan.built.length}).`, "nothing_to_build", 409);
      runInput.devQueue = plan.remaining.slice(0, input.maxDevWorkItems);
    }
    const id = crypto.randomUUID();
    const [run] = await this.db
      .insert(workflowRuns)
      .values({ id, threadId: id, productId, graph: input.graph, goal: input.goal, status: "queued", input: runInput as unknown as Record<string, unknown> })
      .returning();
    await this.events.emit({ productId, runId: id, type: "run.queued", message: `Run queued: ${input.goal}`, data: { pipeline } });
    await this.queue.enqueue({ kind: "start", runId: id });
    return run!;
  }

  async cancel(runId: string) {
    const [run] = await this.db.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
    if (!run) throw new NotFoundError("Run", runId);
    if (["completed", "failed", "cancelled"].includes(run.status)) throw new ConflictError(`Run is already ${run.status}`);
    await this.db.update(workflowRuns).set({ status: "cancelled", finishedAt: new Date() }).where(eq(workflowRuns.id, runId));
    await this.db
      .update(approvals)
      .set({ status: "expired", decidedAt: new Date(), decisionNote: "Run cancelled" })
      .where(and(eq(approvals.runId, runId), eq(approvals.status, "pending")));
    await this.events.emit({ productId: run.productId, runId, type: "run.cancelled", message: "Run cancelled by CEO" });
    await releaseIncident(this.db, run.input, "cancelled");
    // Repository revisions deferred behind this mission can be reviewed now.
    await dispatchPendingRevisions({ db: this.db, runs: this, events: this.events }, run.productId);
  }

  async retry(runId: string) {
    const [run] = await this.db.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
    if (!run) throw new NotFoundError("Run", runId);
    if (run.status !== "failed") throw new ConflictError(`Only failed runs can be retried (run is ${run.status})`);
    await this.queue.enqueue({ kind: "retry", runId });
  }

  /**
   * Records the CEO decision, then resumes the paused graph. Budget stops (run-level approvals
   * without a task) top up the budget / run cap and retry from the last checkpoint.
   * A failed review cannot be accepted: the next stage must not start from a draft below the bar.
   */
  async decide(approvalId: string, raw: DecisionInput) {
    const input = DecisionSchema.parse(raw);
    const [existing] = await this.db.select().from(approvals).where(eq(approvals.id, approvalId));
    if (!existing) throw new NotFoundError("Approval", approvalId);
    if (existing.status !== "pending") throw new ConflictError(`Approval already ${existing.status}`);
    if (input.decision === "approved") {
      const block = reviewAcceptanceBlock(existing);
      if (block) throw new ConflictError(block);
    }
    const [approval] = await this.db
      .update(approvals)
      .set({ status: input.decision, decisionNote: input.note, decidedAt: new Date() })
      .where(and(eq(approvals.id, approvalId), eq(approvals.status, "pending")))
      .returning();
    if (!approval) throw new ConflictError("Approval already decided");

    await this.events.emit({
      productId: approval.productId,
      runId: approval.runId,
      taskId: approval.taskId,
      agentRole: approval.requestedBy,
      type: `approval.${input.decision}`,
      message: `CEO ${input.decision} "${approval.title}"${input.note ? `: ${input.note}` : ""}`,
      data: { approvalId, type: approval.type },
    });
    await settleRevisionDecision({ db: this.db, runs: this, events: this.events }, approval, input.decision);
    await settleHealDecision({ db: this.db, runs: this, events: this.events }, approval, input.decision);
    if (!approval.runId) {
      // A standalone real-world action (not part of a mission): the gateway executes it now, re-checking the kill switch.
      if (approval.type === "action" && this.actions) await this.actions.executeApproved(approval.id);
      return approval;
    }

    const isBudgetStop = approval.type === "budget" && approval.taskId === null;
    if (isBudgetStop) {
      if (input.decision === "rejected") {
        await this.cancel(approval.runId);
        return approval;
      }
      const amount = input.amountUsd ?? approval.amountUsd ?? 0;
      const payload = approval.payload as { scope?: string };
      if (payload.scope === "run") {
        const [run] = await this.db.select().from(workflowRuns).where(eq(workflowRuns.id, approval.runId));
        const runInput = run!.input as unknown as RunInput;
        const cap = (runInput.costLimitUsd ?? 25) + amount;
        await this.db
          .update(workflowRuns)
          .set({ input: { ...runInput, costLimitUsd: cap } as unknown as Record<string, unknown> })
          .where(eq(workflowRuns.id, approval.runId));
      } else {
        await this.budget.allocate(approval.productId, amount, `CEO top-up (approval ${approval.id})`, approval.id);
      }
      await this.queue.enqueue({ kind: "retry", runId: approval.runId });
      return approval;
    }

    await this.queue.enqueue({ kind: "resume", runId: approval.runId, approvalId });
    return approval;
  }
}
