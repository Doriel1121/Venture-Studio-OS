import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Redis } from "ioredis";
import { createDb } from "@vsos/db";
import { AgentExecutor } from "./agents/executor.js";
import type { AppConfig } from "./config.js";
import { buildWorkflowGraph } from "./graph/build-graph.js";
import { WorkflowEngine } from "./graph/engine.js";
import { HashingEmbedder, OpenAIEmbedder, type Embedder } from "./llm/embeddings.js";
import { ModelGateway } from "./llm/gateway.js";
import { ModelRegistry } from "./llm/model-registry.js";
import { PriceBook } from "./llm/pricing.js";
import { AnthropicProvider } from "./llm/providers/anthropic.js";
import { MockProvider } from "./llm/providers/mock.js";
import { OpenAICompatibleProvider } from "./llm/providers/openai-compatible.js";
import type { LlmProvider, ProviderName } from "./llm/types.js";
import { createLogger, type Logger } from "./logger.js";
import { MemoryService } from "./memory/memory-service.js";
import { BullWorkflowQueue, InlineWorkflowQueue, type WorkflowQueue } from "./queue/queue.js";
import { BudgetService } from "./services/budget.js";
import { EventBus } from "./services/events.js";
import { RunService } from "./services/run-service.js";
import { WorkflowStore } from "./services/workflow-store.js";

export interface ContainerOverrides {
  log?: Logger;
  queue?: "bull" | "inline";
  checkpointer?: BaseCheckpointSaver;
  embedder?: Embedder;
}

export type Container = Awaited<ReturnType<typeof createContainer>>;

export async function createContainer(config: AppConfig, overrides: ContainerOverrides = {}) {
  const log = overrides.log ?? createLogger(config.LOG_LEVEL);
  const { db, pool } = createDb(config.DATABASE_URL, { max: 20 });
  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

  const mock = new MockProvider();
  const providers: Partial<Record<ProviderName, LlmProvider>> = { mock };
  if (config.LLM_MODE === "live") {
    if (config.ANTHROPIC_API_KEY) providers.anthropic = new AnthropicProvider(config.ANTHROPIC_API_KEY);
    if (config.OPENAI_API_KEY) providers.openai = new OpenAICompatibleProvider("openai", config.OPENAI_API_KEY);
    if (config.XAI_API_KEY) providers.xai = new OpenAICompatibleProvider("xai", config.XAI_API_KEY, config.XAI_BASE_URL);
  }
  const embedder =
    overrides.embedder ??
    (config.LLM_MODE === "live" && config.OPENAI_API_KEY ? new OpenAIEmbedder(config.OPENAI_API_KEY, config.EMBEDDING_MODEL) : new HashingEmbedder());

  const events = new EventBus(db, redis, log);
  const budget = new BudgetService(db, config.RUN_COST_LIMIT_USD);
  const models = new ModelRegistry(config);
  const gateway = new ModelGateway(providers, new PriceBook(config.MODEL_PRICING_JSON), budget, db, events, log);
  const memory = new MemoryService(db, embedder, log);
  const store = new WorkflowStore(db);
  const executor = new AgentExecutor(gateway, models, {
    webResearchEnabled: config.WEB_RESEARCH_ENABLED,
    maxSearches: config.WEB_RESEARCH_MAX_SEARCHES,
  });

  let checkpointer = overrides.checkpointer;
  if (!checkpointer) {
    await pool.query("CREATE SCHEMA IF NOT EXISTS langgraph");
    const saver = new PostgresSaver(pool, undefined, { schema: "langgraph" });
    await saver.setup();
    checkpointer = saver;
  }

  const graph = buildWorkflowGraph({ db, store, executor, memory, budget, events, log }, checkpointer);
  const engine = new WorkflowEngine(graph, store, events, pool, log);

  let queue: WorkflowQueue;
  if ((overrides.queue ?? "bull") === "inline") {
    const inline = new InlineWorkflowQueue();
    inline.engine = engine;
    queue = inline;
  } else {
    queue = new BullWorkflowQueue(config.REDIS_URL);
  }
  const runs = new RunService(db, queue, budget, events);

  return {
    config,
    log,
    db,
    pool,
    redis,
    mock,
    embedder,
    events,
    budget,
    models,
    gateway,
    memory,
    store,
    executor,
    graph,
    engine,
    queue,
    runs,
    async close() {
      await queue.close();
      await Promise.allSettled([redis.quit(), pool.end()]);
    },
  };
}
