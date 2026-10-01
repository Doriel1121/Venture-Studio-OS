import type { AgentRole } from "@vsos/shared";
import type { AppConfig } from "../config.js";
import type { Effort, ModelRef, ProviderName } from "./types.js";

export type ModelSlot = AgentRole | "web_research";

/**
 * Default allocation (from the product vision):
 *   Claude  → CTO, Dev, DevOps (coding, debugging, releases), the Analyst (reading diffs) and the Critic (strict evaluation); also runs live web search.
 *   OpenAI  → CPO, CDO (product logic, PRDs, UX reasoning).
 *   xAI     → Researcher, CMO (social/trend analysis, organic copy).
 * Every slot is overridable with MODEL_<ROLE>=provider:model.
 */
// Output limits: artifacts are large structured JSON (a design spec for a small app is ~35k tokens with every UI string),
// so the artifact-writing roles get 64k, which every configured provider accepts. Unused headroom costs nothing.
const DEFAULTS: Record<ModelSlot, ModelRef> = {
  researcher: { provider: "xai", model: "grok-4", effort: "high", maxOutputTokens: 64_000 },
  cpo: { provider: "openai", model: "gpt-5", effort: "high", maxOutputTokens: 64_000 },
  cdo: { provider: "openai", model: "gpt-5", effort: "high", maxOutputTokens: 64_000 },
  cto: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 64_000 },
  dev: { provider: "anthropic", model: "claude-sonnet-5", effort: "xhigh", maxOutputTokens: 64_000 },
  cmo: { provider: "xai", model: "grok-4", effort: "high", maxOutputTokens: 64_000 },
  critic: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 16_000 },
  devops: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 64_000 },
  // Large ranges (100+ files) produce long analyses; Gemini also counts thinking tokens against this limit.
  analyst: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 64_000 },
  sre: { provider: "anthropic", model: "claude-sonnet-5", effort: "high", maxOutputTokens: 64_000 },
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
  analyst: "MODEL_ANALYST",
  sre: "MODEL_SRE",
  web_research: "MODEL_WEB_RESEARCH",
};

const PROVIDERS: ProviderName[] = ["anthropic", "openai", "xai", "gemini", "cohere", "ollama", "mock"];
const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** Splits `provider:model[:effort]`; the model may itself contain colons (Ollama tags such as qwen2.5:7b). */
export function splitModelSpec(spec: string): { provider: string; model: string; effort: string | undefined } {
  const parts = spec.trim().split(":");
  const last = parts.length > 2 ? parts[parts.length - 1]! : undefined;
  const effort = last && EFFORTS.includes(last as Effort) ? last : undefined;
  return { provider: parts[0] ?? "", model: parts.slice(1, effort ? -1 : undefined).join(":"), effort };
}

/** Parses `provider:model[:effort]`. */
export function parseModelSpec(spec: string, fallback: ModelRef): ModelRef {
  const { provider, model, effort } = splitModelSpec(spec);
  if (!provider || !model || !PROVIDERS.includes(provider as ProviderName)) {
    throw new Error(`Invalid model spec "${spec}" — expected provider:model[:effort]`);
  }
  // Only Ollama tags contain colons; elsewhere a third part must be a valid effort (catches typos like ":hihg").
  if (!effort && provider !== "ollama" && model.includes(":")) throw new Error(`Invalid effort "${model.split(":").pop()}" in "${spec}"`);
  return {
    provider: provider as ProviderName,
    model,
    effort: (effort as Effort | undefined) ?? fallback.effort,
    maxOutputTokens: fallback.maxOutputTokens,
  };
}

export type ModelSource = "default" | "env" | "override";

export class ModelRegistry {
  private readonly slots: Record<ModelSlot, ModelRef>;
  /** What .env / defaults configured, before runtime overrides. */
  private readonly base: Record<ModelSlot, ModelRef>;
  private readonly baseSource: Record<ModelSlot, ModelSource>;
  private sources: Record<ModelSlot, ModelSource>;
  private readonly keyFor: Record<Exclude<ProviderName, "mock">, string | undefined>;
  private readonly mockMode: boolean;

