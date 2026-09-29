import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { RunLockedError, type WorkflowEngine } from "../graph/engine.js";
import type { Logger } from "../logger.js";

export const WORKFLOW_QUEUE = "vsos-workflows";

export type WorkflowJob =
  | { kind: "start"; runId: string }
  | { kind: "resume"; runId: string; approvalId: string }
  | { kind: "retry"; runId: string };

const ATTEMPTS = 5;

/** Errors worth retrying automatically: provider rate limits/outages, network blips, run lock contention. */
export function isTransient(err: unknown): boolean {
  if (err instanceof RunLockedError) return true;
  if (
    err instanceof Anthropic.RateLimitError ||
    err instanceof Anthropic.InternalServerError ||
    err instanceof Anthropic.APIConnectionError ||
    err instanceof OpenAI.RateLimitError ||
    err instanceof OpenAI.InternalServerError ||
    err instanceof OpenAI.APIConnectionError
  ) {
    return true;
  }
  const code = (err as { code?: string } | null)?.code;
  return code === "ECONNRESET" || code === "ETIMEDOUT" || code === "ECONNREFUSED" || code === "57P01";
}

export interface EnqueueOptions {
  /** Run the job later (automatic recovery of temporary failures). */
  delayMs?: number;
}

export interface WorkflowQueue {
  enqueue(job: WorkflowJob, opts?: EnqueueOptions): Promise<void>;
  close(): Promise<void>;
}

export class BullWorkflowQueue implements WorkflowQueue {
  private readonly queue: Queue<WorkflowJob>;

  constructor(redisUrl: string) {
    this.queue = new Queue<WorkflowJob>(WORKFLOW_QUEUE, {
      connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
      defaultJobOptions: {
        attempts: ATTEMPTS,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { age: 7 * 24 * 3600, count: 5_000 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    });
  }

  async enqueue(job: WorkflowJob, opts: EnqueueOptions = {}): Promise<void> {
    // Deterministic ids make enqueueing idempotent (double-clicks, API retries).
    const jobId = job.kind === "resume" ? `resume-${job.approvalId}` : job.kind === "start" ? `start-${job.runId}` : `retry-${job.runId}-${Date.now()}`;
    await this.queue.add(job.kind, job, { jobId, ...(opts.delayMs ? { delay: opts.delayMs } : {}) });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

/** Runs jobs in-process (tests / single-process dev without Redis). */
export class InlineWorkflowQueue implements WorkflowQueue {
  engine?: WorkflowEngine;
  readonly processed: WorkflowJob[] = [];
  /** Delayed jobs are recorded, not run: tests assert what recovery scheduled. */
  readonly delayed: Array<WorkflowJob & { delayMs: number }> = [];

  async enqueue(job: WorkflowJob, opts: EnqueueOptions = {}): Promise<void> {
    if (!this.engine) throw new Error("InlineWorkflowQueue has no engine attached");
    if (opts.delayMs) {
      this.delayed.push({ ...job, delayMs: opts.delayMs });
      return;
    }
    this.processed.push(job);
    await processJob(this.engine, job);
  }

  async close(): Promise<void> {}
}

export async function processJob(engine: WorkflowEngine, job: WorkflowJob): Promise<void> {
  if (job.kind === "start") await engine.start(job.runId);
  else if (job.kind === "resume") await engine.resume(job.runId);
  else await engine.retry(job.runId);
}

export function startWorkflowWorker(opts: {
  redisUrl: string;
  engine: WorkflowEngine;
  concurrency: number;
  log: Logger;
  /** Diagnoses and records a failure, and schedules an automatic retry when waiting is the fix. */
  onFailure: (runId: string, err: unknown) => Promise<unknown>;
  /** Called before each job (e.g. to pick up model switches made in another process). */
  beforeJob?: () => Promise<void>;
}): Worker<WorkflowJob> {
  const { engine, log } = opts;
  const worker = new Worker<WorkflowJob>(
    WORKFLOW_QUEUE,
    async (job: Job<WorkflowJob>) => {
      const jlog = log.child({ jobId: job.id, kind: job.data.kind, runId: job.data.runId, attempt: job.attemptsMade + 1 });
      jlog.info("processing workflow job");
      try {
        await opts.beforeJob?.().catch((err: unknown) => jlog.warn({ err }, "beforeJob hook failed"));
        await processJob(engine, job.data);
      } catch (err) {
        const retrying = isTransient(err) && job.attemptsMade + 1 < ATTEMPTS;
        if (retrying) {
          jlog.warn({ err }, "transient failure, will retry");
          throw err;
        }
        await opts.onFailure(job.data.runId, err).catch(async (hookErr: unknown) => {
          jlog.error({ err: hookErr }, "failure handling failed; recording the raw error");
          await engine.markFailed(job.data.runId, err);
        });
        // Swallow: the failure is recorded on the run with its diagnosis; recovery or the CEO retries it.
      }
    },
    { connection: new Redis(opts.redisUrl, { maxRetriesPerRequest: null }), concurrency: opts.concurrency },
  );
  worker.on("error", (err) => log.error({ err }, "worker error"));
  return worker;
}
