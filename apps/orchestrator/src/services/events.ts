import type { Redis } from "ioredis";
import type { AgentRole } from "@vsos/shared";
import { agentEvents, type Database } from "@vsos/db";
import type { Logger } from "../logger.js";

export const EVENTS_CHANNEL = "vsos:events";

export interface AgentEventInput {
  productId: string | null;
  runId?: string | null;
  taskId?: string | null;
  agentRole?: AgentRole | null;
  /** Dotted event type, e.g. `task.started`, `critic.failed`, `approval.requested`, `llm.call`. */
  type: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface PublishedEvent extends AgentEventInput {
  id: number;
  createdAt: string;
}

/**
 * Durable activity log (Postgres) + real-time fan-out (Redis pub/sub → SSE).
 * Publishing never throws: observability must not break a workflow.
 */
export class EventBus {
  constructor(
    private readonly db: Database,
    private readonly redis: Redis,
    private readonly log: Logger,
  ) {}

  async emit(event: AgentEventInput): Promise<void> {
    try {
      const [row] = await this.db
        .insert(agentEvents)
        .values({
          productId: event.productId,
          runId: event.runId ?? null,
          taskId: event.taskId ?? null,
          agentRole: event.agentRole ?? null,
          type: event.type,
          message: event.message,
          data: event.data ?? {},
        })
        .returning({ id: agentEvents.id, createdAt: agentEvents.createdAt });
      const published: PublishedEvent = { ...event, id: row!.id, createdAt: row!.createdAt.toISOString() };
      await this.redis.publish(EVENTS_CHANNEL, JSON.stringify(published));
    } catch (err) {
      this.log.warn({ err, event: event.type }, "failed to emit event");
    }
  }

  /**
   * Ephemeral live status ("still writing part 3 of 5, 4,100 tokens so far"): published to the live stream only,
   * never stored, so a long model call can report progress every second without filling the activity log.
   */
  async pulse(event: Omit<AgentEventInput, "type"> & { data: LivePulse }): Promise<void> {
    try {
      const published: PublishedEvent = { ...event, type: "run.pulse", id: 0, createdAt: new Date().toISOString() };
      await this.redis.publish(EVENTS_CHANNEL, JSON.stringify(published));
    } catch {
      // Live status is best-effort.
    }
  }
}

export interface LivePulse {
  phase: "waiting" | "writing" | "done";
  /** What is being produced, e.g. "Writing part 3 of 5 (apis, eventFlows)". */
  label: string;
  step: import("../llm/types.js").LiveStep | null;
  model: string;
  startedAt: string;
  /** Characters of answer / reasoning received so far (streamed providers). */
  answerChars: number;
  thinkingChars: number;
}
