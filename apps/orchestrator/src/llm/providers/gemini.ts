import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel, type ThinkingConfig } from "@google/genai";
import { ModelRefusalError, StructuredOutputError } from "../../errors.js";
import { resolveGroundingUrls } from "../grounding.js";
import { sanitizeJsonSchema } from "../json-schema.js";
import type { Effort, LlmProvider, ProviderStructuredResult, ProviderWebResearchResult, TokenUsage, WebResearchRequest, WebSource } from "../types.js";

const THINKING_BUDGET: Record<Effort, number> = {
  low: 1_024,
  medium: 4_096,
  high: 8_192,
  xhigh: 16_384,
  max: 24_576,
};

const THINKING_LEVEL: Record<Effort, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.HIGH,
  max: ThinkingLevel.HIGH,
};

/** Gemini 3+ models take a thinking level; Gemini 2.x takes a token budget. The two cannot be combined. */
export function thinkingConfig(model: string, effort: Effort): ThinkingConfig {
  const generation = Number(/^gemini-(\d+)/.exec(model)?.[1] ?? 0);
  if (generation >= 3) return { thinkingLevel: THINKING_LEVEL[effort], includeThoughts: false };
  return { thinkingBudget: THINKING_BUDGET[effort], includeThoughts: false };
}

function usageFrom(meta: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number } | undefined, searches: number): TokenUsage {
  const cached = meta?.cachedContentTokenCount ?? 0;
  const prompt = meta?.promptTokenCount ?? 0;
  return {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
    webSearchRequests: searches,
  };
}

const RETRY_DELAYS_MS = [2_000, 6_000, 15_000, 30_000];
const MAX_SERVER_DELAY_MS = 60_000;

/**
 * Temporary failures worth waiting out: overload (503 "high demand"), per-minute rate limits (429), 5xx, network.
 * A daily quota (429 mentioning PerDay) does not recover by waiting, so it fails fast.
 */
export function retryDelayMs(err: unknown, attempt: number): number | null {
  if (attempt >= RETRY_DELAYS_MS.length) return null;
  const base = RETRY_DELAYS_MS[attempt]!;
  if (err instanceof ApiError) {
    if (err.status === 429) {
      if (/PerDay|per day|daily/i.test(err.message)) return null;
      const hinted = /retryDelay["']?\s*:\s*["']?(\d+(?:\.\d+)?)s/i.exec(err.message)?.[1];
      return hinted ? Math.min(MAX_SERVER_DELAY_MS, Math.ceil(Number(hinted) * 1000) + 500) : base;
    }
    return [500, 502, 503, 504].includes(err.status) ? base : null;
  }
  const message = err instanceof Error ? `${err.name} ${err.message}` : "";
  return /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network/i.test(message) ? base : null;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  maxRetries = RETRY_DELAYS_MS.length,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const delay = signal?.aborted || attempt >= maxRetries ? null : retryDelayMs(err, attempt);
      if (delay === null) throw err;
      await sleep(delay + Math.floor(Math.random() * 500));
    }
  }
}

/**
 * When a model stays unavailable after its retries (overloaded, out of quota, retired), the same request may go
 * to the next model in the chain: each Gemini model has its own capacity and quota. Bad requests never fall back.
 */
export function shouldFallBack(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 429 || err.status === 404 || err.status >= 500;
  return retryDelayMs(err, 0) !== null;
}

/**
 * Gemini rejects large structured-output schemas per model: 2.5 says "too many states", Gemini 3.x often answers only
 * "Request contains an invalid argument". Either way the request is retried with the schema in the prompt instead
 * (the gateway still validates the answer against the exact schema).
 */
