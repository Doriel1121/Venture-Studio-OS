import type { Database } from "@vsos/db";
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
  constructor(
    private readonly db: Database,
    private readonly engine: WorkflowEngine,
    private readonly store: WorkflowStore,
    private readonly queue: WorkflowQueue,
    private readonly log: Logger,
  ) {}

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
