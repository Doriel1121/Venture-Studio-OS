import { AppError, ModelRefusalError, RunInterruptedError, StructuredOutputError } from "../errors.js";

export const FAILURE_CATEGORIES = [
  "model_retired",
  "quota_daily",
  "rate_limited",
  "overloaded",
  "network",
  "interrupted",
  "auth",
  "truncated",
  "invalid_output",
  "refused",
  "missing_upstream",
  "unknown",
] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

/** What the studio can do about a failure without a human. */
export type RetryPolicy = "later" | "never";

export interface Diagnosis {
  category: FailureCategory;
  /** One line for the CEO. */
  title: string;
  explanation: string;
  /** What fixes it (and who: the studio automatically, or the CEO). */
  fix: string;
  retry: RetryPolicy;
  /** When an automatic retry makes sense, earliest time to try again. */
  retryAt: string | null;
  /** Model the provider suggested instead of a retired one, when it named one. */
  suggestedModel: string | null;
  /** Raw provider message, trimmed (no secrets: providers do not echo keys). */
  detail: string;
}

const RETRY_LATER_MS: Partial<Record<FailureCategory, number>> = {
  overloaded: 2 * 60_000,
  rate_limited: 90_000,
  network: 60_000,
  interrupted: 10_000,
  // A cut-off answer usually completes on a fresh attempt (each part of a large artifact is written separately).
  truncated: 30_000,
  invalid_output: 30_000,
};

/** HTTP status from any provider SDK error, or from a JSON error body in the message. */
export function statusOf(err: unknown): number | null {
  const e = err as { status?: unknown; statusCode?: unknown } | null;
  for (const v of [e?.status, e?.statusCode]) if (typeof v === "number" && v >= 100 && v < 600) return v;
  const message = err instanceof Error ? err.message : String(err ?? "");
  const code = /"code"\s*:\s*(\d{3})/.exec(message)?.[1] ?? /\b(?:status|HTTP)\s*(\d{3})\b/i.exec(message)?.[1];
  return code ? Number(code) : null;
}

/** Midnight Pacific time, when Gemini free-tier daily quotas reset (with a 5-minute margin). */
export function nextPacificMidnight(now = new Date()): Date {
  const pacific = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const offsetMs = now.getTime() - pacific.getTime();
  const midnight = new Date(pacific);
  midnight.setHours(24, 5, 0, 0);
  return new Date(midnight.getTime() + offsetMs);
}

/**
 * Classifies a run failure. Deterministic (no model call): provider status codes and messages are enough, and
 * the result drives both the automatic recovery and what the dashboard tells the CEO.
 */
export function diagnoseFailure(err: unknown, now = new Date()): Diagnosis {
  // Classify on the full message (providers put the quota id deep in the error details); trim only for display.
  const message = err instanceof Error ? err.message : String(err ?? "Unknown error");
  const detail = message.slice(0, 600);
  const status = statusOf(err);
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const make = (category: FailureCategory, title: string, explanation: string, fix: string, extra: Partial<Diagnosis> = {}): Diagnosis => {
    const later = RETRY_LATER_MS[category];
    return { category, title, explanation, fix, retry: later ? "later" : "never", retryAt: later ? at(later) : null, suggestedModel: null, detail, ...extra };
  };

  if (err instanceof AppError && err.code === "missing_upstream") {
    return make("missing_upstream", "An earlier stage has no approved output", detail, "Approve the missing upstream artifact (or run that stage first), then retry.");
  }
  if (err instanceof RunInterruptedError) {
    return make("interrupted", "The run was interrupted", "The studio process stopped while this step was running (a restart, deploy or crash).", "Nothing to do: the studio resumes it automatically from the last completed step.");
  }
  if (err instanceof ModelRefusalError) {
    return make("refused", "The model refused the request", detail, "Rephrase the mission goal or instructions, or switch this role to another model.");
  }
  if (err instanceof StructuredOutputError && /truncat/i.test(message)) {
    return make("truncated", "The answer was cut off", "The model hit its output limit before finishing the artifact, also on the automatic retry that asked for a shorter answer.", "Retry (models often finish on another attempt), narrow the mission (fewer files / work items), or switch this role to another model in Settings → Models.");
  }

  if (status === 404 && /no longer available|not found|is not supported|does not exist|deprecated/i.test(message)) {
    const suggested = /use (?:models\/)?([a-z0-9][a-z0-9.\-]+)/i.exec(message)?.[1] ?? null;
    return make("model_retired", "The configured model is no longer available", "The provider retired this model or does not offer it to this API key.", "Switch the affected roles to a working model in Settings → Models (the studio proposes one it has verified), then retry.", {
      suggestedModel: suggested,
    });
  }
  if (status === 401 || status === 403 || /api key not valid|invalid api key|permission denied|unauthori[sz]ed/i.test(message)) {
    return make("auth", "The provider rejected the API key", "The key is invalid, revoked, or lacks access to this model.", "Check the provider API key in .env, then retry.");
  }
  if (status === 429) {
    // Zero quota on the plan ("limit: 0"): waiting never helps, even when the quota id says PerDay.
    if (/limit:\s*0\b/i.test(message) && !/PerMinute/i.test(message)) {
      return make("quota_daily", "This model has no quota on your plan", "The provider allows zero requests for this model on the current plan (common for Pro models on free tiers).", "Switch the affected roles to a model your plan includes in Settings → Models, or enable billing.", {
        retry: "never",
        retryAt: null,
      });
    }
    if (/PerDay|per day|daily/i.test(message)) {
      return make("quota_daily", "Daily free quota used up", "The provider's daily request allowance for this model is exhausted.", "Wait for the quota reset (the studio retries automatically after it), switch the role to another model, or enable billing.", {
        retry: "later",
        retryAt: nextPacificMidnight(now).toISOString(),
      });
    }
    return make("rate_limited", "Rate limit reached", "Too many requests per minute for this model.", "Nothing to do: the studio retries automatically in a moment.");
  }
  if (status !== null && status >= 500) {
    return make("overloaded", "The model provider is overloaded", "The provider answered with a temporary server error (high demand).", "Nothing to do: the studio retries automatically with a backup model.");
  }
  if (/fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|network/i.test(message)) {
    return make("network", "Network error reaching the provider", "The request did not reach the provider or the connection dropped.", "Nothing to do: the studio retries automatically.");
  }
  if (err instanceof StructuredOutputError) {
    return make("invalid_output", "The model returned unusable output", detail, "The studio retries once automatically; if it repeats, switch the role to a stronger model.");
  }
  return make("unknown", "The run failed", detail, "Open the run to see where it stopped, then retry. If it repeats, report it.");
}
