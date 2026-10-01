import { CohereClientV2, CohereError } from "cohere-ai";
import { StructuredOutputError } from "../../errors.js";
import { sanitizeJsonSchema } from "../json-schema.js";
import { RepetitionGuard } from "../repetition.js";
import type { Effort, LlmProvider, ProviderStructuredResult, TokenUsage } from "../types.js";

/**
 * Reasoning models (e.g. command-a-plus) think before answering, and thinking counts against the output limit: an
 * uncapped budget can eat a large artifact's room. Budget by effort. Never "disabled": with a JSON schema,
 * command-a-plus then fails with 422 INVALID_TOOL_GENERATION (verified), so `low` gets a small budget instead.
 */
const THINKING_BUDGET: Record<Effort, number> = { low: 1_000, medium: 4_000, high: 8_000, xhigh: 16_000, max: 16_000 };
const thinkingFor = (effort: Effort) => ({ type: "enabled" as const, tokenBudget: THINKING_BUDGET[effort] });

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
  /** Models that rejected the `thinking` option (non-reasoning models): sent without it from then on. */
  private readonly noThinking = new Set<string>();

  constructor(apiKey: string) {
    this.client = new CohereClientV2({ token: apiKey });
  }

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    const schema = sanitizeJsonSchema(req.jsonSchema, { provider: "cohere" });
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
      : `${req.user}\n\nRespond with a single JSON object matching this JSON Schema. No markdown fences.\n${JSON.stringify(sanitizeJsonSchema(req.jsonSchema, { provider: "cohere" }))}`;
    // Streamed: a non-streamed call sends no response headers until the whole answer is written, and Node's fetch
    // gives up after 5 minutes without headers (HeadersTimeoutError), which large artifacts exceed.
    const send = async (withThinking: boolean) => {
      const stream = await this.client.chatStream(
        {
          model: req.model.model,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: user },
          ],
          maxTokens: req.model.maxOutputTokens,
          temperature: 0.2,
          responseFormat: schema ? { type: "json_object", jsonSchema: schema } : { type: "json_object" },
          ...(withThinking ? { thinking: thinkingFor(req.model.effort) } : {}),
        },
        { abortSignal: req.signal, maxRetries: 3, timeoutInSeconds: 15 * 60 },
      );
      let text = "";
      let finishReason: string | null = null;
      let usage: Parameters<typeof toUsage>[0];
      const guard = new RepetitionGuard();
      for await (const event of stream) {
        // Only the answer text: reasoning arrives as `thinking` deltas and is not part of the JSON.
        if (event.type === "content-delta") {
          text += event.delta?.message?.content?.text ?? "";
          if (guard.looping(text)) {
            // Stuck in a loop: stop paying for it. Tokens are estimated (the stream's usage comes only at the end).
            return { text, finishReason: "REPETITION", usage: { tokens: { inputTokens: 0, outputTokens: Math.ceil(text.length / 3.5) } } };
          }
        } else if (event.type === "message-end") {
          if (event.delta?.error) throw new StructuredOutputError(`Cohere stream ended with an error: ${event.delta.error}`);
          finishReason = event.delta?.finishReason ?? null;
          usage = event.delta?.usage;
        }
      }
      return { text, finishReason, usage };
    };
    let response;
    try {
      response = await send(!this.noThinking.has(req.model.model));
    } catch (err) {
      if (!(err instanceof CohereError && err.statusCode === 400 && /thinking|reasoning/i.test(err.message))) throw err;
      this.noThinking.add(req.model.model);
      response = await send(false);
    }
    const text = response.text;
    // Cut off: reported (not thrown) so the gateway records the tokens spent and retries once for a shorter answer.
    const truncated = response.finishReason === "MAX_TOKENS" || response.finishReason === "REPETITION";
    if (!text && !truncated) throw new StructuredOutputError("Cohere returned an empty response");
    return { text, usage: toUsage(response.usage), model: req.model.model, stopReason: response.finishReason, truncated };
  }
}
