import { describe, expect, it } from "vitest";
import { ApiError } from "@google/genai";
import { AppError, StructuredOutputError } from "../../src/errors.js";
import { diagnoseFailure, nextPacificMidnight } from "../../src/health/diagnosis.js";
import { recoveryPlan } from "../../src/health/recovery.js";
import { statusFor } from "../../src/health/model-health.js";
import { loadConfig } from "../../src/config.js";
import { ModelRegistry } from "../../src/llm/model-registry.js";
import { healPolicy } from "../../src/heal/dispatch.js";
import { sreActions } from "../../src/agents/sre/actions.js";
import { sreMock } from "../../src/agents/sre/mock.js";
import { sampleContext, sampleIncident } from "../../src/agents/testing/sample-context.js";

const gemini = (status: number, message: string) => new ApiError({ status, message });
const NOW = new Date("2026-09-28T12:00:00.000Z");

describe("failure diagnosis", () => {
  it("recognises a retired model and the replacement the provider names", () => {
    const d = diagnoseFailure(gemini(404, "This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3.1-pro-preview for the latest features."), NOW);
    expect(d).toMatchObject({ category: "model_retired", retry: "never", suggestedModel: "gemini-3.1-pro-preview" });
  });

  it("reads the status from a JSON error body when the SDK does not expose it", () => {
    const d = diagnoseFailure(new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'), NOW);
    expect(d).toMatchObject({ category: "overloaded", retry: "later" });
    expect(new Date(d.retryAt!).getTime() - NOW.getTime()).toBe(120_000);
  });

  it("tells a daily quota (retry after reset) from a model with no quota on the plan (never)", () => {
    expect(diagnoseFailure(gemini(429, "Quota exceeded for metric generate_content_free_tier_requests, GenerateRequestsPerDayPerProjectPerModel"), NOW)).toMatchObject({ category: "quota_daily", retry: "later" });
    expect(diagnoseFailure(gemini(429, "You exceeded your current quota, please check your plan and billing details. limit: 0"), NOW)).toMatchObject({ category: "quota_daily", retry: "never" });
    expect(diagnoseFailure(gemini(429, "Quota exceeded for GenerateRequestsPerMinute"), NOW).category).toBe("rate_limited");
  });

  it("finds the daily quota id deep in a long Gemini error (not only in the first lines)", () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: `You exceeded your current quota, please check your plan and billing details. ${"x".repeat(700)} Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-2.5-flash`,
        details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }],
      },
    });
    const d = diagnoseFailure(new Error(body), NOW);
    expect(d).toMatchObject({ category: "quota_daily", retry: "later" });
    expect(d.detail.length).toBeLessThanOrEqual(600);
    // Zero quota wins over the PerDay id: waiting never helps.
    expect(diagnoseFailure(new Error(body.replace("limit: 20", "limit: 0")), NOW).retry).toBe("never");
  });

  it("classifies truncation, bad keys and missing upstream work as needing a decision", () => {
    expect(diagnoseFailure(new StructuredOutputError("Gemini output was truncated; raise maxOutputTokens for this role"), NOW)).toMatchObject({ category: "truncated", retry: "later" }); // a fresh attempt usually completes
    expect(diagnoseFailure(gemini(403, "API key not valid"), NOW)).toMatchObject({ category: "auth", retry: "never" });
    expect(diagnoseFailure(new AppError("CTO requires approved work from: cpo", "missing_upstream", 409), NOW)).toMatchObject({ category: "missing_upstream", retry: "never" });
  });

  it("schedules the quota retry just after midnight Pacific", () => {
    const at = nextPacificMidnight(NOW);
    expect(at.getTime()).toBeGreaterThan(NOW.getTime());
    expect(new Date(at.toLocaleString("en-US", { timeZone: "America/Los_Angeles" })).getHours()).toBe(0);
  });
});

describe("run recovery plan", () => {
  it("backs off 2 → 10 → 30 minutes and then stops", () => {
    const d = diagnoseFailure(gemini(503, "high demand"), NOW);
    const delays = [0, 1, 2].map((n) => (recoveryPlan(d, n, NOW).at!.getTime() - NOW.getTime()) / 60_000);
    expect(delays).toEqual([2, 10, 30]);
    expect(recoveryPlan(d, 3, NOW).retry).toBe(false);
  });

  it("never retries blindly when a decision is needed", () => {
    expect(recoveryPlan(diagnoseFailure(gemini(404, "is no longer available"), NOW), 0, NOW).retry).toBe(false);
  });
});

describe("model health", () => {
  it("maps diagnoses to model states", () => {
    expect(statusFor(diagnoseFailure(gemini(404, "no longer available")))).toBe("retired");
    expect(statusFor(diagnoseFailure(gemini(429, "exceeded your current quota. limit: 0")))).toBe("no_quota");
    expect(statusFor(diagnoseFailure(gemini(503, "busy")))).toBe("degraded");
  });

  it("applies runtime overrides over .env and falls back when they are removed", () => {
    const env: Record<string, string> = { DATABASE_URL: "postgres://x/y", REDIS_URL: "redis://localhost:6379", LLM_MODE: "live", GEMINI_API_KEY: "test-key" };
    for (const slot of ModelRegistry.slots()) env[`MODEL_${slot.toUpperCase()}`] = "gemini:gemini-2.5-pro:high";
    const models = new ModelRegistry(loadConfig(env));
    expect(models.applyOverrides({ cpo: "gemini:gemini-3.8-flash", cdo: "anthropic:claude-sonnet-5" })).toEqual(["cdo: no API key for anthropic"]);
    expect(models.get("cpo")).toMatchObject({ model: "gemini-3.8-flash", effort: "high" });
    expect(models.describe().find((s) => s.slot === "cpo")?.source).toBe("override");
    models.applyOverrides({});
    expect(models.get("cpo").model).toBe("gemini-2.5-pro");
  });
});

describe("auto-healing", () => {
  it("asks by default and only acts automatically on severe incidents", () => {
    expect(healPolicy({})).toEqual({ mode: "ask", minSeverity: "high", dailyCap: 2, costLimitUsd: 5, maxAttempts: 2 });
  });

  it("reproduces first (must fail), then proves the fix (must pass), then opens a draft PR", () => {
    const ctx = sampleContext({ incident: sampleIncident(), product: { ...sampleContext().product, repoUrl: "https://github.com/acme/app" } });
    const actions = sreActions(sreMock(ctx), ctx, { gateApprovalId: "gate" });
    expect(actions.map((a) => [a.toolId, a.expect ?? "pass"])).toEqual([
      ["sandbox.run_checks", "fail"],
      ["sandbox.run_checks", "pass"],
      ["github.propose_change", "pass"],
    ]);
    const [repro, full] = actions as Array<{ input: { files: Array<{ path: string }> } }>;
    expect(repro!.input.files).toHaveLength(1);
    expect(full!.input.files.length).toBeGreaterThan(1);
    expect((actions[2]!.input as { draft: boolean; labels: string[] }).draft).toBe(true);
    expect((actions[2]!.input as { labels: string[] }).labels).toContain("vsos-heal");
  });
});
