import { describe, expect, it } from "vitest";
import { CohereProvider } from "../../src/llm/providers/cohere.js";

/** A Cohere stream that reasons without end, and throws AbortError when closed early (as the SDK does). */
function runawayStream(onAbort: () => void) {
  let i = 0;
  return {
    [Symbol.asyncIterator]() {
      return {
        next: async () => {
          i++;
          return { done: false, value: { type: "content-delta", delta: { message: { content: { thinking: "x".repeat(2_000) } } } } };
        },
        return: async () => {
          onAbort();
          throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
        },
      };
    },
    get chunks() {
      return i;
    },
  };
}

const req = (effort: "low" | "high") => ({
  model: { provider: "cohere" as const, model: "command-a-plus-05-2026", effort, maxOutputTokens: 64_000 },
  system: "s",
  user: "u",
  jsonSchema: { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
  schemaName: "t",
  zodSchema: undefined as never,
});

describe("cohere stream guards", () => {
  it("stops a model that reasons far past its budget without answering, and reports it as cut off (not a failure)", async () => {
    let closed = false;
    const stream = runawayStream(() => (closed = true));
    const p = new CohereProvider("test");
    (p as unknown as { client: unknown }).client = { chatStream: async () => stream };
    const out = await p.generateStructured(req("high"));
    expect(out).toMatchObject({ truncated: true, stopReason: "THINKING_OVERRUN", text: "" });
    expect(closed).toBe(true);
    // Cap: max(3x the 3,000-token budget, 15k tokens) ≈ 52.5k characters: stopped right after it, not at the limit.
    expect(out.thinkingChars).toBeGreaterThan(52_000);
    expect(out.thinkingChars).toBeLessThan(56_000);
  });
});
