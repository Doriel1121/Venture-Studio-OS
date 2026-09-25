import { describe, expect, it } from "vitest";
import { findCycle, topoSort, uncitedUrls, duplicateIds, unknownRefs } from "../../src/agents/common.js";
import { scoreReview, mockPassingReview, type CriticReview } from "../../src/agents/critic.js";
import type { Rubric } from "../../src/agents/types.js";
import { loadConfig } from "../../src/config.js";
import { hashEmbed } from "../../src/llm/embeddings.js";
import { extractJson } from "../../src/llm/gateway.js";
import { ModelRegistry, parseModelSpec } from "../../src/llm/model-registry.js";
import { PriceBook } from "../../src/llm/pricing.js";
import { rankScore } from "../../src/memory/memory-service.js";

const rubric: Rubric = {
  passThreshold: 7.5,
  criteria: [
    { id: "a", description: "", weight: 3, blocking: true },
    { id: "b", description: "", weight: 1, blocking: false },
  ],
};
const review = (a: number, b: number, extra: Partial<CriticReview> = {}): CriticReview => ({
  ...mockPassingReview(rubric),
  criteria: [
    { criterionId: "a", score: a, rationale: "" },
    { criterionId: "b", score: b, rationale: "" },
  ],
  ...extra,
});

describe("critic scoring", () => {
  it("computes a weighted score and passes above threshold", () => {
    expect(scoreReview(review(8, 6), rubric)).toMatchObject({ weightedScore: 7.5, passed: true });
  });
  it("fails when a blocking criterion is below 5 even if the average passes", () => {
    const r: Rubric = { ...rubric, passThreshold: 3 };
    expect(scoreReview(review(4, 10), r).passed).toBe(false);
  });
  it("fails when the reviewer reports blocking issues", () => {
    expect(scoreReview(review(9, 9, { blockingIssues: ["fabricated source"] }), rubric).passed).toBe(false);
  });
  it("treats unscored criteria as zero and reports them", () => {
    const res = scoreReview({ ...review(9, 9), criteria: [{ criterionId: "a", score: 9, rationale: "" }] }, rubric);
    expect(res.missing).toEqual(["b"]);
    expect(res.passed).toBe(false);
  });
});

describe("dependency helpers", () => {
  const items = [
    { id: "c", dependsOn: ["b"] },
    { id: "a", dependsOn: [] },
    { id: "b", dependsOn: ["a"] },
  ];
  it("orders dependencies first", () => {
    expect(topoSort(items).map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
  it("detects cycles", () => {
    expect(findCycle(items)).toBeNull();
    expect(findCycle([{ id: "x", dependsOn: ["y"] }, { id: "y", dependsOn: ["x"] }])).toEqual(["x", "y", "x"]);
  });
  it("finds duplicate ids and unknown references", () => {
    expect(duplicateIds([{ id: "a" }, { id: "b" }, { id: "a" }])).toEqual(["a"]);
    expect(unknownRefs(["a", "z", "z"], ["a"])).toEqual(["z"]);
  });
  it("flags URLs that are not in the research evidence", () => {
    expect(uncitedUrls(["https://a.com/x/", "https://evil.com", null], ["https://A.com/x"])).toEqual(["https://evil.com"]);
  });
});

describe("memory ranking", () => {
  const base = { similarity: 0.8, outcomeScore: 0, kind: "lesson" as const, usageCount: 1, createdAt: new Date() };
  it("prefers memories that worked", () => {
    expect(rankScore({ ...base, outcomeScore: 0.8 })).toBeGreaterThan(rankScore({ ...base, outcomeScore: -0.8 }));
  });
  it("boosts recorded mistakes slightly", () => {
    expect(rankScore({ ...base, kind: "mistake" })).toBeGreaterThan(rankScore(base));
  });
  it("decays stale, never-used memories", () => {
    const old = new Date(Date.now() - 400 * 86_400_000);
    expect(rankScore({ ...base, usageCount: 0, createdAt: old })).toBeLessThan(rankScore(base));
  });
  it("hashing embedder is normalized and captures lexical similarity", () => {
    const cos = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0);
    const a = hashEmbed("edge experiment assignment latency");
    const b = hashEmbed("latency of edge experiment assignment");
    const c = hashEmbed("pricing page copywriting for marketers");
    expect(cos(a, a)).toBeCloseTo(1, 5);
    expect(cos(a, b)).toBeGreaterThan(cos(a, c));
  });
});

describe("pricing", () => {
  it("prices tokens, cache and web searches", () => {
    const book = new PriceBook();
    const cost = book.cost(
      { provider: "anthropic", model: "claude-sonnet-5" },
      { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0, webSearchRequests: 10 },
    );
    // $2 input + $1 output + $0.20 cache read + $0.10 searches
    expect(cost).toBeCloseTo(3.3, 6);
  });
  it("accepts overrides and returns 0 for unknown models", () => {
    const book = new PriceBook(JSON.stringify({ "openai:new-model": { inputPerMTok: 1, outputPerMTok: 2 } }));
    expect(book.has({ provider: "openai", model: "new-model" })).toBe(true);
    expect(book.cost({ provider: "xai", model: "unknown" }, { inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, webSearchRequests: 0 })).toBe(0);
  });
});

describe("structured output parsing", () => {
  it("strips markdown fences", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson(' {"a":2} ')).toEqual({ a: 2 });
  });
});

describe("model registry", () => {
  const env = { DATABASE_URL: "postgres://x:y@localhost/db", REDIS_URL: "redis://localhost:6379" };
  it("parses provider:model:effort specs", () => {
    expect(parseModelSpec("openai:gpt-5:low", { provider: "xai", model: "grok-4", effort: "high", maxOutputTokens: 10 })).toEqual({
      provider: "openai",
      model: "gpt-5",
      effort: "low",
      maxOutputTokens: 10,
    });
    expect(() => parseModelSpec("nope", { provider: "xai", model: "grok-4", effort: "high", maxOutputTokens: 10 })).toThrow();
  });
  it("routes every role to the mock provider in mock mode", () => {
    const registry = new ModelRegistry(loadConfig({ ...env, LLM_MODE: "mock" }));
    expect(Object.values(registry.all()).every((m) => m.provider === "mock")).toBe(true);
  });
  it("fails fast when a live role's provider key is missing", () => {
    expect(() => new ModelRegistry(loadConfig({ ...env, LLM_MODE: "live", ANTHROPIC_API_KEY: "sk-test" }))).toThrow(/API key is not set/);
  });
  it("keeps the default allocation in live mode", () => {
    const registry = new ModelRegistry(
      loadConfig({ ...env, LLM_MODE: "live", ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "b", XAI_API_KEY: "c" }),
    );
    expect(registry.get("cto")).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5" });
    expect(registry.get("cpo").provider).toBe("openai");
    expect(registry.get("researcher").provider).toBe("xai");
  });
});
