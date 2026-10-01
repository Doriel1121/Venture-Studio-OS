import { z } from "zod";
import type { ModelRef, TokenUsage } from "./types.js";

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  /** Defaults: cache reads 10% of input, cache writes 125% of input. */
  cacheReadPerMTok?: number;
  cacheWritePerMTok?: number;
  webSearchPer1k?: number;
}

/**
 * USD list prices. Anthropic prices are current first-party rates. OpenAI and xAI prices are
 * defaults to verify against the providers' pricing pages; override any entry with MODEL_PRICING_JSON.
 */
const DEFAULT_PRICES: Record<string, ModelPrice> = {
  "anthropic:claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10, webSearchPer1k: 10 },
  "anthropic:claude-opus-5": { inputPerMTok: 5, outputPerMTok: 25, webSearchPer1k: 10 },
  "anthropic:claude-haiku-4-5": { inputPerMTok: 1, outputPerMTok: 5, webSearchPer1k: 10 },
  "openai:gpt-5": { inputPerMTok: 1.25, outputPerMTok: 10, cacheReadPerMTok: 0.125 },
  "openai:text-embedding-3-small": { inputPerMTok: 0.02, outputPerMTok: 0 },
  "xai:grok-4": { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.75 },
  // Gemini Developer API paid tier, prompts ≤ 200k. Grounding is $35 / 1,000 prompts after the free daily allowance.
  "gemini:gemini-2.5-pro": { inputPerMTok: 1.25, outputPerMTok: 10, cacheReadPerMTok: 0.125, webSearchPer1k: 35 },
  "gemini:gemini-2.5-flash": { inputPerMTok: 0.3, outputPerMTok: 2.5, cacheReadPerMTok: 0.03, webSearchPer1k: 35 },
  // Gemini 3.x estimates (paid tier); the free tier bills nothing. Verify on ai.google.dev/pricing and override if they differ.
  "gemini:gemini-3.1-pro-preview": { inputPerMTok: 2, outputPerMTok: 12, cacheReadPerMTok: 0.2, webSearchPer1k: 14 },
  "gemini:gemini-3.8-flash": { inputPerMTok: 0.5, outputPerMTok: 3, cacheReadPerMTok: 0.05, webSearchPer1k: 14 },
  "gemini:gemini-3.7-flash": { inputPerMTok: 0.5, outputPerMTok: 3, cacheReadPerMTok: 0.05, webSearchPer1k: 14 },
  "gemini:gemini-embedding-001": { inputPerMTok: 0.15, outputPerMTok: 0 },
  // Command A+ matches Command A's published $2.50 / $10 rate on third-party hosts; override with MODEL_PRICING_JSON if Cohere invoices differ.
  "cohere:command-a-plus-05-2026": { inputPerMTok: 2.5, outputPerMTok: 10 },
  "cohere:command-a-03-2025": { inputPerMTok: 2.5, outputPerMTok: 10 },
  "cohere:embed-v4.0": { inputPerMTok: 0.12, outputPerMTok: 0 },
  "mock:mock": { inputPerMTok: 0, outputPerMTok: 0 },
};

const PriceOverrideSchema = z.record(
  z.string(),
  z.object({
    inputPerMTok: z.number().nonnegative(),
    outputPerMTok: z.number().nonnegative(),
    cacheReadPerMTok: z.number().nonnegative().optional(),
    cacheWritePerMTok: z.number().nonnegative().optional(),
    webSearchPer1k: z.number().nonnegative().optional(),
  }),
);

export class PriceBook {
  private readonly prices: Record<string, ModelPrice>;

  constructor(overridesJson?: string) {
    const overrides = overridesJson ? PriceOverrideSchema.parse(JSON.parse(overridesJson)) : {};
    this.prices = { ...DEFAULT_PRICES, ...overrides };
  }

  has(model: Pick<ModelRef, "provider" | "model">): boolean {
    return `${model.provider}:${model.model}` in this.prices || model.provider === "mock" || model.provider === "ollama";
  }

  /** Returns cost in USD. Unknown models cost 0 — callers should warn (see ModelGateway). */
  cost(model: Pick<ModelRef, "provider" | "model">, usage: TokenUsage): number {
    const p = this.prices[`${model.provider}:${model.model}`];
    if (!p) return 0;
    const cacheRead = p.cacheReadPerMTok ?? p.inputPerMTok * 0.1;
    const cacheWrite = p.cacheWritePerMTok ?? p.inputPerMTok * 1.25;
    const total =
      (usage.inputTokens * p.inputPerMTok +
        usage.outputTokens * p.outputPerMTok +
        usage.cacheReadTokens * cacheRead +
        usage.cacheWriteTokens * cacheWrite) /
        1_000_000 +
      (usage.webSearchRequests * (p.webSearchPer1k ?? 0)) / 1000;
    return Math.round(total * 1_000_000) / 1_000_000;
  }

  /** Conservative pre-flight estimate used by the budget guard. */
  estimate(model: ModelRef, inputChars: number): number {
    return this.cost(model, {
      inputTokens: Math.ceil(inputChars / 3.5),
      outputTokens: Math.ceil(model.maxOutputTokens * 0.5),
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      webSearchRequests: 0,
    });
  }
}