export function isSchemaRejection(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 400) return false;
  return /schema|response_mime|json|too many states|invalid argument/i.test(err.message);
}

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini" as const;
  private readonly ai: GoogleGenAI;

  constructor(
    apiKey: string,
    /** Tried in order when the requested model stays unavailable. */
    private readonly fallbacks: string[] = [],
  ) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  /** Runs `call` on the requested model, then on each fallback while the failure is a capacity problem. */
  private async withFallback<T>(model: string, signal: AbortSignal | undefined, call: (model: string) => Promise<T>): Promise<T> {
    const chain = [model, ...this.fallbacks.filter((m) => m !== model)];
    let last: unknown;
    for (const [i, candidate] of chain.entries()) {
      // Overloaded large requests can take minutes to fail: retry once, then hand over; the last model gets full retries.
      const retries = i < chain.length - 1 ? 1 : undefined;
      try {
        return await withRetry(() => call(candidate), signal, undefined, retries);
      } catch (err) {
        last = err;
        if (signal?.aborted || !shouldFallBack(err)) throw err;
      }
    }
    throw last;
  }

  async probe(model: string): Promise<void> {
    const response = await this.ai.models.generateContent({
      model,
      contents: 'Health check. Reply with {"ok":true}.',
      config: { maxOutputTokens: 512, responseMimeType: "application/json", thinkingConfig: thinkingConfig(model, "low"), abortSignal: AbortSignal.timeout(45_000) },
    });
    if (!response.text) throw new StructuredOutputError(`Gemini ${model} returned an empty health-check response`);
  }

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    const schema = sanitizeJsonSchema(req.jsonSchema);
    return this.withFallback(req.model.model, req.signal, async (model) => {
      const r = { ...req, model: { ...req.model, model } };
      try {
        return await this.complete(r, schema);
      } catch (err) {
        if (!isSchemaRejection(err)) throw err;
        return this.complete(r, null);
      }
    });
  }

  private async complete(
    req: Parameters<LlmProvider["generateStructured"]>[0],
    schema: Record<string, unknown> | null,
  ): Promise<ProviderStructuredResult> {
    const user = schema
      ? req.user
      : `${req.user}\n\nReturn one JSON object matching this JSON Schema. No markdown fences.\n${JSON.stringify(sanitizeJsonSchema(req.jsonSchema))}`;
    const response = await this.ai.models.generateContent({
      model: req.model.model,
      contents: user,
      config: {
        systemInstruction: req.system,
        maxOutputTokens: req.model.maxOutputTokens,
        responseMimeType: "application/json",
        ...(schema ? { responseJsonSchema: schema } : {}),
        thinkingConfig: thinkingConfig(req.model.model, req.model.effort),
        abortSignal: req.signal,
      },
    });
    if (response.promptFeedback?.blockReason) {
      throw new ModelRefusalError(response.promptFeedback.blockReasonMessage ?? `Gemini blocked the prompt (${response.promptFeedback.blockReason})`);
    }
    const candidate = response.candidates?.[0];
    if (candidate?.finishReason === FinishReason.MAX_TOKENS) {
      throw new StructuredOutputError("Gemini output was truncated; raise maxOutputTokens for this role");
    }
    const text = response.text ?? "";
    if (!text) throw new StructuredOutputError("Gemini returned an empty response");
    return {
      text,
      usage: usageFrom(response.usageMetadata, 0),
      model: response.modelVersion ?? req.model.model,
      stopReason: candidate?.finishReason ?? null,
    };
  }

  async webResearch(req: WebResearchRequest): Promise<ProviderWebResearchResult> {
    const response = await this.withFallback(req.model.model, req.signal, (model) =>
      this.ai.models.generateContent({
        model,
        contents: req.query,
        config: {
          systemInstruction: `${req.instructions}\n\nUse Google Search. Write a sourced dossier. Do not invent URLs.`,
          maxOutputTokens: req.model.maxOutputTokens,
          tools: [{ googleSearch: {} }],
          thinkingConfig: thinkingConfig(model, req.model.effort),
          abortSignal: req.signal,
        },
      }),
    );
    const candidate = response.candidates?.[0];
    if (candidate?.finishReason === FinishReason.MAX_TOKENS) {
      throw new StructuredOutputError("Gemini web research was truncated");
    }
    const text = response.text ?? "";
    if (!text) throw new StructuredOutputError("Gemini web research returned an empty dossier");
    const grounding = candidate?.groundingMetadata;
    const chunks = grounding?.groundingChunks ?? [];
    const sources = new Map<string, WebSource>();
    for (const support of grounding?.groundingSupports ?? []) {
      const quote = support.segment?.text?.trim();
      if (!quote) continue;
      for (const index of support.groundingChunkIndices ?? []) {
        const web = chunks[index]?.web;
        if (!web?.uri || sources.has(web.uri)) continue;
        sources.set(web.uri, { url: web.uri, title: web.title ?? null, quote });
      }
    }
    if (sources.size === 0) {
      for (const chunk of chunks) {
        const web = chunk.web;
        if (!web?.uri || sources.has(web.uri)) continue;
        sources.set(web.uri, { url: web.uri, title: web.title ?? null, quote: web.title ?? web.uri });
      }
    }
    const searches = (grounding?.webSearchQueries?.length ?? 0) > 0 ? 1 : 0;
    return {
      dossier: text,
      sources: await resolveGroundingUrls([...sources.values()]),
      usage: usageFrom(response.usageMetadata, searches),
      model: response.modelVersion ?? req.model.model,
    };
  }
}
