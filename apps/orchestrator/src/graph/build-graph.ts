import { END, START, StateGraph, interrupt, type BaseCheckpointSaver } from "@langchain/langgraph";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { AgentRole } from "@vsos/shared";
import { approvals, changeLog, incidents, products, repoRevisions, type Database } from "@vsos/db";
import { loadProductSnapshot, loadUpstream } from "../agents/context.js";
import { loadGithubSnapshot } from "../repo/github-snapshot.js";
import { loadRevisionDiff } from "../repo/github-diff.js";
import { isGroundingRedirect, resolveGroundingUrls } from "../llm/grounding.js";
import { diagnoseFailure } from "../health/diagnosis.js";
import { CODE_BOUND_APPROVALS } from "../repo/revisions.js";
import type { RunInput } from "./engine.js";
import type { CriticVerdict } from "../agents/critic.js";
import { splitFindings } from "../agents/common.js";
import type { AgentExecutor } from "../agents/executor.js";
import { AGENTS, getAgent } from "../agents/registry.js";
import type { AgentContext, AnyAgentDefinition, FigmaContext, IncidentContext, ProductSnapshot, RevisionContext } from "../agents/types.js";
import { AppError } from "../errors.js";
import type { CallAttribution } from "../llm/types.js";
import type { Logger } from "../logger.js";
import type { MemoryService } from "../memory/memory-service.js";
import type { BudgetService } from "../services/budget.js";
import type { EventBus } from "../services/events.js";
import type { TaskRow, WorkflowStore } from "../services/workflow-store.js";
import type { ActionGateway } from "../actions/gateway.js";
import type { ActionOutcomeSummary } from "../actions/types.js";
import { ensureStageIntegrations } from "./provision.js";
import { WorkflowState, type WorkflowStateType, type WorkflowUpdate } from "./state.js";

export interface GraphDeps {
  db: Database;
  store: WorkflowStore;
  executor: AgentExecutor;
  memory: MemoryService;
  budget: BudgetService;
  events: EventBus;
  log: Logger;
  /** Real-world actions (Phase 5). Absent → agents' action proposals are skipped. */
  actions?: ActionGateway;
  /** HTTP for repository reads (tests inject a fake). */
  fetchImpl?: typeof fetch;
  /** GitHub token for reading private product repositories. */
  githubToken?: (productId: string) => Promise<string | undefined>;
}

/** Sandbox failures send a change set back at most this many times before it is proposed anyway (as a draft, failures visible). */
const MAX_QA_ROUNDS = 2;
/** After this many CEO rejections, an identical automated failure is not sent back to the model again. */
const MAX_IDENTICAL_REJECTION_ROUNDS = 2;
/**
 * Automatic retries of one task across all revision and QA rounds stop here and escalate the best draft. A CEO
 * rejection always buys exactly one more attempt, even past this cap.
 */
export const MAX_TOTAL_ATTEMPTS_PER_TASK = 6;

/** The strongest draft of the current round, kept so an escalation shows it instead of the last (possibly worse) one. */
export interface BestDraft {
  key: string;
  output: Record<string, unknown>;
  verdict: CriticVerdict;
}

/** Passing the deterministic checks beats failing them; then fewer blocking issues; then the critic's score. */
export function isBetterDraft(a: CriticVerdict, b: CriticVerdict): boolean {
  if (a.passed !== b.passed) return a.passed;
  const rank = (v: CriticVerdict) => (v.source === "validation" ? 0 : 1);
  if (rank(a) !== rank(b)) return rank(a) > rank(b);
  if (a.blockingIssues.length !== b.blockingIssues.length) return a.blockingIssues.length < b.blockingIssues.length;
  return a.weightedScore > b.weightedScore;
}

export const NODES = {
  prepare: "prepare",
  act: "act",
  review: "review",
  requestApproval: "request_approval",
  awaitApproval: "await_approval",
  learn: "learn",
  performActions: "perform_actions",
  awaitAction: "await_action",
  advance: "advance",
  finalize: "finalize",
} as const;

/**
 * One generic, data-driven stage machine executes any pipeline of agents:
 *
 *   prepare → act → review ─┬─ passed ─┬─ approval required → request_approval → await_approval ─┬─ approved → learn
 *                ▲          │          └─ otherwise ─────────────────────────────────────────────┼──────────→ learn
 *                │          ├─ failed, attempts left ──→ act                                      └─ rejected → act (one attempt)
 *                │          └─ failed, attempts exhausted → request_approval (escalation: send back only; a failed review cannot be accepted)
 *   learn → advance → prepare (next stage / next Dev work item) | finalize
 */
