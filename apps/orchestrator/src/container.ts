import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Redis } from "ioredis";
import { createDb } from "@vsos/db";
import { AgentExecutor } from "./agents/executor.js";
import type { AppConfig } from "./config.js";
import { buildWorkflowGraph } from "./graph/build-graph.js";
import { WorkflowEngine } from "./graph/engine.js";
import { CohereEmbedder, GeminiEmbedder, HashingEmbedder, MeteredEmbedder, OpenAIEmbedder, type Embedder } from "./llm/embeddings.js";
import { ModelGateway } from "./llm/gateway.js";
import { ModelRegistry } from "./llm/model-registry.js";
import { PriceBook } from "./llm/pricing.js";
import { AnthropicProvider } from "./llm/providers/anthropic.js";
import { CohereProvider } from "./llm/providers/cohere.js";
import { GeminiProvider } from "./llm/providers/gemini.js";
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
    if (config.GEMINI_API_KEY) providers.gemini = new GeminiProvider(config.GEMINI_API_KEY);
    if (config.COHERE_API_KEY) providers.cohere = new CohereProvider(config.COHERE_API_KEY);
  }

  const events = new EventBus(db, redis, log);
  const budget = new BudgetService(db, config.RUN_COST_LIMIT_USD);
  const models = new ModelRegistry(config);
  const prices = new PriceBook(config.MODEL_PRICING_JSON);
  const gateway = new ModelGateway(providers, prices, budget, db, events, log);
  const embedder = overrides.embedder ?? createEmbedder(config, gateway, prices, budget);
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

function createEmbedder(config: AppConfig, gateway: ModelGateway, prices: PriceBook, budget: BudgetService): Embedder {
  if (config.LLM_MODE !== "live") return new HashingEmbedder();
  const model = config.EMBEDDING_MODEL;
  const metered = (inner: ConstructorParameters<typeof MeteredEmbedder>[0]) => new MeteredEmbedder(inner, gateway, prices, budget);
  if (model.startsWith("gemini-")) {
    if (!config.GEMINI_API_KEY) throw new Error(`EMBEDDING_MODEL=${model} requires GEMINI_API_KEY`);
    return metered(new GeminiEmbedder(config.GEMINI_API_KEY, model));
  }
  if (model.startsWith("embed-")) {
    if (!config.COHERE_API_KEY) throw new Error(`EMBEDDING_MODEL=${model} requires COHERE_API_KEY`);
    return metered(new CohereEmbedder(config.COHERE_API_KEY, model));
  }
  if (!config.OPENAI_API_KEY) {
    throw new Error(`EMBEDDING_MODEL=${model} requires OPENAI_API_KEY, or set EMBEDDING_MODEL to a Gemini or Cohere embedding model`);
  }
  return metered(new OpenAIEmbedder(config.OPENAI_API_KEY, model));
}
