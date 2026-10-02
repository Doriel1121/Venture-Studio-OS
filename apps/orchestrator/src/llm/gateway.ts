import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { llmUsage, type Database } from "@vsos/db";
import { StructuredOutputError } from "../errors.js";
import { diagnoseFailure } from "../health/diagnosis.js";
import type { Logger } from "../logger.js";
import type { BudgetService } from "../services/budget.js";
import type { EventBus, LivePulse } from "../services/events.js";
import type { PriceBook } from "./pricing.js";
import {
  emptyUsage,
  type CallAttribution,
  type LlmProvider,
  type ModelRef,
  type ProviderName,
  type StructuredRequest,
  type TokenUsage,
  type WebResearchRequest,
  type WebResearchResult,
} from "./types.js";

const MAX_REPAIR_ATTEMPTS = 2;
/** Answer tokens a fallback model must have room for beyond the prompt. */
const FALLBACK_ANSWER_RESERVE = 12_000;

const LENGTH_NOTE = `<length_limit>
Your previous answer was cut off before the JSON was complete (it ran out of room, or deliberated too long). Think briefly, then write the complete JSON directly, more compactly: keep every required field and every list at its minimum size, use short sentences, never repeat items or sentences, and close every bracket. If an issue in the review seems already satisfied, keep that part as it is instead of deliberating.
</length_limit>`;

export interface StructuredResult<T> {
  data: T;
  usage: TokenUsage;
  costUsd: number;
  model: string;
  repairs: number;
}

/** Strips markdown fences some models wrap around JSON despite instructions. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return JSON.parse(fenced ? fenced[1]! : trimmed);
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 30)
    .map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
}

/**
 * The single entry point for every model call. Responsibilities:
 * provider routing, pre-flight budget guard, schema validation with self-repair,
 * and per-call usage/cost accounting (llm_usage + budget ledger + activity feed).
 */
export class ModelGateway {
  private readonly schemaCache = new WeakMap<z.ZodType, Record<string, unknown>>();

  constructor(
    private readonly providers: Partial<Record<ProviderName, LlmProvider>>,
    private readonly prices: PriceBook,
    private readonly budget: BudgetService,
    private readonly db: Database,
    private readonly events: EventBus,
    private readonly log: Logger,
    /** MODEL_FALLBACK: used when a call's own model is out of quota, rate limited or overloaded (e.g. a local Ollama model). */
    private readonly fallback: ModelRef | null = null,
  ) {}

  private provider(name: ProviderName): LlmProvider {
    const p = this.providers[name];
    if (!p) throw new Error(`Provider "${name}" is not configured`);
    return p;
  }

  private jsonSchema(schema: z.ZodType): Record<string, unknown> {
    let cached = this.schemaCache.get(schema);
    if (!cached) {
      cached = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>;
      this.schemaCache.set(schema, cached);
    }
    return cached;
  }

  async generate<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    let model = req.model;
    await this.budget.assertCanSpend(
      req.attribution.productId,
      req.attribution.runId,
      this.prices.estimate(req.model, req.system.length + req.user.length),
    );

    // Once an answer was cut off, every later prompt (including validation repairs) keeps the length instruction.
    let base = req.user;
    let user = base;
    let totalUsage = emptyUsage();
    let totalCost = 0;
    let lastError = "";
    let shortened = false;

