import type { Worker } from "bullmq";
import { buildServer } from "./api/server.js";
import { loadConfig } from "./config.js";
import { createContainer } from "./container.js";
import { startWorkflowWorker } from "./queue/queue.js";

const config = loadConfig();
const c = await createContainer(config);
const log = c.log;

log.info({ llmMode: config.LLM_MODE, role: config.PROCESS_ROLE, models: c.models.all() }, "starting orchestrator");
if (config.LLM_MODE === "mock") log.warn("LLM_MODE=mock — agents return fixture outputs; set LLM_MODE=live with API keys for real work");

// Bring memory embeddings up to date (seed data, CEO notes, or a changed embedding model).
await c.memory.backfillEmbeddings().catch((err) => log.error({ err }, "embedding backfill failed"));

let worker: Worker | undefined;
if (config.PROCESS_ROLE !== "api") {
  worker = startWorkflowWorker({ redisUrl: config.REDIS_URL, engine: c.engine, concurrency: config.WORKER_CONCURRENCY, log });
  log.info({ concurrency: config.WORKER_CONCURRENCY }, "workflow worker started");
}

const app = config.PROCESS_ROLE !== "worker" ? await buildServer(c) : undefined;
if (app) await app.listen({ port: config.ORCHESTRATOR_PORT, host: "0.0.0.0" });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, "shutting down");
  // Stop taking work first; in-flight graph steps are checkpointed and resume on another worker.
  await Promise.allSettled([worker?.close(), app?.close()]);
  await c.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
