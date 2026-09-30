import { describe, expect, it } from "vitest";
import { ApiError, ThinkingLevel } from "@google/genai";
import { isSchemaRejection, retryDelayMs, shouldFallBack, thinkingConfig, withRetry } from "../../src/llm/providers/gemini.js";

const api = (status: number, message = "error") => new ApiError({ status, message });

describe("gemini provider", () => {
  it("uses a thinking level on Gemini 3+ and a token budget on Gemini 2.x", () => {
    expect(thinkingConfig("gemini-3.8-flash", "high")).toEqual({ thinkingLevel: ThinkingLevel.HIGH, includeThoughts: false });
    expect(thinkingConfig("gemini-3.1-pro-preview", "xhigh").thinkingLevel).toBe(ThinkingLevel.HIGH);
    expect(thinkingConfig("gemini-2.5-flash", "medium")).toEqual({ thinkingBudget: 4_096, includeThoughts: false });
  });

  it("retries overload, server errors and per-minute limits, but not daily quota or bad requests", () => {
    expect(retryDelayMs(api(503, "This model is currently experiencing high demand"), 0)).toBe(2_000);
    expect(retryDelayMs(api(500), 1)).toBe(6_000);
    expect(retryDelayMs(api(429, 'Quota exceeded for GenerateRequestsPerMinute. "retryDelay": "23s"'), 0)).toBe(23_500);
    expect(retryDelayMs(api(429, "Quota exceeded for metric GenerateRequestsPerDayPerProjectPerModel"), 0)).toBeNull();
    expect(retryDelayMs(api(400, "Invalid schema"), 0)).toBeNull();
    expect(retryDelayMs(api(404, "no longer available"), 0)).toBeNull();
    expect(retryDelayMs(new TypeError("fetch failed"), 0)).toBe(2_000);
    expect(retryDelayMs(api(503), 4)).toBeNull();
  });

  it("waits out a transient overload and returns the eventual answer", async () => {
    let calls = 0;
    const waits: number[] = [];
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw api(503, "high demand");
        return "ok";
      },
      undefined,
      async (ms) => void waits.push(ms),
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(waits).toHaveLength(2);
  });

  it("falls back to another model only for capacity problems", () => {
    expect(shouldFallBack(api(503, "high demand"))).toBe(true);
    expect(shouldFallBack(api(429, "GenerateRequestsPerDayPerProjectPerModel"))).toBe(true);
    expect(shouldFallBack(api(404, "no longer available to new users"))).toBe(true);
    expect(shouldFallBack(api(400, "Invalid JSON schema"))).toBe(false);
    expect(shouldFallBack(api(403, "API key not valid"))).toBe(false);
  });

  it("treats Gemini's generic 400 as a schema rejection so the request is resent with the schema in the prompt", () => {
    expect(isSchemaRejection(api(400, '{"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}'))).toBe(true);
    expect(isSchemaRejection(api(400, "The specified schema produces a constraint that has too many states for serving."))).toBe(true);
    expect(isSchemaRejection(api(429, "Request contains an invalid argument."))).toBe(false);
    expect(isSchemaRejection(api(403, "API key not valid"))).toBe(false);
  });

  it("limits retries when another model can take over", async () => {
    let calls = 0;
    await expect(withRetry(async () => (calls++, Promise.reject(api(503))), undefined, async () => undefined, 1)).rejects.toBeInstanceOf(ApiError);
    expect(calls).toBe(2);
  });

  it("gives up after the last retry with the original error", async () => {
    let calls = 0;
    await expect(withRetry(async () => (calls++, Promise.reject(api(503, "still busy"))), undefined, async () => undefined)).rejects.toThrow("still busy");
    expect(calls).toBe(5);
  });
});
