import { describe, expect, it } from "vitest";
import pino from "pino";
import { z } from "zod";
import { ModelGateway } from "../../src/llm/gateway.js";
import { sanitizeJsonSchema } from "../../src/llm/json-schema.js";
import { parseModelSpec, splitModelSpec } from "../../src/llm/model-registry.js";
import { PriceBook } from "../../src/llm/pricing.js";
import { OllamaProvider } from "../../src/llm/providers/ollama.js";
import { RepetitionGuard } from "../../src/llm/repetition.js";
import type { LlmProvider, ModelRef, ProviderStructuredResult } from "../../src/llm/types.js";

const usage = (out: number) => ({ inputTokens: 10, outputTokens: out, cacheReadTokens: 0, cacheWriteTokens: 0, webSearchRequests: 0 });
const Schema = z.object({ title: z.string() });
const cohere: ModelRef = { provider: "cohere", model: "command-a-plus-05-2026", effort: "high", maxOutputTokens: 32_000 };
const local: ModelRef = { provider: "ollama", model: "qwen2.5:7b", effort: "medium", maxOutputTokens: 16_000 };

function gateway(providers: Partial<Record<string, LlmProvider>>, fallback: ModelRef | null = null) {
  const events: Array<{ type: string; message: string }> = [];
  const recorded: Array<{ outputTokens: number }> = [];
  const db = { insert: () => ({ values: async (v: { outputTokens: number }) => void recorded.push(v) }) };
  const budget = { assertCanSpend: async () => undefined, recordSpend: async () => undefined };
  const bus = { emit: async (e: { type: string; message: string }) => void events.push(e) };
  const gw = new ModelGateway(providers as never, new PriceBook(), budget as never, db as never, bus as never, pino({ level: "silent" }), fallback);
  return { gw, events, recorded };
}
const req = (model: ModelRef) => ({
  model,
  system: "s",
  user: "u",
  schema: Schema,
  schemaName: "t",
  attribution: { productId: null, runId: null, taskId: null, agentRole: "researcher" as const, purpose: "agent" as const },
  mock: () => ({ title: "x" }),
});
const provider = (name: string, answers: Array<ProviderStructuredResult | Error>, seen: string[] = []): LlmProvider =>
  ({
    name,
    generateStructured: async (r: { user: string }) => {
      seen.push(r.user);
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    },
  }) as unknown as LlmProvider;

describe("model gateway: cut-off answers and local fallback", () => {
  it("retries a cut-off answer once asking for a shorter one, and still counts the tokens it burned", async () => {
    const seen: string[] = [];
    const p = provider("cohere", [{ text: '{"title":"aaaa', usage: usage(32_000), model: "c", stopReason: "MAX_TOKENS", truncated: true }, { text: '{"title":"ok"}', usage: usage(900), model: "c", stopReason: "COMPLETE" }], seen);
    const { gw, recorded } = gateway({ cohere: p });
    const out = await gw.generate(req(cohere));
    expect(out.data).toEqual({ title: "ok" });
    expect(seen[1]!.startsWith("u\n\n<length_limit>")).toBe(true); // the task itself is kept, the length note added
    expect(recorded.map((r) => r.outputTokens)).toEqual([32_000, 900]);
  });

  it("keeps the length note in validation repairs after a cut-off answer", async () => {
    const seen: string[] = [];
    const p = provider("cohere", [{ text: "{", usage: usage(32_000), model: "c", stopReason: "MAX_TOKENS", truncated: true }, { text: '{"nope":1}', usage: usage(500), model: "c", stopReason: "COMPLETE" }, { text: '{"title":"ok"}', usage: usage(500), model: "c", stopReason: "COMPLETE" }], seen);
    const { gw } = gateway({ cohere: p });
    expect((await gw.generate(req(cohere))).data).toEqual({ title: "ok" });
    expect(seen[2]).toContain("<length_limit>");
    expect(seen[2]).toContain("<previous_attempt_rejected>");
    expect(seen[2]!.startsWith("u\n\n")).toBe(true);
  });

  it("states provider-rejected constraints in words for Cohere", () => {
    const out = sanitizeJsonSchema({ type: "object", properties: { tags: { type: "array", items: { type: "string" }, minItems: 3, description: "Tags" }, score: { type: "number", minimum: 1, maximum: 5 } } }, { provider: "cohere" }) as { properties: Record<string, Record<string, unknown>> };
    expect(out.properties.tags).toEqual({ type: "array", items: { type: "string" }, description: "Tags (at least 3 items)" });
    expect(out.properties.score).toEqual({ type: "number", description: "(between 1 and 5)" });
    expect((sanitizeJsonSchema({ type: "array", minItems: 3 }) as Record<string, unknown>).minItems).toBe(3); // other providers keep the keyword
  });

  it("fails clearly when the shorter answer is cut off too", async () => {
    const cut = () => ({ text: "{", usage: usage(32_000), model: "c", stopReason: "MAX_TOKENS", truncated: true });
    const { gw } = gateway({ cohere: provider("cohere", [cut(), cut()]) });
    await expect(gw.generate(req(cohere))).rejects.toThrow(/truncated twice/);
  });

  it("switches to the fallback model when the role's model is out of quota, and says so", async () => {
    const quota = Object.assign(new Error("429 You exceeded your current quota"), { status: 429 });
    const { gw, events } = gateway({ cohere: provider("cohere", [quota]), ollama: provider("ollama", [{ text: '{"title":"local"}', usage: usage(50), model: "qwen2.5:7b", stopReason: "stop" }]) }, local);
    const out = await gw.generate(req(cohere));
    expect(out.data).toEqual({ title: "local" });
    expect(events.find((e) => e.type === "llm.fallback")?.message).toContain("using ollama:qwen2.5:7b");
  });

  it("waits out an overload on the same model instead of falling back", async () => {
    const overloaded = Object.assign(new Error("503 Service Unavailable"), { status: 503 });
    const { gw } = gateway({ cohere: provider("cohere", [overloaded]), ollama: provider("ollama", []) }, local);
    await expect(gw.generate(req(cohere))).rejects.toThrow("503");
  });

  it("skips a local fallback whose context window cannot hold the request", async () => {
    const quota = Object.assign(new Error("429 You exceeded your current quota"), { status: 429 });
    const small = Object.assign(provider("ollama", [{ text: '{"title":"local"}', usage: usage(50), model: "qwen2.5:7b", stopReason: "stop" }]), { contextWindow: 24_576 });
    const { gw } = gateway({ cohere: provider("cohere", [quota]), ollama: small }, local);
    await expect(gw.generate({ ...req(cohere), user: "x".repeat(60_000) })).rejects.toThrow("quota"); // ~17k prompt tokens + answer room > 24.5k
  });

  it("does not hide real errors behind the fallback", async () => {
    const { gw } = gateway({ cohere: provider("cohere", [Object.assign(new Error("401 invalid api token"), { status: 401 })]), ollama: provider("ollama", []) }, local);
    await expect(gw.generate(req(cohere))).rejects.toThrow("invalid api token");
  });
});

