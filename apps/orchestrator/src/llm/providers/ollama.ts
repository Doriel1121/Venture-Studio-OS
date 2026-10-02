import { StructuredOutputError } from "../../errors.js";
import { sanitizeJsonSchema } from "../json-schema.js";
import { RepetitionGuard } from "../repetition.js";
import type { LlmProvider, ProviderStructuredResult } from "../types.js";

interface OllamaChatResponse {
  model: string;
  message?: { content?: string };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

/**
 * A local model served by Ollama (no quota, no cost). Uses the native /api/chat endpoint rather than the
 * OpenAI-compatible one because only the native API sets the context window (`num_ctx`): with Ollama's small default,
 * long agent prompts would be silently cut. Output is constrained by the JSON schema (`format`), and the gateway still
 * validates it with zod.
 */
export class OllamaProvider implements LlmProvider {
  readonly name = "ollama" as const;

  constructor(
    private readonly baseUrl: string,
    private readonly numCtx: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get contextWindow(): number {
    return this.numCtx;
  }

  async generateStructured(req: Parameters<LlmProvider["generateStructured"]>[0]): Promise<ProviderStructuredResult> {
    const schema = sanitizeJsonSchema(req.jsonSchema);
    const data = await this.chat(
      {
        model: req.model.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: `${req.user}\n\nRespond with a single JSON object that matches the required schema.` },
        ],
        format: schema,
        // Streamed: a local model can take longer than the 5 minutes Node's fetch waits for response headers.
        stream: true,
        options: { num_ctx: this.numCtx, num_predict: Math.min(req.model.maxOutputTokens, this.numCtx), temperature: 0.2 },
      },
      req.signal ?? AbortSignal.timeout(45 * 60_000),
      req.onProgress,
    );
    const text = data.message?.content ?? "";
    if (!text && data.done_reason !== "length") throw new StructuredOutputError("Ollama returned an empty response");
    return {
      text,
      usage: { inputTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearchRequests: 0 },
      model: data.model ?? req.model.model,
      stopReason: data.done_reason ?? null,
      truncated: data.done_reason === "length",
    };
  }

  async probe(model: string): Promise<void> {
    await this.chat({ model, messages: [{ role: "user", content: 'Reply with {"ok":true}' }], format: "json", stream: false, options: { num_predict: 16 } }, AbortSignal.timeout(120_000));
  }

  private async chat(body: Record<string, unknown>, signal: AbortSignal, onProgress?: (answerChars: number, thinkingChars: number) => void): Promise<OllamaChatResponse> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl.replace(/\/+$/, "")}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    } catch (err) {
      throw new Error(`Ollama is not reachable at ${this.baseUrl} (is it running? ollama serve): ${(err as Error).message}`);
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as OllamaChatResponse;
      const hint = res.status === 404 ? ` — pull it first: ollama pull ${String(body.model)}` : "";
      throw new Error(`Ollama ${res.status}: ${data.error ?? res.statusText}${hint}`);
    }
    if (!body.stream) return (await res.json()) as OllamaChatResponse;
    return readStream(res, new RepetitionGuard(), onProgress);
  }
}

/** Ollama streams NDJSON chunks; the last one (done: true) carries the stop reason and token counts. */
async function readStream(res: Response, guard: RepetitionGuard, onProgress?: (answerChars: number, thinkingChars: number) => void): Promise<OllamaChatResponse> {
  const out: OllamaChatResponse = { model: "", message: { content: "" } };
  const decoder = new TextDecoder();
  let buffer = "";
  const take = (line: string) => {
    if (!line.trim()) return;
    const chunk = JSON.parse(line) as OllamaChatResponse & { done?: boolean };
    if (chunk.error) throw new Error(`Ollama: ${chunk.error}`);
    out.model = chunk.model || out.model;
    out.message!.content += chunk.message?.content ?? "";
    if (chunk.done) Object.assign(out, { done_reason: chunk.done_reason, prompt_eval_count: chunk.prompt_eval_count, eval_count: chunk.eval_count });
  };
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    lines.forEach(take);
    onProgress?.(out.message!.content?.length ?? 0, 0);
    if (guard.looping(out.message!.content ?? "")) {
      // Stuck in a loop: stop generating (the gateway retries once for a compact answer).
      await (res.body as unknown as { cancel?: () => Promise<void> }).cancel?.().catch(() => undefined);
      return { ...out, done_reason: "length", eval_count: Math.ceil((out.message!.content ?? "").length / 3.5) };
    }
  }
  take(buffer + decoder.decode());
  return out;
}
