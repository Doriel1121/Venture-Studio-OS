import { eq } from "drizzle-orm";
import { z } from "zod";
import { systemSettings, type Database } from "@vsos/db";
import type { Logger } from "../logger.js";
import { ModelRegistry, type ModelSlot } from "../llm/model-registry.js";
import type { LlmProvider, ProviderName } from "../llm/types.js";
import type { EventBus } from "../services/events.js";
import { AppError } from "../errors.js";
import { diagnoseFailure, type Diagnosis } from "./diagnosis.js";

export const MODEL_STATUSES = ["ok", "degraded", "quota_exhausted", "no_quota", "retired", "auth", "error"] as const;
export type ModelStatus = (typeof MODEL_STATUSES)[number];

export interface ModelHealth {
  provider: ProviderName;
  model: string;
  slots: ModelSlot[];
  status: ModelStatus;
  title: string;
  detail: string | null;
  /** A model the studio just verified answers, proposed to replace this one. */
  suggestion: string | null;
  checkedAt: string;
}

export interface HealthReport {
  checkedAt: string;
  models: ModelHealth[];
  /** Switches the studio applied on its own (only with autoSwitch on). */
  autoSwitched: Array<{ slot: ModelSlot; from: string; to: string }>;
}

export const ModelPolicySchema = z.object({
  /** Replace a retired / zero-quota model with a verified same-provider model automatically (logged, reversible). */
  autoSwitch: z.boolean().default(false),
});
export type ModelPolicy = z.infer<typeof ModelPolicySchema>;

const KEY_OVERRIDES = "model_overrides";
const KEY_HEALTH = "model_health";
const KEY_POLICY = "model_policy";

/** Models worth trying when a Gemini model is broken, best first. The fallback chain is added in front. */
const GEMINI_CANDIDATES = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-flash", "gemini-2.5-flash"];
/** Broken statuses that need a different model (waiting will not fix them). */
const NEEDS_SWITCH: ModelStatus[] = ["retired", "no_quota"];

export function statusFor(d: Diagnosis): ModelStatus {
  switch (d.category) {
    case "model_retired":
      return "retired";
    case "quota_daily":
      return d.retry === "never" ? "no_quota" : "quota_exhausted";
    case "rate_limited":
    case "overloaded":
    case "network":
      return "degraded";
    case "auth":
      return "auth";
    default:
      return "error";
  }
}

const HealthProbeSchema = z.object({ ok: z.boolean() });

/**
 * Studio self-diagnosis for models: probes every configured model on a schedule, tells the CEO in plain language
 * which ones stopped working and which verified model can replace them, and applies a switch as a runtime override
 * (never by editing .env). The switch is automatic only when the CEO turned autoSwitch on, and only for models that
 * can no longer answer at all (retired, zero quota) with a replacement from the same provider that just answered.
 */
