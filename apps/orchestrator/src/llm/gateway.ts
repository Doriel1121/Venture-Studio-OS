import { z } from "zod";
import { llmUsage, type Database } from "@vsos/db";
import { StructuredOutputError } from "../errors.js";
import type { Logger } from "../logger.js";
import type { BudgetService } from "../services/budget.js";
import type { EventBus } from "../services/events.js";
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
    const provider = this.provider(req.model.provider);
    await this.budget.assertCanSpend(
      req.attribution.productId,
      req.attribution.runId,
      this.prices.estimate(req.model, req.system.length + req.user.length),
    );

    let user = req.user;
    let totalUsage = emptyUsage();
    let totalCost = 0;
    let lastError = "";

    for (let attempt = 0; attempt <= MAX_REPAIR_ATTEMPTS; attempt++) {
      const started = Date.now();
      const result = await provider.generateStructured({
        model: req.model,
        system: req.system,
        user,
        jsonSchema: this.jsonSchema(req.schema),
        schemaName: req.schemaName,
        zodSchema: req.schema as z.ZodType<unknown>,
        signal: req.signal,
        mock: req.mock,
      });
      const cost = await this.record(req.model, result.model, result.usage, req.attribution, Date.now() - started);
      totalUsage = add(totalUsage, result.usage);
      totalCost += cost;

      let candidate: unknown;
      try {
        candidate = extractJson(result.text);
      } catch (err) {
        lastError = `Response was not valid JSON: ${(err as Error).message}`;
        user = repairPrompt(req.user, result.text, lastError);
        continue;
      }
      const parsed = req.schema.safeParse(candidate);
      if (parsed.success) {
        return { data: parsed.data, usage: totalUsage, costUsd: totalCost, model: result.model, repairs: attempt };
      }
      lastError = formatIssues(parsed.error);
      this.log.warn({ schema: req.schemaName, attempt, issues: lastError }, "structured output failed validation");
      user = repairPrompt(req.user, result.text, lastError);
    }
    throw new StructuredOutputError(`${req.schemaName}: output invalid after ${MAX_REPAIR_ATTEMPTS} repairs`, lastError);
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
