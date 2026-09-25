import type { Redis } from "ioredis";
import { EVENTS_CHANNEL, type PublishedEvent } from "../services/events.js";
import type { Logger } from "../logger.js";

type Listener = (event: PublishedEvent) => void;

/** One Redis subscription per API process, fanned out in memory to every connected SSE client. */
export class EventHub {
  private readonly listeners = new Set<Listener>();
  private subscriber?: Redis;

  constructor(
    private readonly redis: Redis,
    private readonly log: Logger,
  ) {}

  async start(): Promise<void> {
    this.subscriber = this.redis.duplicate();
    await this.subscriber.subscribe(EVENTS_CHANNEL);
    this.subscriber.on("message", (_channel, raw) => {
      let event: PublishedEvent;
      try {
        event = JSON.parse(raw) as PublishedEvent;
      } catch {
        return;
      }
      for (const l of this.listeners) {
        try {
          l(event);
        } catch (err) {
          this.log.warn({ err }, "event listener failed");
        }
      }
    });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async stop(): Promise<void> {
    this.listeners.clear();
    await this.subscriber?.quit();
  }
}