export class ModelHealthService {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Database,
    private readonly models: ModelRegistry,
    private readonly providers: Partial<Record<ProviderName, LlmProvider>>,
    private readonly events: EventBus,
    private readonly log: Logger,
    private readonly options: { live: boolean; geminiFallbacks: string[] },
  ) {}

  private async read<T>(key: string): Promise<T | null> {
    const [row] = await this.db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, key));
    return (row?.value as T | undefined) ?? null;
  }

  private async write(key: string, value: Record<string, unknown>): Promise<void> {
    await this.db.insert(systemSettings).values({ key, value }).onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedAt: new Date() } });
  }

  /** Applies stored switches to the registry. Cheap; called at startup and before each job (multi-process safe). */
  async loadOverrides(): Promise<Record<string, string>> {
    const overrides = (await this.read<Record<string, string>>(KEY_OVERRIDES)) ?? {};
    const errors = this.models.applyOverrides(overrides);
    if (errors.length) this.log.warn({ errors }, "some model overrides could not be applied");
    return overrides;
  }

  async policy(): Promise<ModelPolicy> {
    return ModelPolicySchema.parse((await this.read(KEY_POLICY)) ?? {});
  }

  async setPolicy(input: Partial<ModelPolicy>): Promise<ModelPolicy> {
    const policy = ModelPolicySchema.parse({ ...(await this.policy()), ...input });
    await this.write(KEY_POLICY, policy);
    await this.events.emit({ productId: null, type: "system.model_policy", message: `Automatic model switching ${policy.autoSwitch ? "enabled" : "disabled"}`, data: policy });
    return policy;
  }

  async lastReport(): Promise<HealthReport | null> {
    return this.read<HealthReport>(KEY_HEALTH);
  }

  /** One real request to the model, bypassing retries and fallbacks. Null means it answered. */
  async probe(provider: ProviderName, model: string): Promise<Diagnosis | null> {
    const p = this.providers[provider];
    if (!p) return diagnoseFailure(new AppError(`No API key configured for ${provider}`, "auth", 401));
    try {
      if (p.probe) await p.probe(model);
      else {
        await p.generateStructured({
          model: { provider, model, effort: "low", maxOutputTokens: 512 },
          system: "Health check.",
          user: 'Return {"ok": true}.',
          jsonSchema: z.toJSONSchema(HealthProbeSchema, { target: "draft-7" }) as Record<string, unknown>,
          schemaName: "health_check",
          zodSchema: HealthProbeSchema,
          signal: AbortSignal.timeout(45_000),
        });
      }
      return null;
    } catch (err) {
      return diagnoseFailure(err);
    }
  }

  /** First candidate that answers, for a broken model. Only same-provider models (the key is known to exist). */
  private async findReplacement(provider: ProviderName, broken: string, hint: string | null, tried: Map<string, Diagnosis | null>): Promise<string | null> {
    if (provider !== "gemini") return null;
    const candidates = [...new Set([hint, ...this.options.geminiFallbacks, ...GEMINI_CANDIDATES].filter((m): m is string => !!m && m !== broken))].slice(0, 5);
    for (const model of candidates) {
      const key = `${provider}:${model}`;
      if (!tried.has(key)) tried.set(key, await this.probe(provider, model));
      if (tried.get(key) === null) return model;
    }
    return null;
  }

  /** Probes every configured model once, stores the report, and alerts (or switches) when something broke. */
  async check(): Promise<HealthReport> {
    const checkedAt = new Date().toISOString();
    if (!this.options.live) {
      const report: HealthReport = { checkedAt, models: [], autoSwitched: [] };
      await this.write(KEY_HEALTH, report as unknown as Record<string, unknown>);
      return report;
    }
    const previous = await this.lastReport();
    const bySlot = this.models.describe();
    const groups = new Map<string, { provider: ProviderName; model: string; slots: ModelSlot[] }>();
    for (const s of bySlot) {
      if (s.provider === "mock") continue;
      const key = `${s.provider}:${s.model}`;
      const g = groups.get(key) ?? { provider: s.provider, model: s.model, slots: [] };
      g.slots.push(s.slot);
      groups.set(key, g);
    }

    const tried = new Map<string, Diagnosis | null>();
    const results: ModelHealth[] = [];
    for (const [key, g] of groups) {
      const d = await this.probe(g.provider, g.model);
      tried.set(key, d);
      const status: ModelStatus = d ? statusFor(d) : "ok";
      const suggestion = d && NEEDS_SWITCH.includes(status) ? await this.findReplacement(g.provider, g.model, d.suggestedModel, tried) : null;
      results.push({ provider: g.provider, model: g.model, slots: g.slots, status, title: d ? d.title : "Answering normally", detail: d?.detail ?? null, suggestion, checkedAt });
    }

    const autoSwitched: HealthReport["autoSwitched"] = [];
    const policy = await this.policy();
    if (policy.autoSwitch) {
      for (const r of results.filter((x) => NEEDS_SWITCH.includes(x.status) && x.suggestion)) {
        for (const slot of r.slots) {
          await this.setOverride(slot, `${r.provider}:${r.suggestion}`, { verified: true, reason: `automatic: ${r.model} is ${r.status.replace("_", " ")}` });
          autoSwitched.push({ slot, from: `${r.provider}:${r.model}`, to: `${r.provider}:${r.suggestion}` });
        }
      }
    }

    const report: HealthReport = { checkedAt, models: results, autoSwitched };
    await this.write(KEY_HEALTH, report as unknown as Record<string, unknown>);
    // Alert once per change of state, not on every check.
    const before = new Map((previous?.models ?? []).map((m) => [`${m.provider}:${m.model}`, m.status]));
    for (const r of results.filter((x) => x.status !== "ok" && x.status !== "degraded")) {
      if (before.get(`${r.provider}:${r.model}`) === r.status) continue;
      await this.events.emit({
        productId: null,
        type: "models.unhealthy",
        message: `${r.provider}:${r.model} (${r.slots.join(", ")}): ${r.title}.${r.suggestion ? ` Verified replacement: ${r.suggestion} (Settings → Models).` : ""}`,
        data: { model: `${r.provider}:${r.model}`, status: r.status, slots: r.slots, suggestion: r.suggestion },
      });
    }
    this.log.info({ models: results.map((r) => `${r.model}=${r.status}`), autoSwitched: autoSwitched.length }, "model health check");
    return report;
  }

  /**
   * Switches one slot to another model (runtime override), or back to .env with `spec` null. A new model must answer
   * a probe first, so a switch can never move an agent onto a model that is broken too.
   */
  async setOverride(slot: ModelSlot, spec: string | null, meta: { verified?: boolean; reason?: string } = {}): Promise<Record<string, string>> {
    if (!ModelRegistry.slots().includes(slot)) throw new AppError(`Unknown model slot ${slot}`, "validation_error", 400);
    const overrides = (await this.read<Record<string, string>>(KEY_OVERRIDES)) ?? {};
    const before = this.models.get(slot);
    if (spec) {
      const ref = this.models.resolve(slot, spec);
      if (!this.models.hasKey(ref.provider)) throw new AppError(`No API key configured for ${ref.provider}`, "validation_error", 400);
      if (!meta.verified && this.options.live) {
        const d = await this.probe(ref.provider, ref.model);
        if (d) throw new AppError(`${ref.provider}:${ref.model} did not answer the check: ${d.title}`, "model_unavailable", 409, d);
      }
      overrides[slot] = `${ref.provider}:${ref.model}:${ref.effort}`;
    } else {
      delete overrides[slot];
    }
    await this.write(KEY_OVERRIDES, overrides);
    this.models.applyOverrides(overrides);
    const after = this.models.get(slot);
    await this.events.emit({
      productId: null,
      type: "system.model_override",
      message: `Model for ${slot}: ${before.provider}:${before.model} → ${after.provider}:${after.model}${meta.reason ? ` (${meta.reason})` : spec ? " (CEO)" : " (reset to .env)"}`,
      data: { slot, from: `${before.provider}:${before.model}`, to: `${after.provider}:${after.model}`, reason: meta.reason ?? "ceo" },
    });
    return overrides;
  }

  start(intervalMs: number, firstDelayMs = 20_000): void {
    if (intervalMs <= 0 || !this.options.live) return;
    const schedule = (delay: number) => {
      this.timer = setTimeout(() => {
        void this.check()
          .catch((err) => this.log.error({ err }, "model health check failed"))
          .finally(() => schedule(intervalMs));
      }, delay);
      this.timer.unref?.();
    };
    schedule(firstDelayMs);
  }

  stop(): void {
    clearTimeout(this.timer);
  }
}
