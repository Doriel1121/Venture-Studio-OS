import type { z } from "zod";
import type { AgentRole } from "@vsos/shared";

export type ProviderName = "anthropic" | "openai" | "xai" | "gemini" | "cohere" | "ollama" | "mock";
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
  /** Shown in the run's live status while this call runs, e.g. "Writing part 2 of 4 (components)". */
  label?: string;
  /** The same, structured for translation in the dashboard. */
  step?: LiveStep;
}

export interface LiveStep {
  kind: "draft" | "part" | "revision" | "review";
  part?: number;
  parts?: number;
  fields?: string[];
  issues?: number;
}

export interface ProviderStructuredResult {
  /** Raw JSON text returned by the model (validated by the gateway, not the provider). */
  text: string;
  usage: TokenUsage;
  model: string;
  stopReason: string | null;
  /** The answer hit the output limit (the gateway retries once asking for a shorter answer). */
  truncated?: boolean;
  /** The call ran in a weaker mode than requested (e.g. the provider rejected the JSON schema): logged by the gateway. */
  degraded?: string;
  /** Diagnostics for cut-off answers: characters of reasoning received, and of the prompt sent. */
  thinkingChars?: number;
  promptChars?: number;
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
  /** Live search failed for a temporary reason (quota / rate limit); the agent worked without live evidence. */
  unavailable?: boolean;
}

export interface ProviderWebResearchResult extends WebResearchResult {
  usage: TokenUsage;
  model: string;
}

export interface LlmProvider {
  readonly name: ProviderName;
  /** Tokens of prompt + answer the provider can hold, when it is small enough to matter (local models). */
  readonly contextWindow?: number;
  generateStructured(req: {
    model: ModelRef;
    system: string;
    user: string;
    jsonSchema: Record<string, unknown>;
    schemaName: string;
    zodSchema: z.ZodType<unknown>;
    signal?: AbortSignal;
    mock?: () => unknown;
    /** Streamed providers report progress (characters of answer / reasoning so far). */
    onProgress?: (answerChars: number, thinkingChars: number) => void;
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
