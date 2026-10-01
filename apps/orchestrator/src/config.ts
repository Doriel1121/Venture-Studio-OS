import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  ORCHESTRATOR_PORT: z.coerce.number().int().positive().default(4100),
  /** Which parts of the service this process runs. Scale workers horizontally with PROCESS_ROLE=worker. */
  PROCESS_ROLE: z.enum(["all", "api", "worker"]).default("all"),
  /** When set, every API request must send `x-api-key`. Strongly recommended outside local dev. */
  ORCHESTRATOR_API_KEY: z.string().min(16).optional(),
  CORS_ORIGINS: z.string().default("http://localhost:3100"),

  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),

  /** `mock` runs the whole system offline with deterministic fixtures; `live` calls real providers. */
  LLM_MODE: z.enum(["mock", "live"]).default("mock"),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  XAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  COHERE_API_KEY: z.string().optional(),
  XAI_BASE_URL: z.string().url().default("https://api.x.ai/v1"),
  /** A local Ollama server (no quota, no cost), e.g. http://127.0.0.1:11434. Enables MODEL_*=ollama:<model>. */
  OLLAMA_BASE_URL: z.string().url().optional(),
  /** Context window for local models (prompt + answer). Larger needs more GPU memory. */
  OLLAMA_NUM_CTX: z.coerce.number().int().min(4096).max(131_072).default(24_576),
  /** Used for any role whose model is out of quota, rate limited or overloaded, e.g. ollama:qwen2.5:7b. Empty disables. */
  MODEL_FALLBACK: z.string().optional(),

  /** Per-role model overrides, format `provider:model`, e.g. MODEL_CPO=openai:gpt-5 */
  MODEL_RESEARCHER: z.string().optional(),
  MODEL_CPO: z.string().optional(),
  MODEL_CDO: z.string().optional(),
  MODEL_CTO: z.string().optional(),
  MODEL_DEV: z.string().optional(),
  MODEL_CMO: z.string().optional(),
  MODEL_CRITIC: z.string().optional(),
  MODEL_DEVOPS: z.string().optional(),
  MODEL_ANALYST: z.string().optional(),
  MODEL_SRE: z.string().optional(),
  /** How often worker processes check that every configured model still answers (minutes). Each check spends one request per model, which matters on free tiers. 0 disables. */
  MODEL_HEALTH_INTERVAL_MIN: z.coerce.number().int().min(0).default(1440),
  /** Gemini models tried in order when the requested one stays overloaded, out of quota or retired. Empty disables. */
  GEMINI_FALLBACK_MODELS: z.string().default("gemini-3.7-flash,gemini-2.5-flash"),
  MODEL_WEB_RESEARCH: z.string().optional(),
  EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  /** JSON map overriding/adding prices: {"openai:gpt-5":{"inputPerMTok":1.25,"outputPerMTok":10}} */
  MODEL_PRICING_JSON: z.string().optional(),

  /** Live web research for the Researcher and CMO (Claude server-side web search). */
  WEB_RESEARCH_ENABLED: bool.default(true),
  WEB_RESEARCH_MAX_SEARCHES: z.coerce.number().int().positive().default(12),

  /** Hard cap for a single run, independent of the product's monthly budget. */
  RUN_COST_LIMIT_USD: z.coerce.number().positive().default(25),

  // ─── Action layer (real-world effects) ─────────────────────────────────────
  /** `mock` (default): every action is simulated and labelled. `live`: connected integrations really execute. */
  ACTIONS_MODE: z.enum(["mock", "live"]).default("mock"),
  /** 32 bytes, base64. Encrypts integration credentials at rest. Generate: pnpm --filter @vsos/orchestrator vault:keygen */
  VAULT_KEY: z.string().optional(),
  /** Secrets that verify inbound webhooks (requests without a valid signature are rejected). */
  GITHUB_WEBHOOK_SECRET: z.string().min(16).optional(),
  SENTRY_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** Docker sandbox for running agent code. */
  SANDBOX_ENABLED: bool.default(true),
  SANDBOX_IMAGE: z.string().default("node:22-bookworm-slim"),
  /** Image with browser system dependencies for Playwright E2E runs (the matching browser is installed per run). */
  PLAYWRIGHT_IMAGE: z.string().default("mcr.microsoft.com/playwright:v1.55.0-noble"),
  /** Where binary assets (UI recordings, screenshots, reports) are stored. Relative paths resolve from the repo root. */
  ASSETS_DIR: z.string().default("data/assets"),
  /** How often worker processes poll product repositories for pushes (seconds). 0 disables the watcher. */
  REPO_WATCH_INTERVAL_SEC: z.coerce.number().int().min(0).default(300),
  /** Local playground previews: how many can run at once (all ventures), and each one's container limits. */
  PREVIEW_MAX_ACTIVE: z.coerce.number().int().min(1).max(10).default(3),
  PREVIEW_MEMORY: z.string().regex(/^\d+[mg]$/).default("2g"),
  PREVIEW_CPUS: z.string().regex(/^\d+(\.\d+)?$/).default("2"),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Treat empty strings (common in .env files) as unset.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration (see .env.example):\n${issues}`);
  }
  const config = parsed.data;
  const hasProviderKey = Boolean(
    config.ANTHROPIC_API_KEY || config.OPENAI_API_KEY || config.XAI_API_KEY || config.GEMINI_API_KEY || config.COHERE_API_KEY || config.OLLAMA_BASE_URL,
  );
  if (config.LLM_MODE === "live" && !hasProviderKey) {
    throw new Error("LLM_MODE=live requires at least one provider API key");
  }
  return config;
}
