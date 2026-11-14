import { and, desc, eq, inArray } from "drizzle-orm";
import type { ActionDecision, ActionOutcome, IntegrationId, ToolRisk } from "@vsos/shared";
import { approvals, products, toolInvocations, type Database } from "@vsos/db";
import { AppError, NotFoundError } from "../errors.js";
import type { Logger } from "../logger.js";
import type { EventBus } from "../services/events.js";
import type { WorkflowStore } from "../services/workflow-store.js";
import type { AssetStore } from "../services/assets.js";
import type { ConnectionService } from "./connections.js";
import { findSecrets, hashInput, stableJson } from "./guards.js";
import type { KillSwitch } from "./kill-switch.js";
import { maxRisk, minMode, type PolicyService } from "./policy.js";
import type { ToolRegistry } from "./registry.js";
import type { TrailService } from "./trail.js";
import type { ActionContext, AnyToolDefinition, Credentials, ExecuteContext, GatewayResult } from "./types.js";

type InvocationRow = typeof toolInvocations.$inferSelect;

export interface ActionRequest {
  toolId: string;
  input: unknown;
  rationale: string;
  /** Deterministic key; defaults to run/task/tool + input hash. The same key never executes twice. */
  idempotencyKey?: string;
  preApprovedByApprovalId?: string | null;
}

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * The only path from an agent's intent to the outside world. For every request, in order:
 *  1. idempotency (same key → same result, never a second execution)
 *  2. schema validation (a hallucinated or malformed input is rejected, not "fixed")
 *  3. kill switch
 *  4. role allowlist (least privilege)
 *  5. universal + tool guards (secrets, unsafe paths, protected branches…) — violations block outright
 *  6. dynamic risk assessment (escalate for sensitive inputs, never de-escalate)
 *  7. rate limit
 *  8. autonomy policy (configurable, clamped by hard floors) and earned trust
 *  9. CEO approval when required (with an exact preview of what will happen)
 * 10. execution (live only when ACTIONS_MODE=live and credentials exist; otherwise simulated and labelled)
 * Every step is written to `tool_invocations`; successful changes go to the change log.
 */
export class ActionGateway {
  constructor(
    private readonly db: Database,
    private readonly registry: ToolRegistry,
    private readonly policies: PolicyService,
    private readonly connections: ConnectionService,
    private readonly killSwitch: KillSwitch,
    private readonly trail: TrailService,
    private readonly store: WorkflowStore,
    private readonly events: EventBus,
    private readonly log: Logger,
    private readonly options: { mode: "mock" | "live" },
    private readonly assets?: AssetStore,
  ) {}

  /** Everything a tool may use at execution/preflight time. Credentials stay inside the orchestrator. */
  private executeContext(ctx: ActionContext, conn: { creds: Credentials; settings: Record<string, unknown> }, invocationId: string | null): ExecuteContext {
    return {
      ...ctx,
      creds: conn.creds,
      settings: conn.settings,
      credentialsFor: async (id) => (await this.connections.resolve(this.registry.integration(id), ctx.productId)).creds,
      storeAsset: async (file) => {
        if (!this.assets) throw new Error("No asset store configured");
        return this.assets.saveFile({ ...file, productId: ctx.productId, runId: ctx.runId, taskId: ctx.taskId, toolInvocationId: invocationId });
      },
      ventureSettings: async () => {
        if (!ctx.productId) return null;
        const [p] = await this.db.select({ settings: products.settings }).from(products).where(eq(products.id, ctx.productId));
        return (p?.settings as Record<string, unknown> | undefined) ?? null;
      },
      saveCloudState: async (patch) => {
        if (!ctx.productId) return;
        const [p] = await this.db.select({ settings: products.settings }).from(products).where(eq(products.id, ctx.productId));
        const settings = (p?.settings ?? {}) as Record<string, unknown>;
        const cloud = { ...((settings.cloud as Record<string, unknown> | undefined) ?? {}), ...patch };
        await this.db.update(products).set({ settings: { ...settings, cloud } }).where(eq(products.id, ctx.productId));
      },
    };
  }

