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
}
