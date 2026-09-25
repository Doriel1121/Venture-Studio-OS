import { ApiError, FinishReason, GoogleGenAI, type ThinkingConfig } from "@google/genai";
import { ModelRefusalError, StructuredOutputError } from "../../errors.js";
import { sanitizeJsonSchema } from "../json-schema.js";
import type { Effort, LlmProvider, ProviderStructuredResult, ProviderWebResearchResult, TokenUsage, WebResearchRequest, WebSource } from "../types.js";

const THINKING_BUDGET: Record<Effort, number> = {
  low: 1_024,
  medium: 4_096,
  high: 8_192,
  xhigh: 16_384,
  max: 24_576,
};

function thinkingConfig(effort: Effort): ThinkingConfig {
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

function isSchemaRejection(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 400) return false;
  return /schema|response_mime|json/i.test(err.message);
}

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini" as const;
  private readonly ai: GoogleGenAI;

  constructor(apiKey: string) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    const schema = sanitizeJsonSchema(req.jsonSchema);
    try {
      return await this.complete(req, schema);
    } catch (err) {
      if (!isSchemaRejection(err)) throw err;
      return this.complete(req, null);
    }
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
        thinkingConfig: thinkingConfig(req.model.effort),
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
    const response = await this.ai.models.generateContent({
      model: req.model.model,
      contents: req.query,
      config: {
        systemInstruction: `${req.instructions}\n\nUse Google Search. Write a sourced dossier. Do not invent URLs.`,
        maxOutputTokens: req.model.maxOutputTokens,
        tools: [{ googleSearch: {} }],
        thinkingConfig: thinkingConfig(req.model.effort),
        abortSignal: req.signal,
      },
    });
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
      sources: [...sources.values()],
      usage: usageFrom(response.usageMetadata, searches),
      model: response.modelVersion ?? req.model.model,
    };
  }
}