  /** True when this integration has usable credentials (venture vault, studio vault, or environment). */
  async integrationConnected(integrationId: IntegrationId, productId: string): Promise<boolean> {
    const conn = await this.connections.resolve(this.registry.integration(integrationId), productId);
    return conn.source !== null;
  }

  async request(req: ActionRequest, ctx: ActionContext): Promise<GatewayResult> {
    const tool = this.registry.tool(req.toolId);
    const parsed = tool.input.safeParse(req.input);
    const inputForHash = parsed.success ? parsed.data : req.input;
    const key = req.idempotencyKey ?? `${ctx.runId ?? "none"}:${ctx.taskId ?? "none"}:${tool.id}:${hashInput(inputForHash).slice(0, 16)}`;

    const [existing] = await this.db.select().from(toolInvocations).where(eq(toolInvocations.idempotencyKey, key));
    if (existing) return this.continueExisting(existing, tool, ctx);

    const base = {
      productId: ctx.productId,
      runId: ctx.runId,
      taskId: ctx.taskId,
      agentRole: ctx.agentRole,
      toolId: tool.id,
      integration: tool.integration,
      risk: tool.risk,
      effectiveRisk: tool.risk,
      category: tool.category,
      idempotencyKey: key,
      input: (parsed.success ? parsed.data : { invalid: req.input }) as Record<string, unknown>,
      inputHash: hashInput(inputForHash),
      rationale: req.rationale,
    };

    // 2. Schema validation — never try to "repair" an invalid action.
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`);
      return this.deny(base, "denied_guard", `Invalid input for ${tool.id}: ${issues.join("; ")}`, issues);
    }
    const input = parsed.data;

    // 3. Kill switch.
    const ks = await this.killSwitch.state();
    if (ks.engaged) return this.deny(base, "denied_kill_switch", `Kill switch engaged${ks.reason ? `: ${ks.reason}` : ""}`);

    // 3b. Live mode never fakes an outcome: a tool that cannot really run is refused (with the reason), not simulated.
    if (this.options.mode === "live") {
      const conn = await this.connections.resolve(this.registry.integration(tool.integration), ctx.productId);
      if (!tool.execute) return this.deny(base, "denied_policy", `${tool.title} is not available yet: the ${tool.integration} integration has no live adapter in this version. Nothing was done.`);
      if (conn.source === null) return this.deny(base, "denied_policy", `${tool.integration} is not connected: add its credentials (Integrations → ${tool.integration}) to use ${tool.title}. Nothing was done.`);
    }

    // 4. Least privilege.
    if (ctx.agentRole && !tool.allowedRoles.includes(ctx.agentRole)) {
      return this.deny(base, "denied_role", `Role "${ctx.agentRole}" may not use ${tool.id}`);
    }

    // 5. Guards: universal secret scan + tool-specific checks.
    const violations = [...findSecrets(stableJson(input), "Action input"), ...(tool.guards?.(input, ctx) ?? [])];
    if (violations.length) return this.deny(base, "denied_guard", `Blocked by ${violations.length} guard(s)`, violations);

    // 5b. Preflight: guards that need the connection (settings/credentials), checked before anyone is asked.
    if (tool.preflight) {
      const conn = await this.connections.resolve(this.registry.integration(tool.integration), ctx.productId);
      if (conn.source !== null) {
        const pre = await tool.preflight(input, this.executeContext(ctx, conn, null));
        if (pre.length) return this.deny(base, "denied_guard", `Blocked by ${pre.length} preflight check(s)`, pre);
      }
    }

    // 6. Dynamic risk.
    const assessment = tool.assessRisk?.(input, ctx) ?? { factors: [] };
    const effectiveRisk: ToolRisk = assessment.escalateTo ? maxRisk(tool.risk, assessment.escalateTo) : tool.risk;
    const withRisk = { ...base, effectiveRisk, riskFactors: assessment.factors, preview: this.safePreview(tool, input, ctx) };
    if (effectiveRisk === "forbidden") return this.deny(withRisk, "denied_policy", "Forbidden action", assessment.factors);

    // 7. Rate limit.
    if (tool.rateLimitPerHour && (await this.policies.executionsLastHour(tool.id, ctx.productId)) >= tool.rateLimitPerHour) {
      return this.deny(withRisk, "denied_rate_limit", `Rate limit of ${tool.rateLimitPerHour}/hour reached for ${tool.id}`);
    }

    // 8. Policy and trust.
    const policy = await this.policies.resolve(tool, effectiveRisk, ctx.productId);
    // An input-specific escalation (auth/billing/migrations, large diffs…) always needs a human, whatever trust exists.
    if (effectiveRisk !== tool.risk) policy.effectiveMode = minMode(policy.effectiveMode, "always_ask");
    if (policy.effectiveMode === "never") return this.deny(withRisk, "denied_policy", `Policy ${policy.source} blocks this action`);

    let decision: ActionDecision | null = null;
    let reason = "";
    if (policy.effectiveMode === "auto") {
      decision = "auto_policy";
      reason = `Automatic by policy ${policy.source} (${effectiveRisk})`;
    } else if (req.preApprovedByApprovalId && (effectiveRisk === "reversible" || effectiveRisk === "sandbox" || effectiveRisk === "read")) {
      // The CEO approved the artifact this action is built from; it covers reversible follow-ups only.
      const approval = await this.store.getApproval(req.preApprovedByApprovalId).catch(() => null);
      if (approval?.status === "approved") {
        decision = "gate_approved";
        reason = `Covered by the CEO's approval of "${approval.title}"`;
      }
    }
    if (!decision && policy.effectiveMode === "earned_trust") {
      const trust = await this.policies.trust(tool, ctx.productId, policy);
      if (trust.auto) {
        decision = "auto_trust";
        reason = trust.reason;
      } else {
        reason = trust.reason;
      }
    }

    const [row] = await this.db
      .insert(toolInvocations)
      .values({ ...withRisk, status: decision ? "approved" : "proposed", decision, decisionReason: reason || `Policy ${policy.source}: ${policy.effectiveMode}` })
      .returning();

    // 9. CEO approval.
    if (!decision) return this.askCeo(row!, tool, policy.effectiveMode, reason);

    // 10. Execute.
    return this.execute(row!, tool, ctx);
  }

  /** Resolves a request whose invocation already exists (resume after approval, retries, duplicate proposals). */
  private async continueExisting(row: InvocationRow, tool: AnyToolDefinition, ctx: ActionContext): Promise<GatewayResult> {
    if (row.status === "succeeded" || row.status === "failed" || row.status === "rolled_back") {
      return { state: "executed", invocationId: row.id, status: row.status === "succeeded" ? "succeeded" : "failed", output: row.output ?? null, error: row.error };
    }
    if (row.status === "denied") return { state: "denied", invocationId: row.id, reason: row.decisionReason ?? "denied" };
    // (decisionReason for CEO rejections is "CEO rejected: <note>", so callers can learn from it on replay too.)
    if (row.status === "awaiting_approval" && row.approvalId) {
      const approval = await this.store.getApproval(row.approvalId);
      if (approval.status === "pending") return { state: "awaiting_approval", invocationId: row.id, approvalId: approval.id };
      if (approval.status !== "approved") {
        await this.db
          .update(toolInvocations)
          .set({ status: "denied", decision: "ceo_rejected", decisionReason: approval.decisionNote ? `CEO rejected: ${approval.decisionNote}` : "CEO rejected" })
          .where(eq(toolInvocations.id, row.id));
        await this.emit(row, "action.rejected", `CEO rejected ${tool.title}`);
        return { state: "denied", invocationId: row.id, reason: approval.decisionNote ? `CEO rejected: ${approval.decisionNote}` : "CEO rejected" };
      }
      // Re-check the kill switch at execution time: approvals are not a bypass.
      const ks = await this.killSwitch.state();
      if (ks.engaged) return { state: "denied", invocationId: row.id, reason: "Kill switch engaged" };
      await this.db
        .update(toolInvocations)
        .set({ status: "approved", decision: "ceo_approved", decisionReason: `Approved by the CEO${approval.decisionNote ? `: ${approval.decisionNote}` : ""}` })
        .where(eq(toolInvocations.id, row.id));
      const [fresh] = await this.db.select().from(toolInvocations).where(eq(toolInvocations.id, row.id));
      return this.execute(fresh!, tool, ctx);
    }
    if (row.status === "approved") return this.execute(row, tool, ctx);
    // proposed / executing (crash mid-flight): never re-run blindly — surface it for a human.
    return { state: "denied", invocationId: row.id, reason: `Invocation is in state "${row.status}"; resolve it from the action log` };
  }

  private async askCeo(row: InvocationRow, tool: AnyToolDefinition, mode: string, reason: string): Promise<GatewayResult> {
    const approval = await this.store.createApproval({
      dedupeKey: `action:${row.id}`,
      productId: row.productId ?? (await this.anyProductId()),
      runId: row.runId,
      taskId: row.taskId,
      type: "action",
      requestedBy: row.agentRole ?? "critic",
      title: `${tool.title}: ${tool.summarize(row.input)}`,
      summary: `${row.rationale ?? ""}\n\nWhy you are asked: ${reason || mode}. Risk: ${row.effectiveRisk}${row.riskFactors.length ? ` (${row.riskFactors.join("; ")})` : ""}.`.trim(),
      payload: {
        markdown: row.preview,
        action: {
          invocationId: row.id,
          toolId: tool.id,
          integration: tool.integration,
          risk: row.effectiveRisk,
          riskFactors: row.riskFactors,
          policyReason: reason || mode,
          executionMode: this.options.mode,
        },
      },
    });
    await this.db.update(toolInvocations).set({ status: "awaiting_approval", approvalId: approval.id }).where(eq(toolInvocations.id, row.id));
    await this.emit(row, "approval.requested", `CEO approval requested: ${tool.title}`, { approvalId: approval.id, type: "action" });
    return { state: "awaiting_approval", invocationId: row.id, approvalId: approval.id };
  }

  private async execute(row: InvocationRow, tool: AnyToolDefinition, ctx: ActionContext): Promise<GatewayResult> {
    const integration = this.registry.integration(tool.integration);
    const conn = await this.connections.resolve(integration, row.productId);
    const live = this.options.mode === "live" && !!tool.execute && conn.source !== null;
    const executionMode = live ? "live" : "mock";
    const started = new Date();
    await this.db.update(toolInvocations).set({ status: "executing", startedAt: started, executionMode }).where(eq(toolInvocations.id, row.id));

    let output: Record<string, unknown> | null = null;
    let error: string | null = null;
    try {
      const raw = live
        ? await withTimeout(
            tool.execute!(row.input, this.executeContext({ ...ctx, productId: row.productId, runId: row.runId, taskId: row.taskId }, conn, row.id)),
            tool.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            tool.id,
          )
        : tool.mock(row.input, ctx);
      const checked = tool.output.safeParse(raw);
      if (!checked.success) throw new Error(`Unexpected output from ${tool.id}: ${checked.error.issues[0]?.message ?? "invalid"}`);
      output = checked.data as Record<string, unknown>;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }

    const finished = new Date();
    await this.db
      .update(toolInvocations)
      .set({ status: error ? "failed" : "succeeded", output, error, finishedAt: finished, durationMs: finished.getTime() - started.getTime() })
      .where(eq(toolInvocations.id, row.id));

    if (!error && row.productId && tool.recordChange) {
      const change = tool.recordChange(row.input, output);
      if (change) {
        await this.trail.recordChange({
          ...change,
          productId: row.productId,
          summary: `${change.summary}${executionMode === "mock" ? "\n\n(simulated: ACTIONS_MODE=mock or integration not connected)" : ""}`,
          authorizedBy: authorizedBy(row.decision),
          rollback: tool.rollback?.(row.input, output) ?? null,
          toolInvocationId: row.id,
          runId: row.runId,
          taskId: row.taskId,
          agentRole: row.agentRole,
          status: executionMode === "mock" ? "proposed" : "applied",
        });
      }
    }
    await this.emit(
      row,
      error ? "action.failed" : "action.succeeded",
      `${tool.title} ${error ? `failed: ${error}` : "succeeded"}${executionMode === "mock" ? " (simulated)" : ""}`,
      { invocationId: row.id, executionMode, decision: row.decision },
    );
    if (error) this.log.warn({ toolId: tool.id, invocationId: row.id, error }, "action failed");
    return { state: "executed", invocationId: row.id, status: error ? "failed" : "succeeded", output, error };
  }

  private async deny(values: Record<string, unknown> & { idempotencyKey: string; toolId: string }, decision: ActionDecision, reason: string, violations: string[] = []): Promise<GatewayResult> {
    const [row] = await this.db
      .insert(toolInvocations)
      .values({ ...(values as typeof toolInvocations.$inferInsert), status: "denied", decision, decisionReason: reason, guardViolations: violations })
      .returning();
    await this.emit(row!, "action.denied", `Blocked ${values.toolId}: ${reason}`, { decision, violations });
    return { state: "denied", invocationId: row!.id, reason };
  }

  private safePreview(tool: AnyToolDefinition, input: unknown, ctx: ActionContext): string {
    try {
      return tool.preview(input, ctx);
    } catch (err) {
      return `Preview unavailable: ${(err as Error).message}`;
    }
  }

  private async emit(row: InvocationRow, type: string, message: string, data: Record<string, unknown> = {}) {
    await this.events.emit({ productId: row.productId, runId: row.runId, taskId: row.taskId, agentRole: row.agentRole, type, message, data: { toolId: row.toolId, ...data } });
  }

  private async anyProductId(): Promise<string> {
    throw new AppError("Studio-wide actions that need approval must be attached to a venture", "invalid_action", 400);
  }

  // ─── Management API ───────────────────────────────────────────────────────

  /** Executes a runless action after the CEO approved it (runs resume through the graph instead). */
  async executeApproved(approvalId: string): Promise<GatewayResult | null> {
    const [row] = await this.db.select().from(toolInvocations).where(eq(toolInvocations.approvalId, approvalId));
    if (!row) return null;
    return this.continueExisting(row, this.registry.tool(row.toolId), {
      productId: row.productId,
      runId: row.runId,
      taskId: row.taskId,
      agentRole: row.agentRole,
      product: null,
    });
  }

  /** CEO feedback on an executed action. "bad" immediately resets earned trust for that tool and venture. */
  async setOutcome(invocationId: string, outcome: ActionOutcome, note: string | null) {
    const [row] = await this.db.select().from(toolInvocations).where(eq(toolInvocations.id, invocationId));
    if (!row) throw new NotFoundError("Action", invocationId);
    if (!["succeeded", "failed", "rolled_back"].includes(row.status)) throw new AppError("Only executed actions can be judged", "conflict", 409);
    await this.db.update(toolInvocations).set({ outcome, outcomeNote: note }).where(eq(toolInvocations.id, invocationId));
    await this.emit(row, `action.outcome.${outcome}`, `CEO judged ${row.toolId} as ${outcome}${note ? `: ${note}` : ""}`, { invocationId });
  }

  async markRolledBack(invocationId: string, note: string) {
    await this.db.update(toolInvocations).set({ status: "rolled_back", outcome: "bad", outcomeNote: note }).where(eq(toolInvocations.id, invocationId));
  }

  /** Pending action approvals whose invocations are still waiting (for dashboards / sanity checks). */
  async pendingForRun(runId: string) {
    return this.db
      .select({ id: toolInvocations.id, approvalId: toolInvocations.approvalId })
      .from(toolInvocations)
      .innerJoin(approvals, eq(approvals.id, toolInvocations.approvalId))
      .where(and(eq(toolInvocations.runId, runId), eq(toolInvocations.status, "awaiting_approval"), inArray(approvals.status, ["pending"])))
      .orderBy(desc(toolInvocations.createdAt));
  }
}

function authorizedBy(decision: ActionDecision | null): string {
  switch (decision) {
    case "ceo_approved":
      return "ceo";
    case "gate_approved":
      return "ceo (artifact approval)";
    case "auto_trust":
      return "policy:earned_trust";
    case "auto_policy":
      return "policy:auto";
    default:
      return "unknown";
  }
}

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)))]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