describe("repetition guard", () => {
  it("flags a model emitting the same fragment over and over, not legitimate repetitive JSON", () => {
    const loop = new RepetitionGuard();
    let text = '{"components":[';
    let flagged = false;
    for (let i = 0; i < 200 && !flagged; i++) {
      text += '{"state":"disabled","visual":"Opacity 0.5, pointer-events none.","behavior":"Not yet created."}],"props":[{"} , ';
      flagged = loop.looping(text);
    }
    expect(flagged).toBe(true);
    expect(text.length).toBeLessThan(5_000); // stopped within a few kilobytes, not at the output limit

    const varied = new RepetitionGuard();
    let json = '{"strings":[';
    for (let i = 0; i < 400; i++) json += `{"key":"screen.${i}.title","text":"Title number ${i} for the links page","context":"Header","toneNotes":"Plain"},`;
    expect(varied.looping(json)).toBe(false);
  });
});

describe("ollama", () => {
  it("parses model tags that contain colons, with or without an effort", () => {
    expect(splitModelSpec("ollama:qwen2.5:7b")).toEqual({ provider: "ollama", model: "qwen2.5:7b", effort: undefined });
    expect(parseModelSpec("ollama:qwen2.5-coder:14b:high", local)).toMatchObject({ provider: "ollama", model: "qwen2.5-coder:14b", effort: "high" });
    expect(() => parseModelSpec("cohere:command-a:hihg", cohere)).toThrow(/Invalid effort/);
  });

  it("calls the native chat API with the context window and schema, and reports a cut-off answer", async () => {
    let body: Record<string, any> = {};
    const fake = (async (url: string, init: RequestInit) => {
      expect(url).toBe("http://127.0.0.1:11434/api/chat");
      body = JSON.parse(String(init.body));
      // NDJSON stream, split mid-line across network chunks.
      const lines = [{ model: "qwen2.5:7b", message: { content: '{"title"' }, done: false }, { model: "qwen2.5:7b", message: { content: ':"x"}' }, done: false }, { model: "qwen2.5:7b", message: { content: "" }, done: true, done_reason: "length", prompt_eval_count: 1200, eval_count: 16000 }].map((l) => JSON.stringify(l)).join("\n");
      const bytes = new TextEncoder().encode(lines);
      const cut = Math.floor(bytes.length / 2);
      return new Response(new ReadableStream({ start: (ctl) => (ctl.enqueue(bytes.slice(0, cut)), ctl.enqueue(bytes.slice(cut)), ctl.close()) }), { status: 200 });
    }) as unknown as typeof fetch;
    const out = await new OllamaProvider("http://127.0.0.1:11434/", 24_576, fake).generateStructured({ model: local, system: "s", user: "u", jsonSchema: { type: "object", properties: { title: { type: "string" } }, $schema: "x" }, schemaName: "t", zodSchema: Schema });
    expect(body.options).toMatchObject({ num_ctx: 24_576, num_predict: 16_000 });
    expect(body.format).toEqual({ type: "object", properties: { title: { type: "string" } } });
    expect(body.stream).toBe(true);
    expect(out).toMatchObject({ text: '{"title":"x"}', truncated: true, usage: { inputTokens: 1200, outputTokens: 16000 } });
  });

  it("explains a missing model or a stopped server", async () => {
    const missing = (async () => new Response(JSON.stringify({ error: "model 'llama9' not found" }), { status: 404 })) as unknown as typeof fetch;
    await expect(new OllamaProvider("http://x:1", 8192, missing).probe("llama9")).rejects.toThrow("ollama pull llama9");
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(new OllamaProvider("http://x:1", 8192, down).probe("m")).rejects.toThrow("Ollama is not reachable");
  });
});
