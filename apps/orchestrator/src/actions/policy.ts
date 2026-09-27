import { and, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { AutonomyMode, ToolRisk } from "@vsos/shared";
import { autonomyPolicies, toolInvocations, type Database } from "@vsos/db";
import type { AnyToolDefinition } from "./types.js";

export const RISK_ORDER: ToolRisk[] = ["read", "sandbox", "reversible", "irreversible", "forbidden"];
export const MODE_ORDER: AutonomyMode[] = ["never", "always_ask", "earned_trust", "auto"];

export const maxRisk = (a: ToolRisk, b: ToolRisk): ToolRisk => (RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b);
export const minMode = (...modes: AutonomyMode[]): AutonomyMode =>
  modes.reduce((lo, m) => (MODE_ORDER.indexOf(m) < MODE_ORDER.indexOf(lo) ? m : lo), "auto" as AutonomyMode);

/** Default policy per effective risk (used when no configured row matches). */
export const DEFAULT_MODE: Record<ToolRisk, AutonomyMode> = {
  read: "auto",
  sandbox: "auto",
  reversible: "earned_trust",
  irreversible: "always_ask",
  forbidden: "never",
};

/**
 * Hard ceiling per risk — configuration can never exceed it:
 * irreversible actions can at most earn trust (never plain "auto"); forbidden is always never.
 */
export const RISK_CEILING: Record<ToolRisk, AutonomyMode> = {
  read: "auto",
  sandbox: "auto",
  reversible: "auto",
  irreversible: "earned_trust",
  forbidden: "never",
};

export interface PolicyRow {
  scope: string;
  mode: AutonomyMode;
  trustThreshold: number;
  maxAutoPerDay: number;
  cooldownHours: number;
  reconfirmEvery: number;
  productId: string | null;
}

export const DEFAULT_LIMITS = { trustThreshold: 5, maxAutoPerDay: 10, cooldownHours: 24, reconfirmEvery: 20 };

export interface ResolvedPolicy extends Omit<PolicyRow, "productId" | "scope" | "mode"> {
  /** The scope that matched ('default' when none). */
  source: string;
  configuredMode: AutonomyMode;
  /** After applying the tool's maxAutonomy and the risk ceiling. */
  effectiveMode: AutonomyMode;
}

const specificity = (scope: string) => (scope.startsWith("tool:") ? 4 : scope.startsWith("category:") ? 3 : scope.startsWith("risk:") ? 2 : scope === "*" ? 1 : 0);

/** Pure resolution (unit-tested): most specific scope wins; on a tie the product row beats the studio row. */
export function resolvePolicy(rows: PolicyRow[], tool: AnyToolDefinition, effectiveRisk: ToolRisk, productId: string | null): ResolvedPolicy {
  const matches = rows.filter(
    (r) =>
      (r.productId === productId || r.productId === null) &&
      (r.scope === "*" || r.scope === `tool:${tool.id}` || r.scope === `category:${tool.category}` || r.scope === `risk:${effectiveRisk}`),
  );
  matches.sort((a, b) => specificity(b.scope) - specificity(a.scope) || (a.productId ? -1 : 1) - (b.productId ? -1 : 1));
  const row = matches[0];
  const configuredMode = row?.mode ?? DEFAULT_MODE[effectiveRisk];
  return {
    source: row ? `${row.productId ? "venture" : "studio"}:${row.scope}` : "default",
    configuredMode,
    effectiveMode: minMode(configuredMode, tool.maxAutonomy, RISK_CEILING[effectiveRisk]),
    trustThreshold: row?.trustThreshold ?? DEFAULT_LIMITS.trustThreshold,
    maxAutoPerDay: row?.maxAutoPerDay ?? DEFAULT_LIMITS.maxAutoPerDay,
    cooldownHours: row?.cooldownHours ?? DEFAULT_LIMITS.cooldownHours,
    reconfirmEvery: row?.reconfirmEvery ?? DEFAULT_LIMITS.reconfirmEvery,
  };
}

export interface TrustRecord {
  status: string;
  outcome: string;
  decision: string | null;
  finishedAt: Date | null;
}

export interface TrustEvaluation {
  auto: boolean;
  streak: number;
  threshold: number;
  reason: string;
}

/**
 * Earned trust (pure, unit-tested). `history` = executed invocations of this tool for this venture, newest first.
 * Automatic only when ALL hold:
 *  - the last `threshold` executions all succeeded and none was judged "bad"
 *  - no failure / rollback / bad outcome within the cooldown window
 *  - fewer than `maxAutoPerDay` automatic executions in the last 24h
 *  - fewer than `reconfirmEvery` automatic executions since a human last approved one
 */
export function evaluateTrust(history: TrustRecord[], policy: ResolvedPolicy, autoLast24h: number, now = new Date()): TrustEvaluation {
  let streak = 0;
  for (const h of history) {
    if (h.status === "succeeded" && h.outcome !== "bad") streak++;
    else break;
  }
  const base = { streak, threshold: policy.trustThreshold };
  const lastProblem = history.find((h) => h.status !== "succeeded" || h.outcome === "bad");
  if (lastProblem?.finishedAt && now.getTime() - lastProblem.finishedAt.getTime() < policy.cooldownHours * 3_600_000) {
    return { ...base, auto: false, reason: `cooling down after a failed or bad action (${policy.cooldownHours}h)` };
  }
  if (streak < policy.trustThreshold) {
    return { ...base, auto: false, reason: `track record ${streak}/${policy.trustThreshold} successful actions` };
  }
  if (autoLast24h >= policy.maxAutoPerDay) {
    return { ...base, auto: false, reason: `daily automatic limit reached (${policy.maxAutoPerDay})` };
  }
  let autoSinceHuman = 0;
  for (const h of history) {
    if (h.decision === "auto_trust") autoSinceHuman++;
    else if (h.decision === "ceo_approved" || h.decision === "gate_approved") break;
  }
  if (autoSinceHuman >= policy.reconfirmEvery) {
    return { ...base, auto: false, reason: `periodic human re-confirmation (every ${policy.reconfirmEvery} automatic actions)` };
  }
  return { ...base, auto: true, reason: `earned trust: ${streak} consecutive successful actions (threshold ${policy.trustThreshold})` };
}

/** Database-backed policy + trust lookups. */
export class PolicyService {
  constructor(private readonly db: Database) {}

  async rows(productId: string | null): Promise<PolicyRow[]> {
    return this.db
      .select({
        scope: autonomyPolicies.scope,
        mode: autonomyPolicies.mode,
        trustThreshold: autonomyPolicies.trustThreshold,
        maxAutoPerDay: autonomyPolicies.maxAutoPerDay,
        cooldownHours: autonomyPolicies.cooldownHours,
        reconfirmEvery: autonomyPolicies.reconfirmEvery,
        productId: autonomyPolicies.productId,
      })
      .from(autonomyPolicies)
      .where(productId ? or(eq(autonomyPolicies.productId, productId), isNull(autonomyPolicies.productId)) : isNull(autonomyPolicies.productId));
  }

  async resolve(tool: AnyToolDefinition, effectiveRisk: ToolRisk, productId: string | null): Promise<ResolvedPolicy> {
    return resolvePolicy(await this.rows(productId), tool, effectiveRisk, productId);
  }

  async trust(tool: AnyToolDefinition, productId: string | null, policy: ResolvedPolicy): Promise<TrustEvaluation> {
    const scope = and(eq(toolInvocations.toolId, tool.id), productId ? eq(toolInvocations.productId, productId) : isNull(toolInvocations.productId));
    const history = await this.db
      .select({ status: toolInvocations.status, outcome: toolInvocations.outcome, decision: toolInvocations.decision, finishedAt: toolInvocations.finishedAt })
      .from(toolInvocations)
      .where(and(scope, inArray(toolInvocations.status, ["succeeded", "failed", "rolled_back"])))
      .orderBy(desc(toolInvocations.finishedAt))
      .limit(Math.max(policy.trustThreshold, policy.reconfirmEvery) + 5);
    const [auto] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(toolInvocations)
      .where(and(scope, eq(toolInvocations.decision, "auto_trust"), gte(toolInvocations.createdAt, new Date(Date.now() - 86_400_000))));
    return evaluateTrust(history, policy, auto?.n ?? 0);
  }

  /** Executions of this tool for this venture in the last hour (rate limit). */
  async executionsLastHour(toolId: string, productId: string | null): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(toolInvocations)
      .where(
        and(
          eq(toolInvocations.toolId, toolId),
          productId ? eq(toolInvocations.productId, productId) : isNull(toolInvocations.productId),
          inArray(toolInvocations.status, ["executing", "succeeded", "failed"]),
          gte(toolInvocations.createdAt, new Date(Date.now() - 3_600_000)),
        ),
      );
    return row?.n ?? 0;
  }
}
