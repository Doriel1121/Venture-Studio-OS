import { CohereClientV2, CohereError } from "cohere-ai";
import { StructuredOutputError } from "../../errors.js";
import { sanitizeJsonSchema } from "../json-schema.js";
import type { LlmProvider, ProviderStructuredResult, TokenUsage } from "../types.js";

function isSchemaRejection(err: unknown): boolean {
  if (!(err instanceof CohereError) || err.statusCode !== 400) return false;
  return /schema|response_format|json/i.test(err.message);
}

function toUsage(usage: { billedUnits?: { inputTokens?: number; outputTokens?: number }; tokens?: { inputTokens?: number; outputTokens?: number }; cachedTokens?: number } | undefined): TokenUsage {
  const input = usage?.billedUnits?.inputTokens ?? usage?.tokens?.inputTokens ?? 0;
  const output = usage?.billedUnits?.outputTokens ?? usage?.tokens?.outputTokens ?? 0;
  const cached = usage?.cachedTokens ?? 0;
  return {
    inputTokens: Math.max(0, input - cached),
    outputTokens: output,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
    webSearchRequests: 0,
  };
}

export class CohereProvider implements LlmProvider {
  readonly name = "cohere" as const;
  private readonly client: CohereClientV2;

  constructor(apiKey: string) {
    this.client = new CohereClientV2({ token: apiKey });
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
      ? `${req.user}\n\nRespond with a single JSON object.`
      : `${req.user}\n\nRespond with a single JSON object matching this JSON Schema. No markdown fences.\n${JSON.stringify(sanitizeJsonSchema(req.jsonSchema))}`;
    const response = await this.client.chat(
      {
        model: req.model.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: user },
        ],
        maxTokens: req.model.maxOutputTokens,
        temperature: 0.2,
        responseFormat: schema ? { type: "json_object", jsonSchema: schema } : { type: "json_object" },
      },
      { abortSignal: req.signal, maxRetries: 3, timeoutInSeconds: 15 * 60 },
    );
    if (response.finishReason === "MAX_TOKENS") {
      throw new StructuredOutputError("Cohere output was truncated; raise maxOutputTokens for this role");
    }
    const text = (response.message.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("");
    if (!text) throw new StructuredOutputError("Cohere returned an empty response");
    return { text, usage: toUsage(response.usage), model: req.model.model, stopReason: response.finishReason };
  }
}
