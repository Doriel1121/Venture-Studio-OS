import { Command } from "@langchain/langgraph";
import type pg from "pg";
import type { AgentRole, ProductBlueprint } from "@vsos/shared";
import type { RunOptions } from "../agents/types.js";
import { AppError, BudgetExceededError, RunCancelledError } from "../errors.js";
import type { Logger } from "../logger.js";
import type { EventBus } from "../services/events.js";
import type { WorkflowStore } from "../services/workflow-store.js";
import type { WorkflowGraph } from "./build-graph.js";

export interface RunInput {
  pipeline: AgentRole[];
  options: RunOptions;
  costLimitUsd?: number;
  /** Snapshot of the approved blueprint at queue time. Missing on runs created before intake. */
  blueprint?: ProductBlueprint | null;
}

export class RunLockedError extends AppError {
  constructor(runId: string) {
    super(`Run ${runId} is being executed by another worker`, "run_locked", 409);
  }
}

/**
 * Drives LangGraph executions. The thread id of a run is its checkpoint key, so any worker can
 * pick up any run: start, resume after an approval, or retry from the last successful step.
 */
export class WorkflowEngine {
  constructor(
    private readonly graph: WorkflowGraph,
    private readonly store: WorkflowStore,
    private readonly events: EventBus,
    private readonly pool: pg.Pool,
    private readonly log: Logger,
  ) {}

  private config(threadId: string) {
    return { configurable: { thread_id: threadId }, recursionLimit: 1_000 };
  }

  async start(runId: string): Promise<void> {
    const run = await this.store.getRun(runId);
    if (run.status !== "queued") {
      this.log.info({ runId, status: run.status }, "start ignored: run already started");
      return;
    }
    const input = run.input as unknown as RunInput;
    await this.execute(runId, {
      runId,
      productId: run.productId,
      goal: run.goal,
      options: input.options,
      pipeline: input.pipeline,
      blueprint: input.blueprint ?? null,
    });
  }

  /** Continues a run paused on an approval (the decision is read from the database by the graph). */
  async resume(runId: string): Promise<void> {
    await this.execute(runId, new Command({ resume: true }));
  }

  /** Re-runs from the last checkpoint (after a failure or a budget top-up). */
  async retry(runId: string): Promise<void> {
    await this.store.updateRun(runId, { status: "running", error: null });
    await this.execute(runId, null);
  }

  private async execute(runId: string, input: unknown): Promise<void> {
    const run = await this.store.getRun(runId);
    await this.withRunLock(runId, async () => {
      try {
        await this.graph.invoke(input as never, this.config(run.threadId));
        const snapshot = await this.graph.getState(this.config(run.threadId));
        if (snapshot.next.length > 0) this.log.info({ runId, next: snapshot.next }, "run paused for approval");
      } catch (err) {
        if (err instanceof RunCancelledError) {
          this.log.info({ runId }, "run cancelled");
          return;
        }
        if (err instanceof BudgetExceededError) {
          await this.pauseForBudget(runId, err);
          return;
        }
        throw err;
      }
    });
  }

  /** One executor per run at a time, across all worker processes. */
  private async withRunLock(runId: string, fn: () => Promise<void>): Promise<void> {
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [`run:${runId}`]);
      if (!rows[0]?.locked) throw new RunLockedError(runId);
      try {
        await fn();
      } finally {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`run:${runId}`]);
      }
    } finally {
      client.release();
    }
  }

  async pauseForBudget(runId: string, err: BudgetExceededError): Promise<void> {
    const run = await this.store.getRun(runId);
    const input = run.input as unknown as RunInput;
    const suggested = err.scope === "run" ? Math.max(10, (input.costLimitUsd ?? 25) * 0.5) : 100;
    const approval = await this.store.createApproval({
      dedupeKey: `budget:${runId}:${run.updatedAt.getTime()}`,
      productId: run.productId,
      runId,
      taskId: null,
      type: "budget",
      requestedBy: "critic",
      title: err.scope === "run" ? "Run cost cap reached — raise the cap to continue" : "Monthly product budget exhausted — add budget to continue",
      summary: `${err.message}. Approve to add the amount below and resume from the last completed step, or reject to cancel the run.`,
      payload: { scope: err.scope, remainingUsd: err.remainingUsd, reason: err.message },
      amountUsd: suggested,
    });
    await this.store.updateRun(runId, { status: "paused", error: err.message });
    await this.events.emit({
      productId: run.productId,
      runId,
      type: "budget.exceeded",
      message: err.message,
      data: { approvalId: approval.id, scope: err.scope },
    });
  }

  async markFailed(runId: string, err: unknown): Promise<void> {
    const message = err instanceof Error ? err.message : String(err);
    const run = await this.store.getRun(runId);
    await this.store.updateRun(runId, { status: "failed", error: message, finishedAt: new Date() });
    await this.events.emit({
      productId: run.productId,
      runId,
      type: "run.failed",
      message: `Run failed at ${run.currentNode ?? "start"}: ${message}`,
      data: { code: err instanceof AppError ? err.code : "internal_error", node: run.currentNode },
    });
    this.log.error({ err, runId }, "run failed");
  }
}
