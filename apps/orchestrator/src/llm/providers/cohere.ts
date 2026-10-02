import { CohereClientV2, CohereError } from "cohere-ai";
import { StructuredOutputError } from "../../errors.js";
import { sanitizeJsonSchema } from "../json-schema.js";
import { RepetitionGuard } from "../repetition.js";
import type { Effort, LlmProvider, ProviderStructuredResult, TokenUsage } from "../types.js";

/**
 * Reasoning models (e.g. command-a-plus) think before answering, and thinking counts against the output limit: an
 * uncapped budget can eat a large artifact's room. Measured on command-a-plus (2026-10-01, ~12k-token prompts): the
 * model always spends its whole budget; 1k-4k answers reliably in 7-30 s, while 8k thinks to the limit and ends the
 * stream with finish reason ERROR and no answer. Never "disabled": that fails with 422 INVALID_TOOL_GENERATION.
 */
const THINKING_BUDGET: Record<Effort, number> = { low: 1_000, medium: 2_000, high: 3_000, xhigh: 4_000, max: 4_000 };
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
      // Reported, not silent: without the schema the answer is far less reliable (seen: reasoning prose looping to
      // the output limit). The gateway logs it; the cause is a schema Cohere's strict mode does not accept.
      const result = await this.complete(req, null);
      return { ...result, degraded: `schema rejected by Cohere: ${(err as Error).message.replace(/\s+/g, " ").slice(0, 240)}` };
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
      const abort = new AbortController();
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
        { abortSignal: AbortSignal.any([abort.signal, ...(req.signal ? [req.signal] : [])]), maxRetries: 3, timeoutInSeconds: 15 * 60 },
      );
      let text = "";
      let finishReason: string | null = null;
      let usage: Parameters<typeof toUsage>[0];
      const guard = new RepetitionGuard();
      let thinking = 0;
      // Cohere does not enforce the reasoning budget on large, confusing prompts (measured: 313k characters of
      // reasoning against a 3k-token budget). The studio enforces it: past 3x the budget (at least ~15k tokens:
      // writing code legitimately reasons ~10k before answering) with no answer yet, stop.
      const thinkingCap = Math.max(THINKING_BUDGET[req.model.effort] * 3, 15_000) * 3.5;
      let stopped: "REPETITION" | "THINKING_OVERRUN" | null = null;
      try {
        for await (const event of stream) {
          // Only the answer text: reasoning arrives as `thinking` deltas and is not part of the JSON.
          if (event.type === "content-delta") {
            text += event.delta?.message?.content?.text ?? "";
            thinking += event.delta?.message?.content?.thinking?.length ?? 0;
            req.onProgress?.(text.length, thinking);
            if (guard.looping(text)) stopped = "REPETITION";
            else if (!text && thinking > thinkingCap) stopped = "THINKING_OVERRUN";
            if (stopped) break;
          } else if (event.type === "message-end") {
            if (event.delta?.error) throw new StructuredOutputError(`Cohere stream ended with an error: ${event.delta.error}`);
            finishReason = event.delta?.finishReason ?? null;
            usage = event.delta?.usage;
          }
        }
      } catch (err) {
        // Closing a stream we stopped on purpose may surface as an abort: that is not a failure.
        if (!stopped) throw err;
      }
      if (stopped) {
        abort.abort(); // stop paying for the rest of the answer
        // Tokens are estimated (the stream's usage only arrives at the end).
        return { text, finishReason: stopped, usage: { tokens: { inputTokens: 0, outputTokens: Math.ceil((text.length + thinking) / 3.5) } }, thinking };
      }
      return { text, finishReason, usage, thinking };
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
    // The model gave up mid-answer (seen when reasoning exhausts its budget). Temporary: the run retries it later.
    if (response.finishReason === "ERROR" && !text) throw Object.assign(new Error("Cohere ended the answer with an error before writing it (503)"), { status: 503 });
    // Cut off: reported (not thrown) so the gateway records the tokens spent and retries once for a shorter answer.
    const truncated = ["MAX_TOKENS", "REPETITION", "THINKING_OVERRUN"].includes(response.finishReason ?? "");
    if (!text && !truncated) throw new StructuredOutputError("Cohere returned an empty response");
    return { text, usage: toUsage(response.usage), model: req.model.model, stopReason: response.finishReason, truncated, thinkingChars: response.thinking, promptChars: req.system.length + user.length };
  }
}