  constructor(config: AppConfig) {
    this.keyFor = {
      anthropic: config.ANTHROPIC_API_KEY,
      openai: config.OPENAI_API_KEY,
      xai: config.XAI_API_KEY,
      gemini: config.GEMINI_API_KEY,
      cohere: config.COHERE_API_KEY,
      ollama: config.OLLAMA_BASE_URL,
    };
    this.mockMode = config.LLM_MODE === "mock";
    this.slots = {} as Record<ModelSlot, ModelRef>;
    this.baseSource = {} as Record<ModelSlot, ModelSource>;
    for (const slot of Object.keys(DEFAULTS) as ModelSlot[]) {
      const override = config[ENV_KEYS[slot]] as string | undefined;
      let ref = override ? parseModelSpec(override, DEFAULTS[slot]) : DEFAULTS[slot];
      if (this.mockMode) {
        ref = { ...ref, provider: "mock", model: "mock" };
      } else if (ref.provider !== "mock" && !this.keyFor[ref.provider]) {
        throw new Error(
          `Model for "${slot}" uses provider "${ref.provider}" but its API key is not set. ` +
            `Set the key or override with ${ENV_KEYS[slot]}=provider:model.`,
        );
      }
      this.slots[slot] = ref;
      this.baseSource[slot] = override ? "env" : "default";
    }
    this.base = { ...this.slots };
    this.sources = { ...this.baseSource };
    if (config.MODEL_FALLBACK && !this.mockMode) {
      const ref = parseModelSpec(config.MODEL_FALLBACK, { provider: "mock", model: "mock", effort: "medium", maxOutputTokens: 16_000 });
      if (!this.keyFor[ref.provider as Exclude<ProviderName, "mock">]) throw new Error(`MODEL_FALLBACK uses provider "${ref.provider}" but it is not configured (API key or OLLAMA_BASE_URL).`);
      this.fallbackRef = ref;
    }
  }

  private fallbackRef: ModelRef | null = null;

  /** The model used when a role's own model is out of quota, rate limited or overloaded (MODEL_FALLBACK), or null. */
  fallback(): ModelRef | null {
    return this.fallbackRef;
  }

  get(slot: ModelSlot): ModelRef {
    return this.slots[slot];
  }

  all(): Record<ModelSlot, ModelRef> {
    return { ...this.slots };
  }

  static slots(): ModelSlot[] {
    return Object.keys(DEFAULTS) as ModelSlot[];
  }

  envKey(slot: ModelSlot): string {
    return ENV_KEYS[slot];
  }

  hasKey(provider: ProviderName): boolean {
    return provider === "mock" || !!this.keyFor[provider];
  }

  /** Parses a spec for a slot, keeping the slot's configured effort and output limit when the spec omits them. */
  resolve(slot: ModelSlot, spec: string): ModelRef {
    const ref = parseModelSpec(spec, this.base[slot]);
    return splitModelSpec(spec).effort ? ref : { ...ref, effort: this.base[slot].effort };
  }

  /**
   * Runtime model switches (stored in the database by the health service), applied over .env. Slots missing from
   * `overrides` return to their configured model. Invalid entries are skipped and reported. Ignored in mock mode.
   */
  applyOverrides(overrides: Partial<Record<string, string>>): string[] {
    const errors: string[] = [];
    const next = { ...this.base };
    const sources = { ...this.baseSource };
    if (!this.mockMode) {
      for (const [slot, spec] of Object.entries(overrides)) {
        if (!spec || !(slot in DEFAULTS)) continue;
        try {
          const ref = this.resolve(slot as ModelSlot, spec);
          if (!this.hasKey(ref.provider)) throw new Error(`no API key for ${ref.provider}`);
          next[slot as ModelSlot] = ref;
          sources[slot as ModelSlot] = "override";
        } catch (err) {
          errors.push(`${slot}: ${(err as Error).message}`);
        }
      }
    }
    Object.assign(this.slots, next);
    this.sources = sources;
    return errors;
  }

  describe(): Array<{ slot: ModelSlot; provider: ProviderName; model: string; effort: Effort; source: ModelSource; configured: string; envKey: string }> {
    return ModelRegistry.slots().map((slot) => ({
      slot,
      provider: this.slots[slot].provider,
      model: this.slots[slot].model,
      effort: this.slots[slot].effort,
      source: this.sources[slot],
      configured: `${this.base[slot].provider}:${this.base[slot].model}`,
      envKey: ENV_KEYS[slot],
    }));
  }
}
