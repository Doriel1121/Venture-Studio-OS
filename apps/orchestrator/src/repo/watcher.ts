import { eq, isNotNull } from "drizzle-orm";
import { products } from "@vsos/db";
import type { Container } from "../container.js";
import { dispatchPendingRevisions } from "./dispatch.js";
import { syncProductHead } from "./sync-head.js";
import { cleanupPreviewDatabases } from "./cloud-cleanup.js";

type WatchDeps = Pick<Container, "db" | "pool" | "runs" | "events" | "log" | "connections" | "tools">;

/** Read one venture's repository tip, record a move, then dispatch whatever is waiting (including revisions deferred behind a finished mission). */
export async function syncVenture(c: WatchDeps, productId: string, fetchImpl?: typeof fetch): Promise<void> {
  const [product] = await c.db
    .select({ id: products.id, repoUrl: products.repoUrl, headSha: products.headSha })
    .from(products)
    .where(eq(products.id, productId));
  if (!product) return;
  if (product.repoUrl) {
    const github = await c.connections.resolve(c.tools.integration("github"), product.id).catch(() => null);
    await syncProductHead({ db: c.db, runs: c.runs, events: c.events, log: c.log, fetchImpl }, product, github?.creds.token);
    // Preview databases of pull requests closed while no webhook could reach us.
    await cleanupPreviewDatabases(c, product.id, { fetchImpl }).catch((err) => c.log.warn({ err, productId }, "preview database cleanup failed"));
  }
  await dispatchPendingRevisions({ db: c.db, runs: c.runs, events: c.events }, product.id);
}

/**
 * Polls every venture with a repository. GitHub cannot deliver webhooks to a laptop, so this is how local installs
 * notice pushes; with webhooks configured it is the safety net that also retries revisions deferred behind a mission.
 * One tick at a time across all processes (advisory lock).
 */
export class RepoWatcher {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly c: WatchDeps,
    private readonly intervalMs: number,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  start(firstDelayMs = 15_000): void {
    if (this.intervalMs <= 0) return;
    const schedule = (delay: number) => {
      if (this.stopped) return;
      this.timer = setTimeout(() => {
        void this.tick()
          .catch((err) => this.c.log.error({ err }, "repository watch tick failed"))
          .finally(() => schedule(this.intervalMs));
      }, delay);
      this.timer.unref?.();
    };
    schedule(firstDelayMs);
    this.c.log.info({ intervalSec: this.intervalMs / 1000 }, "repository watcher started");
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const client = await this.c.pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext('repo-watcher')) AS locked");
      if (!rows[0]?.locked) return;
      try {
        const ventures = await this.c.db.select({ id: products.id }).from(products).where(isNotNull(products.repoUrl));
        for (const v of ventures) {
          if (this.stopped) break;
          await syncVenture(this.c, v.id, this.fetchImpl).catch((err) => this.c.log.warn({ err, productId: v.id }, "venture repository sync failed"));
        }
      } finally {
        await client.query("SELECT pg_advisory_unlock(hashtext('repo-watcher'))");
      }
    } finally {
      client.release();
      this.busy = false;
    }
  }
}
