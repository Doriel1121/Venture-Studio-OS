import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ModelRefusalError, StructuredOutputError } from "../../errors.js";
import type {
  LlmProvider,
  ProviderStructuredResult,
  ProviderWebResearchResult,
  TokenUsage,
  WebResearchRequest,
  WebSource,
} from "../types.js";

const MAX_PAUSE_CONTINUATIONS = 4;

function toUsage(u: Anthropic.Usage): TokenUsage {
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    webSearchRequests: u.server_tool_use?.web_search_requests ?? 0,
  };
}

function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    webSearchRequests: a.webSearchRequests + b.webSearchRequests,
  };
}

function assertUsable(message: Anthropic.Message): void {
  if (message.stop_reason === "refusal") {
    throw new ModelRefusalError("Claude declined the request", message.stop_details ?? undefined);
  }
  if (message.stop_reason === "max_tokens") {
    throw new StructuredOutputError("Claude output was truncated at max_tokens; raise maxOutputTokens for this role");
  }
}

export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic" as const;
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    // SDK retries 408/409/429/5xx and connection errors with backoff.
    this.client = new Anthropic({ apiKey, maxRetries: 3, timeout: 15 * 60 * 1000 });
  }

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    // Streaming avoids HTTP timeouts on long structured outputs (PRDs, architectures, code).
    const stream = this.client.messages.stream(
      {
        model: req.model.model,
        max_tokens: req.model.maxOutputTokens,
        // The system prompt is stable per agent, so it is cached across every task of that agent.
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: req.user }],
        thinking: { type: "adaptive" },
        output_config: { effort: req.model.effort, format: zodOutputFormat(req.zodSchema) },
      },
      { signal: req.signal },
    );
    const message = await stream.finalMessage();
    assertUsable(message);
    const text = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    return { text, usage: toUsage(message.usage), model: message.model, stopReason: message.stop_reason };
  }

  async webResearch(req: WebResearchRequest): Promise<ProviderWebResearchResult> {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: req.query }];
    let usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearchRequests: 0 };
    let final: Anthropic.Message | undefined;

    for (let i = 0; i <= MAX_PAUSE_CONTINUATIONS; i++) {
      const stream = this.client.messages.stream(
        {
          model: req.model.model,
          max_tokens: req.model.maxOutputTokens,
          system: [{ type: "text", text: req.instructions, cache_control: { type: "ephemeral" } }],
          messages,
          thinking: { type: "adaptive" },
          output_config: { effort: req.model.effort },
          tools: [{ type: "web_search_20260209", name: "web_search", max_uses: req.maxSearches }],
        },
        { signal: req.signal },
      );
      final = await stream.finalMessage();
      usage = addUsage(usage, toUsage(final.usage));
      if (final.stop_reason !== "pause_turn") break;
      // Server-side tool loop paused: send the partial turn back so the model continues.
      messages.push({ role: "assistant", content: final.content });
    }
    if (!final) throw new StructuredOutputError("Web research produced no response");
    assertUsable(final);

    const sources = new Map<string, WebSource>();
    const parts: string[] = [];
    for (const block of final.content) {
      if (block.type !== "text") continue;
      parts.push(block.text);
      for (const c of block.citations ?? []) {
        if (c.type !== "web_search_result_location") continue;
        const existing = sources.get(c.url);
        if (existing) {
          if (!existing.quote.includes(c.cited_text)) existing.quote += ` … ${c.cited_text}`;
        } else {
          sources.set(c.url, { url: c.url, title: c.title, quote: c.cited_text });
        }
      }
    }
    return { dossier: parts.join(""), sources: [...sources.values()], usage, model: final.model };
  }
}
