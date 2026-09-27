import type { AgentRole } from "@vsos/shared";
import type { AppConfig } from "../config.js";
import type { Effort, ModelRef, ProviderName } from "./types.js";

export type ModelSlot = AgentRole | "web_research";

/**
 * Default allocation (from the product vision):
 *   Claude  → CTO, Dev, DevOps (coding, debugging, releases) and the Critic (strict evaluation); also runs live web search.
 *   OpenAI  → CPO, CDO (product logic, PRDs, UX reasoning).
 *   xAI     → Researcher, CMO (social/trend analysis, organic copy).
 * Every slot is overridable with MODEL_<ROLE>=provider:model.
 */
const DEFAULTS: Record<ModelSlot, ModelRef> = {
  researcher: { provider: "xai", model: "grok-4", effort: "high", maxOutputTokens: 32_000 },
  cpo: { provider: "openai", model: "gpt-5", effort: "high", maxOutputTokens: 32_000 },
  cdo: { provider: "openai", model: "gpt-5", effort: "high", maxOutputTokens: 32_000 },
  cto: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 48_000 },
  dev: { provider: "anthropic", model: "claude-sonnet-5", effort: "xhigh", maxOutputTokens: 64_000 },
  cmo: { provider: "xai", model: "grok-4", effort: "high", maxOutputTokens: 32_000 },
  critic: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 16_000 },
  devops: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 32_000 },
  web_research: { provider: "anthropic", model: "claude-sonnet-5", effort: "medium", maxOutputTokens: 16_000 },
};

const ENV_KEYS: Record<ModelSlot, keyof AppConfig> = {
  researcher: "MODEL_RESEARCHER",
  cpo: "MODEL_CPO",
  cdo: "MODEL_CDO",
  cto: "MODEL_CTO",
  dev: "MODEL_DEV",
  cmo: "MODEL_CMO",
  critic: "MODEL_CRITIC",
  devops: "MODEL_DEVOPS",
  web_research: "MODEL_WEB_RESEARCH",
};

const PROVIDERS: ProviderName[] = ["anthropic", "openai", "xai", "gemini", "cohere", "mock"];
const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** Parses `provider:model[:effort]`. */
export function parseModelSpec(spec: string, fallback: ModelRef): ModelRef {
  const [provider, model, effort] = spec.split(":");
  if (!provider || !model || !PROVIDERS.includes(provider as ProviderName)) {
    throw new Error(`Invalid model spec "${spec}" — expected provider:model[:effort]`);
  }
  if (effort && !EFFORTS.includes(effort as Effort)) throw new Error(`Invalid effort "${effort}" in "${spec}"`);
  return {
    provider: provider as ProviderName,
    model,
    effort: (effort as Effort | undefined) ?? fallback.effort,
    maxOutputTokens: fallback.maxOutputTokens,
  };
}

export class ModelRegistry {
  private readonly slots: Record<ModelSlot, ModelRef>;

  constructor(config: AppConfig) {
    const keyFor: Record<Exclude<ProviderName, "mock">, string | undefined> = {
      anthropic: config.ANTHROPIC_API_KEY,
      openai: config.OPENAI_API_KEY,
      xai: config.XAI_API_KEY,
      gemini: config.GEMINI_API_KEY,
      cohere: config.COHERE_API_KEY,
    };
    this.slots = {} as Record<ModelSlot, ModelRef>;
    for (const slot of Object.keys(DEFAULTS) as ModelSlot[]) {
      const override = config[ENV_KEYS[slot]] as string | undefined;
      let ref = override ? parseModelSpec(override, DEFAULTS[slot]) : DEFAULTS[slot];
      if (config.LLM_MODE === "mock") {
        ref = { ...ref, provider: "mock", model: "mock" };
      } else if (ref.provider !== "mock" && !keyFor[ref.provider]) {
        throw new Error(
          `Model for "${slot}" uses provider "${ref.provider}" but its API key is not set. ` +
            `Set the key or override with ${ENV_KEYS[slot]}=provider:model.`,
        );
      }
      this.slots[slot] = ref;
    }
  }

  get(slot: ModelSlot): ModelRef {
    return this.slots[slot];
  }

  all(): Record<ModelSlot, ModelRef> {
    return { ...this.slots };
  }
}
