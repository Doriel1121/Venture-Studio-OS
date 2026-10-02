import { and, eq, lt } from "drizzle-orm";
import type pg from "pg";
import { workflowRuns, type Database } from "@vsos/db";
import { RunInterruptedError } from "../errors.js";
import type { WorkflowEngine } from "../graph/engine.js";
import { releaseIncident } from "../heal/dispatch.js";
import type { Logger } from "../logger.js";
import type { WorkflowQueue } from "../queue/queue.js";
import type { WorkflowStore } from "../services/workflow-store.js";
import { diagnoseFailure, type Diagnosis } from "./diagnosis.js";

/** What the dashboard shows for a failed run: the diagnosis plus the recovery the studio scheduled. */
export interface RunFailure extends Diagnosis {
  failedAt: string;
  /** Node where the run stopped, e.g. "analyst:act". */
  node: string | null;
  autoRetries: number;
  maxAutoRetries: number;
  nextRetryAt: string | null;
}

/** Temporary failures back off 2 → 10 → 30 minutes; a daily quota is retried once, just after the reset. */
const BACKOFF_MS = [2 * 60_000, 10 * 60_000, 30 * 60_000];

export function recoveryPlan(d: Diagnosis, previousRetries: number, now = new Date()): { retry: boolean; at: Date | null; max: number } {
  // A stopped process (restart, deploy) says nothing about the provider: resume at once, no growing backoff.
  if (d.category === "interrupted") {
    const max = 10;
    return previousRetries >= max ? { retry: false, at: null, max } : { retry: true, at: new Date(now.getTime() + 10_000), max };
  }
  const max = d.category === "quota_daily" ? 1 : BACKOFF_MS.length;
  if (d.retry !== "later" || previousRetries >= max) return { retry: false, at: null, max };
  const at = d.category === "quota_daily" && d.retryAt ? new Date(d.retryAt) : new Date(now.getTime() + BACKOFF_MS[Math.min(previousRetries, BACKOFF_MS.length - 1)]!);
  return { retry: true, at, max };
}

/**
 * Self-healing for the studio's own runs: every failure is diagnosed, recorded on the run in plain language, and
 * retried automatically when waiting is the fix (overload, rate limit, network, daily quota). Failures that need a
 * decision (retired model, bad key, missing approval) are never retried blindly: the CEO sees the diagnosis and fix.
 */
export class RunRecovery {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Database,
    private readonly engine: WorkflowEngine,
    private readonly store: WorkflowStore,
    private readonly queue: WorkflowQueue,
    private readonly log: Logger,
    private readonly pool?: pg.Pool,
  ) {}

  /**
   * Runs left "running" by a process that stopped mid-step (restart, deploy, crash). The executing process holds a
   * Postgres session lock on the run (WorkflowEngine.withRunLock), released when it dies: a running run whose lock
   * is free and that has not moved for a minute is orphaned. It is failed as `interrupted` and retried, which resumes
   * from the last checkpoint. Returns the recovered run ids.
   */
  async reconcileInterrupted(minIdleMs = 60_000): Promise<string[]> {
    if (!this.pool) return [];
    const stale = await this.db
      .select({ id: workflowRuns.id })
      .from(workflowRuns)
      .where(and(eq(workflowRuns.status, "running"), lt(workflowRuns.updatedAt, new Date(Date.now() - minIdleMs))));
    const recovered: string[] = [];
    for (const { id } of stale) {
      const client = await this.pool.connect();
      let orphaned = false;
      try {
        const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [`run:${id}`]);
        orphaned = Boolean(rows[0]?.locked);
        if (orphaned) await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`run:${id}`]);
      } finally {
        client.release();
      }
      if (!orphaned) continue;
      await this.handleFailure(id, new RunInterruptedError(id));
      recovered.push(id);
    }
    if (recovered.length) this.log.warn({ runs: recovered }, "interrupted runs found: resuming them automatically");
    return recovered;
  }

  /** Checks for interrupted runs shortly after start (a restart is the usual cause), then every two minutes. */
  start(firstDelayMs = 20_000, intervalMs = 120_000): void {
    const tick = (delay: number) => {
      this.timer = setTimeout(() => {
        void this.reconcileInterrupted()
          .catch((err) => this.log.error({ err }, "interrupted-run check failed"))
          .finally(() => tick(intervalMs));
      }, delay);
      this.timer.unref?.();
    };
    tick(firstDelayMs);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  async handleFailure(runId: string, err: unknown): Promise<RunFailure> {
    const run = await this.store.getRun(runId);
    const previous = (run.failure as RunFailure | null) ?? null;
    const diagnosis = diagnoseFailure(err);
    // Retries are budgeted per kind of failure: an overload retry must not use up the retry after a quota reset.
    const used = previous?.category === diagnosis.category ? previous.autoRetries : 0;
    const plan = recoveryPlan(diagnosis, used);
    const failure: RunFailure = {
      ...diagnosis,
      failedAt: new Date().toISOString(),
      node: run.currentNode,
      autoRetries: used + (plan.retry ? 1 : 0),
      maxAutoRetries: plan.max,
      nextRetryAt: plan.at?.toISOString() ?? null,
    };
    await this.engine.markFailed(runId, err, failure);
    // A heal run that will not be retried leaves its incident open for the next attempt (or a human).
    if (!plan.retry) await releaseIncident(this.db, run.input, "failed").catch(() => undefined);
    if (plan.retry && plan.at) {
      const delayMs = Math.max(0, plan.at.getTime() - Date.now());
      await this.queue.enqueue({ kind: "retry", runId }, { delayMs });
      this.log.info({ runId, category: diagnosis.category, delayMs, attempt: failure.autoRetries }, "run failure: automatic retry scheduled");
    }
    return failure;
  }
}
