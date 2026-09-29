import type { z } from "zod";
import type { AgentRole } from "@vsos/shared";

export type ProviderName = "anthropic" | "openai" | "xai" | "gemini" | "cohere" | "mock";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelRef {
  provider: ProviderName;
  model: string;
  /** Reasoning depth. Mapped to each provider's native control where one exists. */
  effort: Effort;
  maxOutputTokens: number;
}

/** Who is spending: every call is attributed for cost tracking, budget checks and the activity feed. */
export interface CallAttribution {
  productId: string | null;
  runId: string | null;
  taskId: string | null;
  agentRole: AgentRole | null;
  purpose: "agent" | "critic" | "research" | "distill" | "embed" | "intake";
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearchRequests: number;
}

export interface StructuredRequest<T> {
  model: ModelRef;
  /** Stable per agent — cached by providers that support prompt caching. Never put volatile data here. */
  system: string;
  /** Volatile, per-task context. */
  user: string;
  schema: z.ZodType<T>;
  schemaName: string;
  attribution: CallAttribution;
  /** Deterministic output used by the mock provider (tests and offline mode). */
  mock: () => T;
  signal?: AbortSignal;
}

export interface ProviderStructuredResult {
  /** Raw JSON text returned by the model (validated by the gateway, not the provider). */
  text: string;
  usage: TokenUsage;
  model: string;
  stopReason: string | null;
}

export interface WebResearchRequest {
  model: ModelRef;
  query: string;
  instructions: string;
  maxSearches: number;
  attribution: CallAttribution;
  mock: () => WebResearchResult;
  signal?: AbortSignal;
}

export interface WebSource {
  url: string;
  title: string | null;
  quote: string;
}

export interface WebResearchResult {
  dossier: string;
  sources: WebSource[];
}

export interface ProviderWebResearchResult extends WebResearchResult {
  usage: TokenUsage;
  model: string;
}

export interface LlmProvider {
  readonly name: ProviderName;
  generateStructured(req: {
    model: ModelRef;
    system: string;
    user: string;
    jsonSchema: Record<string, unknown>;
    schemaName: string;
    zodSchema: z.ZodType<unknown>;
    signal?: AbortSignal;
    mock?: () => unknown;
  }): Promise<ProviderStructuredResult>;
  webResearch?(req: WebResearchRequest): Promise<ProviderWebResearchResult>;
  /**
   * One tiny request to `model` with no retries and no fallback, so the health check sees the model's real state.
   * Throws the provider error. Providers without it are probed with a minimal structured request.
   */
  probe?(model: string): Promise<void>;
}

export const emptyUsage = (): TokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearchRequests: 0,
});
