import { END, START, StateGraph, interrupt, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { AgentRole } from "@vsos/shared";
import type { Database } from "@vsos/db";
import { loadProductSnapshot, loadUpstream } from "../agents/context.js";
import { loadGithubSnapshot } from "../repo/github-snapshot.js";
import type { CriticVerdict } from "../agents/critic.js";
import type { AgentExecutor } from "../agents/executor.js";
import { AGENTS, getAgent } from "../agents/registry.js";
import type { AgentContext, AnyAgentDefinition } from "../agents/types.js";
import { AppError } from "../errors.js";
import type { CallAttribution } from "../llm/types.js";
import type { Logger } from "../logger.js";
import type { MemoryService } from "../memory/memory-service.js";
import type { BudgetService } from "../services/budget.js";
import type { EventBus } from "../services/events.js";
import type { TaskRow, WorkflowStore } from "../services/workflow-store.js";
import type { ActionGateway } from "../actions/gateway.js";
import type { ActionOutcomeSummary } from "../actions/types.js";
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
 *                │          ├─ failed, attempts left ──→ act                                      └─ rejected → act
 *                │          └─ failed, attempts exhausted → request_approval (escalation to CEO)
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
    const wantsCode = def.role === "cto" || def.role === "dev";
    let codebase: AgentContext["codebase"] = null;
    if (wantsCode && product.repoUrl) {
      const hint = workItem ? `${workItem.title}\n${workItem.description}\n${workItem.acceptanceCriteria.join("\n")}` : "";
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
      ...(await releaseContext(s, def)),
    };
  }

  /** DevOps/QA context: every Dev change set of the run and the PRs/previews already created. */
  async function releaseContext(s: WorkflowStateType, def: AnyAgentDefinition): Promise<Pick<AgentContext, "devChanges" | "runChanges">> {
    if (!def.dependsOn.includes("dev")) return { devChanges: [], runChanges: [] };
    const [changeSets, changes] = await Promise.all([store.runArtifactsOfType(s.productId, s.runId, "code_change"), store.runChanges(s.runId, s.productId)]);
    return {
      devChanges: changeSets.rows.map((a) => ({ artifactId: a.id, role: "dev" as const, type: a.type, title: a.title, version: a.version, origin: changeSets.fromRun ? ("run" as const) : ("product" as const), output: a.data })),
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
    const task = await store.getTask(s.taskId!);
    const ctx = await buildContext(s, def, task);
    const attr = attribution(s, role, task.id);

    // Live evidence is gathered once per task and reused across attempts (cost control).
    if (def.webResearch && !task.input.research) {
      const research = (await executor.research(def, ctx, attr)) ?? {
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
    const verdict = await executor.review(def, ctx, task.output, s.attempt, attribution(s, role, task.id));
    await store.appendReview(task.id, { ...verdict, round: s.round });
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

  function routeAfterReview(s: WorkflowStateType): string {
    const { def } = stage(s);
    if (s.verdict?.passed) return needsApproval(s, def) ? NODES.requestApproval : NODES.learn;
    return s.attempt < s.options.maxAttemptsPerStage ? NODES.act : NODES.requestApproval;
  }

  async function requestApproval(s: WorkflowStateType): Promise<WorkflowUpdate> {
    const { role, def, workItem } = stage(s);
    await store.assertRunActive(s.runId, `${role}:request_approval`);
    const task = await store.getTask(s.taskId!);
    const verdict = s.verdict!;
    const escalation = !verdict.passed;
    const summary = def.summarize(task.output);
    const approval = await store.createApproval({
      // The QA round is part of the key: a fixed change set must be approved again, never inherit the old approval.
      dedupeKey: `${task.id}:q${s.qaRound}:r${s.round}:a${s.attempt}`,
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      type: escalation ? "escalation" : def.approval!.type,
      requestedBy: role,
      title: escalation ? `Escalation — ${def.title} could not pass review after ${s.attempt} attempts` : summary.title,
      summary: escalation
        ? `${verdict.summary} Approve to accept the latest draft as-is, or reject with guidance to try again.`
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
    return { approvalId: approval.id };
  }

  async function awaitApproval(s: WorkflowStateType): Promise<WorkflowUpdate> {
    // Pauses the graph here. Nothing runs before interrupt(), because the node restarts on resume.
    interrupt({ approvalId: s.approvalId });
    const { role } = stage(s);
    const approval = await store.getApproval(s.approvalId!);
    if (approval.status === "pending") throw new AppError(`Approval ${approval.id} is still pending`, "approval_pending", 409);
    await store.assertRunActive(s.runId, `${role}:await_approval`);
    const decision = { status: approval.status === "approved" ? ("approved" as const) : ("rejected" as const), note: approval.decisionNote };
    if (decision.status === "rejected") {
      await store.setTaskStatus(s.taskId!, "running");
      return { decision, attempt: 0, round: s.round + 1 };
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
    const proposals = def.actions(task.output, ctx, { gateApprovalId });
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

      // QA loop: real (not simulated) failing sandbox checks send the change set back to its author with the
      // exact failures, instead of proposing broken code. The fixed version is reviewed and approved again.
      const out = result.state === "executed" ? (result.output as { passed?: boolean; simulated?: boolean; results?: Array<{ command: string; exitCode: number; outputTail: string }>; install?: { exitCode: number; outputTail: string } | null } | null) : null;
      if (p.toolId === "sandbox.run_checks" && result.state === "executed" && result.status === "succeeded" && out && out.passed === false && !out.simulated && s.qaRound < MAX_QA_ROUNDS) {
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
      }      if (result.state === "denied" && /^CEO rejected/.test(result.reason)) {
        // The CEO's reason for declining an action is binding guidance: remember it for this venture.
        const note = result.reason.replace(/^CEO rejected:?\s*/, "");
        if (note) {
          await memory
            .remember({ scope: "product", productId: s.productId, agentRole: role, kind: "insight", content: `CEO declined ${p.toolId} for ${def.title}: ${note}`, tags: ["ceo-feedback", "action"], sourceTaskId: task.id, outcomeScore: 0.3 })
            .catch(() => undefined);
        }
      }
    }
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
