import OpenAI from "openai";
import { ModelRefusalError, StructuredOutputError } from "../../errors.js";
import type { Effort, LlmProvider, ProviderStructuredResult } from "../types.js";

type ReasoningEffort = "low" | "medium" | "high";

const REASONING_EFFORT: Record<Effort, ReasoningEffort> = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "high",
  max: "high",
};

/**
 * OpenAI Chat Completions with JSON-schema response format. xAI's API is OpenAI-compatible,
 * so the same provider serves Grok with a different base URL.
 */
export class OpenAICompatibleProvider implements LlmProvider {
  private readonly client: OpenAI;

  constructor(
    readonly name: "openai" | "xai",
    apiKey: string,
    baseURL?: string,
  ) {
    this.client = new OpenAI({ apiKey, baseURL, maxRetries: 3, timeout: 15 * 60 * 1000 });
  }

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    const completion = await this.client.chat.completions.create(
      {
        model: req.model.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        max_completion_tokens: req.model.maxOutputTokens,
        // Non-strict: our schemas use constraints strict mode rejects; the gateway validates with zod.
        response_format: {
          type: "json_schema",
          json_schema: { name: req.schemaName, schema: req.jsonSchema, strict: false },
        },
        ...(this.name === "openai" ? { reasoning_effort: REASONING_EFFORT[req.model.effort] } : {}),
      },
      { signal: req.signal },
    );

    const choice = completion.choices[0];
    if (!choice) throw new StructuredOutputError(`${this.name} returned no choices`);
    if (choice.message.refusal) throw new ModelRefusalError(choice.message.refusal);
    if (choice.finish_reason === "length") {
      throw new StructuredOutputError(`${this.name} output was truncated; raise maxOutputTokens for this role`);
    }
    const usage = completion.usage;
    const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
    return {
      text: choice.message.content ?? "",
      usage: {
        inputTokens: (usage?.prompt_tokens ?? 0) - cached,
        outputTokens: usage?.completion_tokens ?? 0,
        cacheReadTokens: cached,
        cacheWriteTokens: 0,
        webSearchRequests: 0,
      },
      model: completion.model,
      stopReason: choice.finish_reason,
    };
  }
}