    for (let attempt = 0; attempt <= MAX_REPAIR_ATTEMPTS; attempt++) {
      const started = Date.now();
      const call = async (m: ModelRef) => {
        const live = this.livePulse(req, m, attempt > 0 || shortened ? `${req.label ?? "Writing"} (retrying)` : (req.label ?? "Writing"));
        try {
          return await this.provider(m.provider).generateStructured({
            model: m,
            system: req.system,
            user,
            jsonSchema: this.jsonSchema(req.schema),
            schemaName: req.schemaName,
            zodSchema: req.schema as z.ZodType<unknown>,
            signal: req.signal,
            mock: req.mock,
            onProgress: live.progress,
          });
        } finally {
          live.done();
        }
      };
      let result;
      try {
        result = await call(model);
      } catch (err) {
        const next = this.fallbackFor(model, err, req.system.length + user.length);
        if (!next) throw err;
        const from = `${model.provider}:${model.model}`;
        const to = `${next.provider}:${next.model}`;
        await this.events.emit({
          productId: req.attribution.productId,
          runId: req.attribution.runId,
          taskId: req.attribution.taskId,
          agentRole: req.attribution.agentRole,
          type: "llm.fallback",
          message: `${from} unavailable (${diagnoseFailure(err).category.replace("_", " ")}): using ${to}`,
          data: { from, to },
        });
        model = next;
        result = await call(model);
      }
      if (result.degraded) this.log.warn({ schema: req.schemaName, model: `${model.provider}:${model.model}`, reason: result.degraded }, "structured output ran without its schema");
      const cost = await this.record(model, result.model, result.usage, req.attribution, Date.now() - started);
      totalUsage = add(totalUsage, result.usage);
      totalCost += cost;

      // Cut off at the output limit: one more try asking for a tighter answer (often a model stuck repeating itself).
      if (result.truncated) {
        const where = `${model.provider}:${model.model}`;
        if (shortened) throw new StructuredOutputError(`Output truncated twice at the ${model.maxOutputTokens}-token limit (${where})`, "truncated");
        shortened = true;
        this.log.warn(
          { schema: req.schemaName, model: where, outputTokens: result.usage.outputTokens, answerChars: result.text.length, thinkingChars: result.thinkingChars, promptChars: result.promptChars, tail: result.text.slice(-400) },
          "structured output truncated; retrying with a request for a shorter answer",
        );
        // Opt-in diagnostics (local only, never stored in the database): the exact prompt, to replay a failure.
        if (process.env.VSOS_DUMP_PROMPTS) dumpPrompt(req.schemaName, req.system, user);
        // The retry also reasons less: long deliberation is what runs out the budget (or loops).
        model = { ...model, effort: "low" };
        base = `${req.user}\n\n${LENGTH_NOTE}`;
        user = base;
        attempt--;
        continue;
      }

      let candidate: unknown;
      try {
        candidate = extractJson(result.text);
      } catch (err) {
        lastError = `Response was not valid JSON: ${(err as Error).message}`;
        user = repairPrompt(base, result.text, lastError);
        continue;
      }
      const parsed = req.schema.safeParse(candidate);
      if (parsed.success) {
        return { data: parsed.data, usage: totalUsage, costUsd: totalCost, model: result.model, repairs: attempt };
      }
      lastError = formatIssues(parsed.error);
      this.log.warn({ schema: req.schemaName, attempt, issues: lastError }, "structured output failed validation");
      user = repairPrompt(base, result.text, lastError);
    }
    throw new StructuredOutputError(`${req.schemaName}: output invalid after ${MAX_REPAIR_ATTEMPTS} repairs`, lastError);
  }

  /**
   * Live status for one model call of a run: "waiting" at once, then "writing" with streamed progress at most once a
   * second, and "done" at the end. Ephemeral (never stored); calls outside a run report nothing.
   */
  private livePulse(req: StructuredRequest<unknown>, model: ModelRef, label: string) {
    const a = req.attribution;
    if (!a.runId || model.provider === "mock") return { progress: undefined, done: () => undefined };
    const startedAt = new Date().toISOString();
    const send = (phase: LivePulse["phase"], answerChars = 0, thinkingChars = 0) =>
      void this.events.pulse({ productId: a.productId, runId: a.runId, taskId: a.taskId, agentRole: a.agentRole, message: label, data: { phase, label, step: req.step ?? null, model: `${model.provider}:${model.model}`, startedAt, answerChars, thinkingChars } });
    send("waiting");
    let last = 0;
    let latest: [number, number] = [0, 0];
    return {
      progress: (answerChars: number, thinkingChars: number) => {
        latest = [answerChars, thinkingChars];
        if (Date.now() - last < 1_000) return;
        last = Date.now();
        send("writing", answerChars, thinkingChars);
      },
      done: () => send("done", ...latest),
    };
  }

  /** The fallback model for a failed call, when the failure is temporary capacity (quota / rate limit / overload). */
  private fallbackFor(model: ModelRef, err: unknown, promptChars: number): ModelRef | null {
    const fb = this.fallback;
    const provider = fb ? this.providers[fb.provider] : undefined;
    if (!fb || !provider || (fb.provider === model.provider && fb.model === model.model)) return null;
    // Quota / rate limits only: an overload passes in minutes, and the run's automatic retry on the same model beats
    // a much weaker model.
    if (!["quota_daily", "rate_limited"].includes(diagnoseFailure(err).category)) return null;
    // A small local context cannot hold a large artifact: the prompt plus room for a real answer must fit, or the
    // fallback would grind for many minutes only to be cut off.
    if (provider.contextWindow && promptChars / 3.5 + FALLBACK_ANSWER_RESERVE > provider.contextWindow) {
      this.log.info({ model: `${model.provider}:${model.model}`, fallback: `${fb.provider}:${fb.model}`, promptTokens: Math.round(promptChars / 3.5) }, "fallback skipped: request does not fit the fallback model's context window");
      return null;
    }
    return { ...fb, maxOutputTokens: model.maxOutputTokens };
  }

  /** Records an embedding batch that did not go through generate(). Budget is checked by the caller first. */
  async recordEmbedding(ref: ModelRef, usage: TokenUsage, productId: string | null, latencyMs: number): Promise<number> {
    return this.record(
      ref,
      ref.model,
      usage,
      { productId, runId: null, taskId: null, agentRole: null, purpose: "embed" },
      latencyMs,
    );
  }

  async webResearch(req: WebResearchRequest): Promise<WebResearchResult> {
    const provider = this.provider(req.model.provider);
    if (!provider.webResearch) throw new Error(`Provider "${req.model.provider}" does not support web research`);
    await this.budget.assertCanSpend(
      req.attribution.productId,
      req.attribution.runId,
      this.prices.estimate(req.model, req.query.length + req.instructions.length) + req.maxSearches * 0.01,
    );
    const started = Date.now();
    const result = await provider.webResearch(req);
    await this.record(req.model, result.model, result.usage, req.attribution, Date.now() - started);
    return { dossier: result.dossier, sources: result.sources };
  }

  private async record(
    ref: ModelRef,
    servedModel: string,
    usage: TokenUsage,
    attribution: CallAttribution,
    latencyMs: number,
  ): Promise<number> {
    if (!this.prices.has(ref)) {
      this.log.warn({ model: `${ref.provider}:${ref.model}` }, "model has no price entry; cost recorded as 0 — set MODEL_PRICING_JSON");
    }
    const costUsd = this.prices.cost(ref, usage);
    await this.db.insert(llmUsage).values({
      productId: attribution.productId,
      runId: attribution.runId,
      taskId: attribution.taskId,
      agentRole: attribution.agentRole,
      provider: ref.provider,
      model: servedModel,
      inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
      outputTokens: usage.outputTokens,
      costUsd,
      latencyMs,
    });
    if (attribution.productId && costUsd > 0) {
      await this.budget.recordSpend({
        productId: attribution.productId,
        category: "llm",
        amountUsd: costUsd,
        description: `${attribution.purpose} call (${ref.provider}:${ref.model})`,
        ref: { runId: attribution.runId, taskId: attribution.taskId, agentRole: attribution.agentRole },
      });
    }
    await this.events.emit({
      productId: attribution.productId,
      runId: attribution.runId,
      taskId: attribution.taskId,
      agentRole: attribution.agentRole,
      type: "llm.call",
      message: `${attribution.purpose} · ${ref.provider}:${servedModel} · $${costUsd.toFixed(4)}`,
      data: { ...usage, costUsd, latencyMs, purpose: attribution.purpose },
    });
    return costUsd;
  }
}

function dumpPrompt(schemaName: string, system: string, user: string): void {
  try {
    const dir = join(process.cwd(), ".debug", "prompts");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${schemaName}-${Date.now()}.json`), JSON.stringify({ system, user }), "utf8");
  } catch {
    // diagnostics only
  }
}

function repairPrompt(original: string, badOutput: string, issues: string): string {
  return `${original}

<previous_attempt_rejected>
Your previous response did not satisfy the required JSON schema. Return the COMPLETE corrected JSON object
(not a diff), fixing every issue below while keeping all valid content.

Validation issues:
${issues}

Previous response (truncated):
${badOutput.slice(0, 6000)}
</previous_attempt_rejected>`;
}

function add(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    webSearchRequests: a.webSearchRequests + b.webSearchRequests,
  };
}
