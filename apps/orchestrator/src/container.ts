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
import { OllamaProvider } from "./llm/providers/ollama.js";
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
import { ConnectionService } from "./actions/connections.js";
import { ActionGateway } from "./actions/gateway.js";
import { KillSwitch } from "./actions/kill-switch.js";
import { PolicyService } from "./actions/policy.js";
import type { ToolRegistry } from "./actions/registry.js";
import { TrailService } from "./actions/trail.js";
import { Vault } from "./actions/vault.js";
import { buildToolRegistry } from "./integrations/index.js";
import { AssetStore } from "./services/assets.js";
import { ModelHealthService } from "./health/model-health.js";
import { RunRecovery } from "./health/recovery.js";
import { PreviewService } from "./preview/service.js";
import { RepoService } from "./repo/repo-service.js";

export interface ContainerOverrides {
  log?: Logger;
  queue?: "bull" | "inline";
  checkpointer?: BaseCheckpointSaver;
  embedder?: Embedder;
  /** Tests inject a registry with fake HTTP. */
  tools?: ToolRegistry;
  actionsMode?: "mock" | "live";
  fetchImpl?: typeof fetch;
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
    if (config.GEMINI_API_KEY) {
      const fallbacks = config.GEMINI_FALLBACK_MODELS.split(",").map((m) => m.trim()).filter(Boolean);
      providers.gemini = new GeminiProvider(config.GEMINI_API_KEY, fallbacks);
    }
    if (config.COHERE_API_KEY) providers.cohere = new CohereProvider(config.COHERE_API_KEY);
    if (config.OLLAMA_BASE_URL) providers.ollama = new OllamaProvider(config.OLLAMA_BASE_URL, config.OLLAMA_NUM_CTX);
  }

  const events = new EventBus(db, redis, log);
  const budget = new BudgetService(db, config.RUN_COST_LIMIT_USD);
  const models = new ModelRegistry(config);
  const prices = new PriceBook(config.MODEL_PRICING_JSON);
  const gateway = new ModelGateway(providers, prices, budget, db, events, log, models.fallback());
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

  // Action layer: every real-world effect goes through the gateway (guards, policy, approvals, audit trail).
  const vault = new Vault(config.VAULT_KEY);
  const connections = new ConnectionService(db, vault);
  const policies = new PolicyService(db);
  const killSwitch = new KillSwitch(db);
  const trail = new TrailService(db, events);
  const tools = overrides.tools ?? buildToolRegistry(config, overrides.fetchImpl);
  const assets = new AssetStore(db, config.ASSETS_DIR);
  const actions = new ActionGateway(db, tools, policies, connections, killSwitch, trail, store, events, log, { mode: overrides.actionsMode ?? config.ACTIONS_MODE }, assets);

  const githubToken = async (productId: string) => (await connections.resolve(tools.integration("github"), productId)).creds.token;
  const graph = buildWorkflowGraph({ db, store, executor, memory, budget, events, log, actions, fetchImpl: overrides.fetchImpl, githubToken }, checkpointer);
  const engine = new WorkflowEngine(graph, store, events, pool, log);

  let queue: WorkflowQueue;
  if ((overrides.queue ?? "bull") === "inline") {
    const inline = new InlineWorkflowQueue();
    inline.engine = engine;
    queue = inline;
  } else {
    queue = new BullWorkflowQueue(config.REDIS_URL);
  }
  const runs = new RunService(db, queue, budget, events, actions);

  // Studio self-healing: diagnosed failures with automatic recovery, and model health with verified switches.
  const recovery = new RunRecovery(db, engine, store, queue, log, pool);
  const modelHealth = new ModelHealthService(db, models, providers, events, log, {
    live: config.LLM_MODE === "live",
    geminiFallbacks: config.GEMINI_FALLBACK_MODELS.split(",").map((m) => m.trim()).filter(Boolean),
  });
  await modelHealth.loadOverrides().catch((err) => log.warn({ err }, "could not load model overrides"));

  // Venture workspace: the repository (verify / connect / create) and local playground previews.
  const repos = new RepoService(db, connections, tools, actions, trail, events, { actionsMode: overrides.actionsMode ?? config.ACTIONS_MODE, fetchImpl: overrides.fetchImpl });
  const previews = new PreviewService(db, connections, tools, killSwitch, events, log, { assetsDir: config.ASSETS_DIR, maxActive: config.PREVIEW_MAX_ACTIVE, maxPerProduct: 2, memory: config.PREVIEW_MEMORY, cpus: config.PREVIEW_CPUS, fetchImpl: overrides.fetchImpl });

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
    vault,
    connections,
    policies,
    killSwitch,
    trail,
    tools,
    actions,
    assets,
    recovery,
    modelHealth,
    repos,
    previews,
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