export function buildWorkflowGraph(deps: GraphDeps, checkpointer: BaseCheckpointSaver) {
  const { store, executor, memory, events, log } = deps;

  const stage = (s: WorkflowStateType) => {
    const role = s.pipeline[s.stageIndex];
    if (!role) throw new AppError(`No stage at index ${s.stageIndex}`, "invalid_state");
    return { role, def: getAgent(role), workItem: role === "dev" ? (s.devQueue[s.devIndex] ?? null) : null };
  };
  const attribution = (s: WorkflowStateType, role: AgentRole, taskId: string | null): CallAttribution => ({
    productId: s.productId,
    runId: s.runId,
    taskId,
    agentRole: role,
    purpose: "agent",
  });
  const needsApproval = (s: WorkflowStateType, def: AnyAgentDefinition) => !!def.approval?.required && s.options.requireApprovals;

  async function buildContext(s: WorkflowStateType, def: AnyAgentDefinition, task: TaskRow): Promise<AgentContext> {
    const { workItem } = stage(s);
    const [product, upstream, ceoFeedback] = await Promise.all([
      loadProductSnapshot(deps.db, deps.budget, s.productId),
      loadUpstream(store, AGENTS, def, s.productId, s.runId),
      store.ceoFeedback(s.runId, def.role, task.id),
    ]);
    const revising = (s.verdict && !s.verdict.passed) || s.decision?.status === "rejected";
    const revision = def.role === "analyst" ? await revisionContext(s, task, product.repoUrl) : null;
    const incident = def.role === "sre" ? await incidentContext(s) : null;
    const figma = def.role === "cdo" ? await figmaContext(s, task, { id: product.id, name: product.name, repoUrl: product.repoUrl }) : null;
    const wantsCode = def.role === "cto" || def.role === "dev" || def.role === "sre";
    let codebase: AgentContext["codebase"] = null;
    if (wantsCode && product.repoUrl) {
      // The Incident Responder gets the files named in the stack trace in full.
      const hint = incident
        ? `${incident.culprit ?? ""}\n${incident.evidence ?? ""}`
        : workItem
          ? `${workItem.title}\n${workItem.description}\n${workItem.acceptanceCriteria.join("\n")}`
          : "";
      const token = await deps.githubToken?.(s.productId).catch(() => undefined);
      codebase = await loadGithubSnapshot(product.repoUrl, hint, deps.fetchImpl ?? fetch, token).catch((err: unknown) => {
        deps.log.warn({ err, repoUrl: product.repoUrl }, "could not read the product repository");
        return null;
      });
    }
    return {
      product,
      blueprint: s.blueprint ?? product.blueprint,
      run: { id: s.runId, goal: s.goal, options: s.options },
      upstream,
      workItem,
      memories: [],
      ceoFeedback,
      previousAttempt: revising && task.output && s.verdict ? { output: task.output, verdict: s.verdict } : null,
      research: (task.input.research as AgentContext["research"]) ?? null,
      codebase,
      revision,
      incident,
      figma,
      ...(await releaseContext(s, def)),
    };
  }

  /**
   * The venture's Figma file, read through the gateway (read-only, automatic, logged) once per task. Simulated reads
   * are never used: an agent must not design against invented tokens.
   */
  async function figmaContext(s: WorkflowStateType, task: TaskRow, product: { id: string; name: string; repoUrl: string | null }): Promise<FigmaContext | null> {
    const cached = task.input.figma as FigmaContext | undefined;
    if (cached) return cached;
    const [row] = await deps.db.select({ settings: products.settings }).from(products).where(eq(products.id, s.productId));
    const cfg = (row?.settings as { figma?: { fileKey?: string; fileName?: string; source?: "styles" | "variables"; pushTokens?: boolean } } | undefined)?.figma;
    if (!cfg?.fileKey || !deps.actions) return null;
    const res = await deps.actions
      .request(
        { toolId: "figma.read_file_tokens", input: { fileKey: cfg.fileKey, source: cfg.source ?? "styles" }, rationale: "Read the venture's existing design tokens before designing.", idempotencyKey: `${s.runId}:${task.id}:figma-read` },
        { productId: s.productId, runId: s.runId, taskId: task.id, agentRole: "cdo", product },
      )
      .catch((err: unknown) => (log.warn({ err }, "figma read failed"), null));
    const out = res?.state === "executed" && res.status === "succeeded" ? (res.output as { fileName: string; source: "styles" | "variables"; tokens: FigmaContext["tokens"]; simulated: boolean }) : null;
    if (!out || out.simulated) {
      await events.emit({ productId: s.productId, runId: s.runId, taskId: task.id, agentRole: "cdo", type: "figma.unavailable", message: `The Figma file could not be read${res?.state === "executed" ? `: ${res.error ?? "simulated"}` : res?.state === "denied" ? `: ${res.reason}` : ""}. The CDO designs without it.`, data: {} });
      return null;
    }
    const figma: FigmaContext = { fileKey: cfg.fileKey, fileName: out.fileName, source: out.source, tokens: out.tokens, pushTokens: cfg.pushTokens === true };
    await store.updateTask(task.id, { input: { ...task.input, figma } });
    return figma;
  }

  /** The incident a heal run fixes, with the outcome of earlier attempts (a regression means the last fix did not hold). */
  async function incidentContext(s: WorkflowStateType): Promise<IncidentContext | null> {
    const run = await store.getRun(s.runId);
    const ref = (run.input as unknown as RunInput).incident;
    if (!ref) return null;
    const [row] = await deps.db.select().from(incidents).where(eq(incidents.id, ref.id));
    if (!row) return null;
    const attempts = ((row.metadata as { healAttempts?: IncidentContext["previousAttempts"] }).healAttempts ?? []).filter((a) => a.runId !== s.runId);
    return {
      id: row.id,
      title: row.title,
      severity: row.severity,
      source: row.source,
      status: row.status,
      culprit: row.culprit,
      evidence: row.evidence ? row.evidence.slice(0, 12_000) : null,
      occurrences: row.occurrences,
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      externalUrl: row.externalUrl,
      previousAttempts: attempts,
    };
  }

  /** After a heal run's actions: link the proposed fix to the incident so a merge can resolve it. */
  async function linkIncidentFix(s: WorkflowStateType, taskId: string, output: { rootCause?: { summary?: string }; fix?: { summary?: string } }) {
    const run = await store.getRun(s.runId);
    const ref = (run.input as unknown as RunInput).incident;
    if (!ref) return;
    const [change] = await deps.db
      .select({ id: changeLog.id })
      .from(changeLog)
      .where(and(eq(changeLog.taskId, taskId), eq(changeLog.kind, "code")))
      .orderBy(desc(changeLog.createdAt))
      .limit(1);
    await deps.db
      .update(incidents)
      .set({ status: change ? "fix_proposed" : "fixing", rootCause: output.rootCause?.summary ?? null, fixSummary: output.fix?.summary ?? null, ...(change ? { fixChangeId: change.id } : {}) })
      .where(eq(incidents.id, ref.id));
    if (change) await deps.db.update(changeLog).set({ incidentId: ref.id }).where(eq(changeLog.id, change.id));
    await events.emit({ productId: s.productId, runId: s.runId, taskId, agentRole: "sre", type: change ? "heal.fix_proposed" : "heal.no_pr", message: change ? "Fix proposed as a draft PR: the incident resolves when it is merged and does not recur" : "The fix was not proposed as a PR (see the run's actions)", data: { incidentId: ref.id, changeId: change?.id ?? null } });
  }

  /**
   * The repository range for the Product Analyst: the full compare diff (patches within a budget) plus the
   * approved decisions it must judge. Loaded once per task and reused across attempts. Without GitHub access
   * it falls back to the commits and paths recorded when the revision was detected.
   */
  async function revisionContext(s: WorkflowStateType, task: TaskRow, repoUrl: string | null): Promise<RevisionContext | null> {
    const cached = task.input.revision as RevisionContext | undefined;
    if (cached) return cached;
    const run = await store.getRun(s.runId);
    const range = (run.input as unknown as RunInput).revision;
    if (!range) return null;

    const decided = await deps.db
      .select({ type: approvals.type, title: approvals.title, revisionStatus: approvals.revisionStatus })
      .from(approvals)
      .where(and(eq(approvals.productId, s.productId), eq(approvals.status, "approved"), inArray(approvals.type, [...CODE_BOUND_APPROVALS])));
    const seen = new Set<string>();
    const decisions = decided
      .filter((a) => (seen.has(`${a.type}:${a.title}`) ? false : (seen.add(`${a.type}:${a.title}`), true)))
      .map((a) => ({ type: a.type, title: a.title, stale: a.revisionStatus === "stale" }));

    const token = await deps.githubToken?.(s.productId).catch(() => undefined);
    let diff = repoUrl
      ? await loadRevisionDiff(repoUrl, { branch: range.branch, fromSha: range.beforeSha, toSha: range.sha }, deps.fetchImpl ?? fetch, token).catch((err: unknown) => {
          log.warn({ err, repoUrl }, "could not read the revision diff");
          return null;
        })
      : null;
    if (!diff) {
      const [recorded] = await deps.db.select().from(repoRevisions).where(and(eq(repoRevisions.productId, s.productId), eq(repoRevisions.commitSha, range.sha))).limit(1);
      const lines = (recorded?.commitMessage ?? "").split("\n").filter(Boolean);
      diff = {
        branch: range.branch,
        fromSha: range.beforeSha,
        toSha: range.sha,
        commits: lines.map((l) => ({ sha: l.split(" ")[0] ?? range.sha, message: l.split(" ").slice(1).join(" ") })),
        files: (recorded?.changedPaths ?? []).map((path) => ({ path, status: "modified", additions: 0, deletions: 0, patch: null })),
        truncated: true,
      };
    }
    const revision: RevisionContext = { ...diff, approvals: decisions };
    await store.updateTask(task.id, { input: { ...task.input, revision } });
    return revision;
  }

  /** Applies an approved agent's profile edit and records it with the previous values (rollback) in the change log. */
  async function applyProfilePatch(s: WorkflowStateType, def: AnyAgentDefinition, output: unknown, profile: ProductSnapshot["profile"], artifactId: string, taskId: string) {
    if (!def.profilePatch || s.decision?.status !== "approved") return;
    const result = def.profilePatch(output, profile);
    if (!result) return;
    const keys = Object.keys(result.patch) as Array<keyof typeof profile>;
    const before = Object.fromEntries(keys.map((k) => [k, profile[k]]));
    const [row] = await deps.db.select({ profile: products.profile }).from(products).where(eq(products.id, s.productId));
    await deps.db.update(products).set({ profile: { ...(row?.profile ?? {}), ...result.patch } }).where(eq(products.id, s.productId));
    await deps.db.insert(changeLog).values({
      productId: s.productId,
      kind: "data",
      status: "applied",
      title: `Product profile updated by the ${def.title}`,
      summary: result.summary,
      refs: { artifactId, approvalId: s.approvalId, fields: keys, before, after: result.patch },
      runId: s.runId,
      taskId,
      agentRole: def.role,
      authorizedBy: "gate",
      rollback: `Restore ${keys.join(" and ")} from refs.before of this change-log entry.`,
    });
    await events.emit({ productId: s.productId, runId: s.runId, taskId, agentRole: def.role, type: "profile.updated", message: result.summary, data: { artifactId, fields: keys } });
  }

  /** DevOps/QA context: every Dev change set of the run and the PRs/previews already created. */
  async function releaseContext(s: WorkflowStateType, def: AnyAgentDefinition): Promise<Pick<AgentContext, "devChanges" | "runChanges">> {
    // Dev sees its own earlier work items too: change sets of one mission are stacked (agents/dev/stack.ts).
    if (!def.dependsOn.includes("dev") && def.role !== "dev") return { devChanges: [], runChanges: [] };
    const [changeSets, changes, venture] = await Promise.all([
      store.runArtifactsOfType(s.productId, s.runId, "code_change"),
      store.runChanges(s.runId, s.productId),
      // Dev also sees the venture's earlier change sets (a "continue building" mission extends a previous one's code).
      def.role === "dev" ? store.productArtifactsOfType(s.productId, "code_change") : Promise.resolve([]),
    ]);
    const own = changeSets.fromRun ? changeSets.rows : [];
    const ownIds = new Set(own.map((a) => a.id));
    const toView = (a: (typeof changeSets.rows)[number], origin: "run" | "product") => ({ artifactId: a.id, role: "dev" as const, type: a.type, title: a.title, version: a.version, origin, output: a.data });
    return {
      devChanges:
        def.role === "dev"
          ? [...venture.filter((a) => !ownIds.has(a.id)).map((a) => toView(a, "product")), ...own.map((a) => toView(a, "run"))]
          : changeSets.rows.map((a) => toView(a, changeSets.fromRun ? "run" : "product")),
      runChanges: changes.map((c) => ({ kind: c.kind, title: c.title, status: c.status, refs: c.refs, simulated: c.status === "proposed" })),
    };
  }

  async function prepare(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def, workItem } = stage(s);
    await store.assertRunActive(s.runId, `${role}:prepare`);
    if (role === "dev" && !workItem) {
      await events.emit({ productId: s.productId, runId: s.runId, agentRole: role, type: "stage.skipped", message: "No work items from the CTO; skipping Dev stage" });
      return { taskId: null };
    }
    const upstream = await loadUpstream(store, AGENTS, def, s.productId, s.runId);
    const missing = def.requires.filter((r) => !upstream[r]);
    if (missing.length) {
      throw new AppError(`${def.title} requires approved work from: ${missing.join(", ")}`, "missing_upstream", 409);
    }
    const task = await store.ensureTask({
      runId: s.runId,
      productId: s.productId,
      agentRole: role,
      workItemKey: workItem?.id ?? "main",
      title: workItem ? `${def.title}: ${workItem.title}` : `${def.title}: ${s.goal}`,
      description: workItem?.description ?? def.description,
      requiresApproval: needsApproval(s, def),
      maxAttempts: s.options.maxAttemptsPerStage,
      input: workItem ? { workItem } : {},
    });
    if (task.status !== "completed") {
      await store.updateTask(task.id, { status: "running", startedAt: task.startedAt ?? new Date() });
      await events.emit({
        productId: s.productId,
        runId: s.runId,
        taskId: task.id,
        agentRole: role,
        type: "stage.started",
        message: `${def.title} started${workItem ? ` work item ${workItem.id}` : ""}`,
      });
    }
    return { taskId: task.id, attempt: 0, round: 0, verdict: null, decision: null, approvalId: null, recalledMemoryIds: [], actionApprovalId: null, qaRound: 0, qaRework: false };
  }

  async function act(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def } = stage(s);
    await store.assertRunActive(s.runId, `${role}:act`);
    // Integrations this stage needs are asked here, before the model runs. interrupt() restarts the node.
    await ensureStageIntegrations(deps, store, events, s, await store.getTask(s.taskId!), role);
    const task = await store.getTask(s.taskId!);
    const ctx = await buildContext(s, def, task);
    const attr = attribution(s, role, task.id);

    // Research cached before grounding links were resolved: resolve once, so citations can match real URLs.
    const cachedResearch = task.input.research as AgentContext["research"] | undefined;
    if (cachedResearch?.sources.some((s) => isGroundingRedirect(s.url))) {
      const research = { ...cachedResearch, sources: await resolveGroundingUrls(cachedResearch.sources, deps.fetchImpl ?? fetch) };
      await store.updateTask(task.id, { input: { ...task.input, research } });
      ctx.research = research;
    }

    // Live evidence is gathered once per task and reused across attempts (cost control).
    if (def.webResearch && !task.input.research) {
      // Web search runs on Gemini (Google Search grounding). Its quota running out must not stop the pipeline: the
      // agent continues without live evidence, cites nothing and marks claims as assumptions, and the CEO is told.
      const live = await executor.research(def, ctx, attr).catch(async (err: unknown) => {
        const d = diagnoseFailure(err);
        if (!["quota_daily", "rate_limited", "overloaded"].includes(d.category)) throw err;
        await events.emit({
          productId: s.productId,
          runId: s.runId,
          taskId: task.id,
          agentRole: role,
          type: "research.unavailable",
          message: `${def.title}: live web search unavailable (${d.category === "quota_daily" ? "daily search quota used up" : d.category === "overloaded" ? "search service overloaded" : "search quota / rate limit reached"}). Continuing without it: no citations, claims marked as assumptions to verify.`,
          data: { category: d.category },
        });
        return {
          dossier: "Live web research is unavailable right now (the web search quota is used up). Do not cite any URLs. Use only the product brief and general knowledge, and mark every market claim as an assumption the CEO should verify.",
          sources: [],
          unavailable: true,
        };
      });
      const research = live ?? {
        dossier: "Live web research is disabled for this deployment. Do not cite any URLs; mark evidence as assumptions.",
        sources: [],
      };
      await store.updateTask(task.id, { input: { ...task.input, research } });
      ctx.research = research;
    }

    ctx.memories = await memory.recall({ productId: s.productId, agentRole: role, query: def.memoryQuery(ctx) });
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: role,
      type: "agent.acting",
      message: `${def.title} working (attempt ${s.attempt + 1}${s.round ? `, revision round ${s.round}` : ""}) with ${ctx.memories.length} memories`,
      data: { memoryIds: ctx.memories.map((m) => m.id) },
    });

    const { output } = await executor.act<Record<string, unknown>>(def, ctx, attr);
    await store.updateTask(task.id, { output, attempts: task.attempts + 1, status: "in_review" });
    return {
      attempt: s.attempt + 1,
      recalledMemoryIds: [...new Set([...s.recalledMemoryIds, ...ctx.memories.map((m) => m.id)])],
    };
  }

  async function review(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def } = stage(s);
    await store.assertRunActive(s.runId, `${role}:review`);
    const task = await store.getTask(s.taskId!);
    const ctx = await buildContext(s, def, task);
    // Re-apply today's mechanical repairs before scoring. A later rule change (or a revision that
    // returned one field and left another inconsistent) must not fail a draft the software can align.
    const output = def.normalize && task.output ? def.normalize(task.output, ctx) : task.output;
    if (output && output !== task.output) await store.updateTask(task.id, { output: output as Record<string, unknown> });
    const verdict = await executor.review(def, ctx, output, s.attempt, attribution(s, role, task.id));
    await store.appendReview(task.id, { ...verdict, round: s.round });
    // CEO guidance (a new round) or a QA failure changes what "best" means, so the best draft is kept per round.
    const key = `q${s.qaRound}:r${s.round}`;
    const best = task.input.best as BestDraft | undefined;
    if (output && (!best || best.key !== key || isBetterDraft(verdict, best.verdict))) {
      await store.updateTask(task.id, { input: { ...task.input, best: { key, output: output as Record<string, unknown>, verdict } satisfies BestDraft } });
    }
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: role,
      type: verdict.passed ? "review.passed" : "review.failed",
      message: verdict.passed
        ? `${def.title} passed review (${verdict.weightedScore}/10)`
        : `${def.title} failed ${verdict.source === "validation" ? "validation" : `review (${verdict.weightedScore}/10)`}: ${verdict.blockingIssues[0] ?? verdict.summary}`,
      data: { weightedScore: verdict.weightedScore, source: verdict.source, attempt: s.attempt },
    });
    return { verdict };
  }

  async function routeAfterReview(s: WorkflowStateType): Promise<string> {
    const { def } = stage(s);
    if (s.verdict?.passed) return needsApproval(s, def) ? NODES.requestApproval : NODES.learn;
    if (s.attempt >= s.options.maxAttemptsPerStage) return NODES.requestApproval;
    const task = await store.getTask(s.taskId!);
    return task.attempts < MAX_TOTAL_ATTEMPTS_PER_TASK ? NODES.act : NODES.requestApproval;
  }

  async function requestApproval(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def, workItem } = stage(s);
    await store.assertRunActive(s.runId, `${role}:request_approval`);
    let task = await store.getTask(s.taskId!);
    let verdict = s.verdict!;
    const escalation = !verdict.passed;
    const best = task.input.best as BestDraft | undefined;
    if (escalation && best && best.key === `q${s.qaRound}:r${s.round}` && isBetterDraft(best.verdict, verdict)) {
      await store.updateTask(task.id, { output: best.output });
      task = { ...task, output: best.output };
      verdict = best.verdict;
      await events.emit({
        productId: s.productId,
        runId: s.runId,
        taskId: task.id,
        agentRole: role,
        type: "review.best_draft_restored",
        message: `${def.title}: escalating the best draft (attempt ${best.verdict.attempt}) instead of the last one`,
        data: { attempt: best.verdict.attempt, weightedScore: best.verdict.weightedScore, blocking: best.verdict.blockingIssues.length },
      });
    }
    const summary = def.summarize(task.output);
    const approval = await store.createApproval({
      // The QA round is part of the key: a fixed change set must be approved again, never inherit the old approval.
      dedupeKey: `${task.id}:q${s.qaRound}:r${s.round}:a${s.attempt}`,
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      type: escalation ? "escalation" : def.approval!.type,
      requestedBy: role,
      title: escalation ? `Escalation — ${def.title} could not pass review after ${task.attempts} attempts` : summary.title,
      summary: escalation
        ? `${verdict.summary} This draft scored ${verdict.weightedScore}/10 and did not pass review, so it cannot move to the next stage. Reject it with guidance for one more attempt.`
        : summary.summary,
      payload: {
        highlights: summary.highlights,
        markdown: def.render(task.output),
        workItem,
        escalation,
        review: {
          weightedScore: verdict.weightedScore,
          passed: verdict.passed,
          summary: verdict.summary,
          blockingIssues: verdict.blockingIssues,
          requiredChanges: verdict.requiredChanges,
          strengths: verdict.strengths,
        },
      },
      amountUsd: def.requestedBudgetUsd?.(task.output) ?? null,
    });
    await store.setTaskStatus(task.id, "awaiting_approval");
    await store.updateRun(s.runId, { status: "paused", currentNode: `${role}:await_approval` });
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: role,
      type: "approval.requested",
      message: `CEO approval requested: ${approval.title}`,
      data: { approvalId: approval.id, type: approval.type },
    });
    return { approvalId: approval.id, verdict };
  }

  async function awaitApproval(s: WorkflowStateType): Promise<WorkflowUpdate> {
    // Pauses the graph here. Nothing runs before interrupt(), because the node restarts on resume.
    interrupt({ approvalId: s.approvalId });
    const { role, def } = stage(s);
    const approval = await store.getApproval(s.approvalId!);
    if (approval.status === "pending") throw new AppError(`Approval ${approval.id} is still pending`, "approval_pending", 409);
    await store.assertRunActive(s.runId, `${role}:await_approval`);
    const decision = { status: approval.status === "approved" ? ("approved" as const) : ("rejected" as const), note: approval.decisionNote };
    if (decision.status === "rejected") {
      if (s.round >= MAX_IDENTICAL_REJECTION_ROUNDS && s.taskId && s.verdict && !s.verdict.passed) {
        const task = await store.getTask(s.taskId);
        if (task.output) {
          try {
            const ctx = await buildContext(s, def, task);
            const draft = def.normalize ? def.normalize(task.output, ctx) : task.output;
            const issues = splitFindings(def.validate(draft, ctx)).blocking;
            const previous = s.verdict.validationIssues ?? s.verdict.blockingIssues ?? [];
            const same = issues.length > 0 && issues.length === previous.length && issues.every((issue) => previous.includes(issue));
            if (same) {
              throw new AppError(
                `${def.title} still fails the same automated check after ${s.round + 1} rounds (${issues[0]}). This rejection was not retried: another rewrite cannot clear a check the draft already fails. Approve an escalation to accept the draft, or fix the check.`,
                "review_exhausted",
                409,
              );
            }
          } catch (err) {
            if (err instanceof AppError && err.code === "review_exhausted") throw err;
            log.warn({ err, runId: s.runId, role }, "could not recheck the draft before another revision round");
          }
        }
      }
      await store.setTaskStatus(s.taskId!, "running");
      return { decision, attempt: Math.max(0, s.options.maxAttemptsPerStage - 1), round: s.round + 1 };
    }
    return { decision };
  }

  async function learn(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def, workItem } = stage(s);
    await store.assertRunActive(s.runId, `${role}:learn`);
    const task = await store.getTask(s.taskId!);
    const product = await loadProductSnapshot(deps.db, deps.budget, s.productId);
    const output = task.output!;
    const summary = def.summarize(output);
    const verdict = s.verdict;

    const artifact = await store.saveArtifact({
      productId: s.productId,
      taskId: task.id,
      type: def.artifactType,
      // Stable title → versions accumulate across runs (PRD v1, v2, …).
      title: workItem ? `${def.title} · ${workItem.id}` : `${def.title} · ${product.name}`,
      content: def.render(output),
      data: output,
      revisionKey: String(s.qaRound),
      metadata: {
        summaryTitle: summary.title,
        summary: summary.summary,
        highlights: summary.highlights,
        weightedScore: verdict?.weightedScore ?? null,
        attempts: task.attempts,
        revisionRounds: s.round,
        approvalId: s.approvalId,
        runId: s.runId,
      },
    });
    await store.updateTask(task.id, { status: "completed", completedAt: new Date() });
    await applyProfilePatch(s, def, output, product.profile, artifact.id, task.id);

    await recordLearnings(s, def, task, product.name).catch((err) => log.warn({ err, taskId: task.id }, "failed to record learnings"));

    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: role,
      type: "stage.completed",
      message: `${def.title} completed: ${summary.title} (v${artifact.version})`,
      data: { artifactId: artifact.id, version: artifact.version },
    });

    const update: WorkflowUpdate = {
      completed: [
        { role, workItemKey: workItem?.id ?? "main", artifactId: artifact.id, title: summary.title, weightedScore: verdict?.weightedScore ?? 0, attempts: task.attempts },
      ],
    };
    if (def.producesWorkItems) {
      update.devQueue = def.producesWorkItems(output).slice(0, s.options.maxDevWorkItems);
      update.devIndex = 0;
    }
    return update;
  }

  /** Turns the stage's history into organizational memory (the self-improvement loop). */
  async function recordLearnings(s: WorkflowStateType, def: AnyAgentDefinition, task: TaskRow, productName: string) {
    const reviews = (await store.getTask(task.id)).reviews as unknown as CriticVerdict[];
    const jobs: Array<Promise<unknown>> = [];

    // Studio memory: generalizable lessons the critic identified for this agent role.
    for (const lesson of new Set(reviews.flatMap((r) => r.lessonsForAgent ?? []))) {
      jobs.push(memory.remember({ scope: "studio", productId: null, agentRole: def.role, kind: "lesson", content: lesson, tags: ["critic"], sourceTaskId: task.id, outcomeScore: 0.2 }));
    }
    // Product memory: why earlier drafts were rejected (the "past mistakes" agents must not repeat).
    for (const r of reviews.filter((r) => !r.passed && r.source === "critic" && r.requiredChanges.length)) {
      jobs.push(
        memory.remember({
          scope: "product",
          productId: s.productId,
          agentRole: def.role,
          kind: "mistake",
          content: `A ${def.title} draft for ${productName} was rejected in review: ${r.requiredChanges.slice(0, 4).join("; ")}`,
          tags: ["review-rejection"],
          sourceTaskId: task.id,
          outcomeScore: -0.3,
        }),
      );
    }
    // Product memory: binding CEO preferences expressed through rejections.
    for (const note of await store.ceoFeedback(s.runId, def.role, task.id)) {
      jobs.push(
        memory.remember({ scope: "product", productId: s.productId, agentRole: def.role, kind: "insight", content: `CEO direction for ${def.title} work on ${productName}: ${note}`, tags: ["ceo-feedback"], sourceTaskId: task.id, outcomeScore: 0.4 }),
      );
    }
    // Product memory: domain knowledge distilled from the accepted artifact.
    for (const insight of def.insights(task.output)) {
      jobs.push(memory.remember({ scope: "product", productId: s.productId, agentRole: null, kind: insight.kind, content: insight.content, tags: insight.tags, sourceTaskId: task.id, outcomeScore: 0.1 }));
    }
    // Outcome-based reinforcement of the memories that were in context.
    const firstTimeRight = task.attempts === 1 && s.round === 0;
    const delta = firstTimeRight ? 0.1 : s.round > 0 ? -0.1 : -0.03;
    jobs.push(memory.reinforce(s.recalledMemoryIds, delta));

    const results = await Promise.allSettled(jobs);
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length) log.warn({ failed: failed.length, taskId: task.id }, "some memories could not be stored");
  }

  /**
   * Executes the stage's real-world follow-ups (e.g. sandbox checks → draft PR) through the ActionGateway,
   * one at a time, in order. Idempotent: on resume, finished actions return their stored result.
   * When an action needs the CEO, the run pauses in await_action and comes back here after the decision.
   */
  async function performActions(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def } = stage(s);
    if (!def.actions || !deps.actions || !s.taskId) return { actionApprovalId: null, qaRework: false };
    await store.assertRunActive(s.runId, `${role}:perform_actions`);
    const task = await store.getTask(s.taskId);
    if (!task.output) return { actionApprovalId: null };
    const ctx = await buildContext(s, def, task);
    const gateApprovalId = s.decision?.status === "approved" ? s.approvalId : null;
    const proposals = def.actions(task.output, ctx, { gateApprovalId }).filter((p) => !(task.input.skipPreviews === true && p.toolId === "vercel.deploy_preview"));
    const done: ActionOutcomeSummary[] = [];
    for (const [i, p] of proposals.entries()) {
      const input = p.enrich ? p.enrich(p.input, done) : p.input;
      const result = await deps.actions.request(
        { toolId: p.toolId, input, rationale: p.rationale, preApprovedByApprovalId: p.preApprovedByApprovalId ?? null, idempotencyKey: `${s.runId}:${task.id}:q${s.qaRound}:${i}:${p.toolId}` },
        { productId: s.productId, runId: s.runId, taskId: task.id, agentRole: role, product: { id: ctx.product.id, name: ctx.product.name, repoUrl: ctx.product.repoUrl } },
      );
      if (result.state === "awaiting_approval") {
        await store.updateRun(s.runId, { status: "paused", currentNode: `${role}:await_action` });
        return { actionApprovalId: result.approvalId };
      }
      done.push({ toolId: p.toolId, status: result.state === "executed" ? result.status : "denied", output: result.state === "executed" ? result.output : null });
      if (p.toolId === "sandbox.run_checks" && result.state === "denied") {
        await events.emit({
          productId: s.productId,
          runId: s.runId,
          taskId: task.id,
          agentRole: role,
          type: "qa.checks_blocked",
          message: `Sandbox checks did not run (${result.reason}). No pull request was opened for this change set.`,
          data: { reason: result.reason },
        });
        break;
      }

      // QA loop: real (not simulated) failing sandbox checks send the change set back to its author with the
      // exact failures, instead of proposing broken code. The fixed version is reviewed and approved again.
      const out = result.state === "executed" ? (result.output as { passed?: boolean; simulated?: boolean; results?: Array<{ command: string; exitCode: number; outputTail: string }>; install?: { exitCode: number; outputTail: string } | null } | null) : null;
      const realRun = p.toolId === "sandbox.run_checks" && result.state === "executed" && result.status === "succeeded" && out && !out.simulated;

      // A reproduction test must FAIL on the current code; if it passes, it does not reproduce the bug.
      if (p.expect === "fail") {
        if (realRun && out.passed === true && s.qaRound < MAX_QA_ROUNDS) {
          const issue = "The reproduction test PASSED on the current code, so it does not reproduce the incident. Rewrite it so it fails for exactly this bug.";
          const verdict: CriticVerdict = {
            attempt: s.attempt,
            source: "validation",
            validationIssues: [issue],
            weightedScore: 0,
            passed: false,
            criteria: [],
            blockingIssues: [issue],
            requiredChanges: ["Make the reproduction test fail on the current code for the incident's root cause, and pass with the fix."],
            strengths: [],
            lessonsForAgent: [],
            summary: `The reproduction test did not reproduce the bug; sent back (QA round ${s.qaRound + 1}/${MAX_QA_ROUNDS}).`,
          };
          await store.appendReview(task.id, { ...verdict, round: s.round, qa: true });
          await store.updateTask(task.id, { status: "running", completedAt: null });
          await events.emit({ productId: s.productId, runId: s.runId, taskId: task.id, agentRole: role, type: "qa.not_reproduced", message: verdict.summary, data: {} });
          return { actionApprovalId: null, verdict, attempt: 0, decision: null, qaRound: s.qaRound + 1, qaRework: true };
        }
        if (realRun) await events.emit({ productId: s.productId, runId: s.runId, taskId: task.id, agentRole: role, type: "qa.reproduced", message: out.passed ? "Reproduction test passed (not a reproduction)" : "Bug reproduced: the test fails on the current code", data: {} });
        continue;
      }
      if (realRun && out.passed === false && s.qaRound < MAX_QA_ROUNDS) {
        const failing = [
          ...(out.install && out.install.exitCode !== 0 ? [{ command: "install", exitCode: out.install.exitCode, outputTail: out.install.outputTail }] : []),
          ...(out.results ?? []).filter((r) => r.exitCode !== 0),
        ];
        const issues = failing.map((f) => `\`${f.command}\` exited with ${f.exitCode}:\n${f.outputTail.slice(-1_500)}`);
        const verdict: CriticVerdict = {
          attempt: s.attempt,
          source: "validation",
          validationIssues: issues,
          weightedScore: 0,
          passed: false,
          criteria: [],
          blockingIssues: issues,
          requiredChanges: failing.map((f) => `Make \`${f.command}\` pass in a clean sandbox (it exited with ${f.exitCode}).`),
          strengths: [],
          lessonsForAgent: [],
          summary: `Sandbox checks failed (${failing.length} command(s)); the change set was sent back for a fix (QA round ${s.qaRound + 1}/${MAX_QA_ROUNDS}).`,
        };
        await store.appendReview(task.id, { ...verdict, round: s.round, qa: true });
        await store.updateTask(task.id, { status: "running", completedAt: null });
        await events.emit({ productId: s.productId, runId: s.runId, taskId: task.id, agentRole: role, type: "qa.failed", message: verdict.summary, data: { failing: failing.map((f) => f.command) } });
        return { actionApprovalId: null, verdict, attempt: 0, decision: null, qaRound: s.qaRound + 1, qaRework: true };
      }
      if (result.state === "denied" && /^CEO rejected/.test(result.reason)) {
        // The CEO's reason for declining an action is binding guidance: remember it for this venture.
        const note = result.reason.replace(/^CEO rejected:?\s*/, "");
        if (note) {
          await memory
            .remember({ scope: "product", productId: s.productId, agentRole: role, kind: "insight", content: `CEO declined ${p.toolId} for ${def.title}: ${note}`, tags: ["ceo-feedback", "action"], sourceTaskId: task.id, outcomeScore: 0.3 })
            .catch(() => undefined);
        }
      }
    }
    if (role === "sre") await linkIncidentFix(s, task.id, task.output as Parameters<typeof linkIncidentFix>[2]);
    if (proposals.length) {
      await events.emit({
        productId: s.productId,
        runId: s.runId,
        taskId: task.id,
        agentRole: role,
        type: "actions.completed",
        message: `${def.title}: ${done.filter((d) => d.status === "succeeded").length}/${proposals.length} action(s) succeeded`,
        data: { actions: done.map((d) => ({ toolId: d.toolId, status: d.status })) },
      });
    }
    return { actionApprovalId: null, qaRework: false };
  }

  function awaitAction(s: WorkflowStateType): WorkflowUpdate {
    // Nothing runs before interrupt(): this node restarts on resume. The decision is read by perform_actions.
    interrupt({ approvalId: s.actionApprovalId });
    return { actionApprovalId: null };
  }

  function advance(s: WorkflowStateType): WorkflowUpdate {    const role = s.pipeline[s.stageIndex];
    if (role === "dev" && s.devIndex + 1 < s.devQueue.length) return { devIndex: s.devIndex + 1, taskId: null };
    return { stageIndex: s.stageIndex + 1, devIndex: 0, taskId: null };
  }

  async function finalize(s: WorkflowStateType): Promise<WorkflowUpdate> {
    await store.updateRun(s.runId, { status: "completed", currentNode: null, finishedAt: new Date() });
    const spent = await deps.budget.runSpendUsd(s.runId);
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      type: "run.completed",
      message: `Run completed: ${s.completed.length} stage outputs, $${spent.toFixed(2)} spent`,
      data: { completed: s.completed, spentUsd: spent },
    });
    return {};
  }

  return new StateGraph(WorkflowState)
    .addNode(NODES.prepare, prepare)
    .addNode(NODES.act, act)
    .addNode(NODES.review, review)
    .addNode(NODES.requestApproval, requestApproval)
    .addNode(NODES.awaitApproval, awaitApproval)
    .addNode(NODES.learn, learn)
    .addNode(NODES.performActions, performActions)
    .addNode(NODES.awaitAction, awaitAction)
    .addNode(NODES.advance, advance)
    .addNode(NODES.finalize, finalize)
    .addEdge(START, NODES.prepare)
    .addConditionalEdges(NODES.prepare, async (s) => {
      if (!s.taskId) return NODES.advance;
      // Resumed after a crash on an already finished task: go straight to (idempotent) learn.
      return (await store.getTask(s.taskId)).status === "completed" ? NODES.learn : NODES.act;
    }, [NODES.act, NODES.learn, NODES.advance])
    .addEdge(NODES.act, NODES.review)
    .addConditionalEdges(NODES.review, routeAfterReview, [NODES.act, NODES.requestApproval, NODES.learn])
    .addEdge(NODES.requestApproval, NODES.awaitApproval)
    .addConditionalEdges(NODES.awaitApproval, (s) => (s.decision?.status === "approved" ? NODES.learn : NODES.act), [NODES.learn, NODES.act])
    .addEdge(NODES.learn, NODES.performActions)
    .addConditionalEdges(NODES.performActions, (s) => (s.actionApprovalId ? NODES.awaitAction : s.qaRework ? NODES.act : NODES.advance), [NODES.awaitAction, NODES.act, NODES.advance])
    .addEdge(NODES.awaitAction, NODES.performActions)
    .addConditionalEdges(NODES.advance, (s) => (s.stageIndex < s.pipeline.length ? NODES.prepare : NODES.finalize), [NODES.prepare, NODES.finalize])
    .addEdge(NODES.finalize, END)
    .compile({ checkpointer });
}

export type WorkflowGraph = ReturnType<typeof buildWorkflowGraph>;
