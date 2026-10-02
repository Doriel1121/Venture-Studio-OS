import { and, asc, desc, eq, inArray, max, sql } from "drizzle-orm";
import type { AgentRole, ApprovalType, ArtifactType, RunStatus, TaskStatus } from "@vsos/shared";
import { agentTasks, approvals, artifacts, changeLog, products, workflowRuns, type Database } from "@vsos/db";
import { NotFoundError, RunCancelledError } from "../errors.js";

export type RunRow = typeof workflowRuns.$inferSelect;
export type TaskRow = typeof agentTasks.$inferSelect;
export type ApprovalRow = typeof approvals.$inferSelect;
export type ArtifactRow = typeof artifacts.$inferSelect;

/**
 * Persistence used by graph nodes. Every write is idempotent (natural/unique keys), because a
 * LangGraph node can be re-executed after a crash or on resume.
 */
export class WorkflowStore {
  constructor(readonly db: Database) {}

  async getRun(runId: string): Promise<RunRow> {
    const [run] = await this.db.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
    if (!run) throw new NotFoundError("Run", runId);
    return run;
  }

  async updateRun(runId: string, patch: Partial<Pick<RunRow, "status" | "currentNode" | "error" | "startedAt" | "finishedAt" | "failure">>): Promise<void> {
    await this.db.update(workflowRuns).set(patch).where(eq(workflowRuns.id, runId));
  }

  /** Called at the start of every node so a cancelled run stops at the next step boundary. */
  async assertRunActive(runId: string, node: string): Promise<RunRow> {
    const run = await this.getRun(runId);
    if (run.status === "cancelled") throw new RunCancelledError(runId);
    await this.updateRun(runId, { status: "running", currentNode: node, startedAt: run.startedAt ?? new Date() });
    return run;
  }

  async ensureTask(input: {
    runId: string;
    productId: string;
    agentRole: AgentRole;
    workItemKey: string;
    title: string;
    description: string | null;
    requiresApproval: boolean;
    maxAttempts: number;
    input: Record<string, unknown>;
  }): Promise<TaskRow> {
    await this.db
      .insert(agentTasks)
      .values({ ...input, status: "queued" })
      .onConflictDoNothing({ target: [agentTasks.runId, agentTasks.agentRole, agentTasks.workItemKey] });
    const [task] = await this.db
      .select()
      .from(agentTasks)
      .where(
        and(eq(agentTasks.runId, input.runId), eq(agentTasks.agentRole, input.agentRole), eq(agentTasks.workItemKey, input.workItemKey)),
      );
    return task!;
  }

  async getTask(taskId: string): Promise<TaskRow> {
    const [task] = await this.db.select().from(agentTasks).where(eq(agentTasks.id, taskId));
    if (!task) throw new NotFoundError("Task", taskId);
    return task;
  }

  async updateTask(
    taskId: string,
    patch: Partial<Pick<TaskRow, "status" | "output" | "attempts" | "error" | "startedAt" | "completedAt" | "input">>,
  ): Promise<void> {
    await this.db.update(agentTasks).set(patch).where(eq(agentTasks.id, taskId));
  }

  async setTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
    await this.updateTask(taskId, { status });
  }

  async appendReview(taskId: string, review: Record<string, unknown>): Promise<void> {
    await this.db
      .update(agentTasks)
      .set({ reviews: sql`${agentTasks.reviews} || ${JSON.stringify([review])}::jsonb` })
      .where(eq(agentTasks.id, taskId));
  }

  async createApproval(input: {
    dedupeKey: string;
    productId: string;
    runId: string | null;
    taskId: string | null;
    type: ApprovalType;
    requestedBy: AgentRole;
    title: string;
    summary: string;
    payload: Record<string, unknown>;
    amountUsd?: number | null;
    /** SHA the draft was produced against. Defaults to the product's current head. */
    baseSha?: string | null;
  }): Promise<ApprovalRow> {
    const { baseSha: explicit, ...rest } = input;
    const [product] = await this.db.select({ headSha: products.headSha }).from(products).where(eq(products.id, input.productId));
    await this.db.insert(approvals).values({ ...rest, baseSha: explicit !== undefined ? explicit : (product?.headSha ?? null) }).onConflictDoNothing({ target: approvals.dedupeKey });
    const [row] = await this.db.select().from(approvals).where(eq(approvals.dedupeKey, input.dedupeKey));
    return row!;
  }

  async getApproval(approvalId: string): Promise<ApprovalRow> {
    const [row] = await this.db.select().from(approvals).where(eq(approvals.id, approvalId));
    if (!row) throw new NotFoundError("Approval", approvalId);
    return row;
  }

  /** CEO notes from rejected approvals for a role in a run, oldest first (binding feedback). */
  async ceoFeedback(runId: string, role: AgentRole, taskId?: string): Promise<string[]> {
    const rows = await this.db
      .select({ note: approvals.decisionNote })
      .from(approvals)
      .where(
        and(
          eq(approvals.runId, runId),
          eq(approvals.requestedBy, role),
          eq(approvals.status, "rejected"),
          taskId ? eq(approvals.taskId, taskId) : undefined,
        ),
      )
      .orderBy(asc(approvals.decidedAt));
    return rows.map((r) => r.note).filter((n): n is string => !!n && n.trim().length > 0);
  }

  async saveArtifact(input: {
    productId: string;
    taskId: string;
    type: ArtifactType;
    title: string;
    content: string;
    data: Record<string, unknown>;
    metadata: Record<string, unknown>;
    /** Distinguishes revisions of one task (e.g. after a QA fix round); same key → same artifact. */
    revisionKey?: string;
  }): Promise<ArtifactRow> {
    // Idempotent per task revision: re-running the learn node returns the artifact already saved for it.
    const revisionKey = input.revisionKey ?? "0";
    const [existing] = await this.db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.taskId, input.taskId), sql`coalesce(${artifacts.metadata}->>'revisionKey', '0') = ${revisionKey}`))
      .limit(1);
    if (existing) return existing;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`artifact:${input.productId}:${input.type}:${input.title}`}))`);
      const [v] = await tx
        .select({ v: max(artifacts.version) })
        .from(artifacts)
        .where(and(eq(artifacts.productId, input.productId), eq(artifacts.type, input.type), eq(artifacts.title, input.title)));
      const [row] = await tx
        .insert(artifacts)
        .values({ productId: input.productId, taskId: input.taskId, type: input.type, title: input.title, content: input.content, data: input.data, metadata: { ...input.metadata, revisionKey }, version: (v?.v ?? 0) + 1 })
        .returning();
      return row!;
    });
  }

  /**
   * Upstream artifacts for a stage: prefer the ones produced in this run, fall back to the product's
   * latest accepted artifact of that type (enables growth runs and partial pipelines).
   */
  async latestArtifacts(productId: string, runId: string, types: ArtifactType[]): Promise<Array<ArtifactRow & { runId: string | null }>> {
    if (types.length === 0) return [];
    const staleRows = await this.db
      .select({ taskId: approvals.taskId })
      .from(approvals)
      .where(and(eq(approvals.productId, productId), eq(approvals.status, "approved"), eq(approvals.revisionStatus, "stale")));
    const staleTasks = new Set(staleRows.map((row) => row.taskId).filter((id): id is string => !!id));
    const rows = await this.db
      .select({ artifact: artifacts, runId: agentTasks.runId })
      .from(artifacts)
      .leftJoin(agentTasks, eq(artifacts.taskId, agentTasks.id))
      .where(and(eq(artifacts.productId, productId), inArray(artifacts.type, types)))
      .orderBy(desc(artifacts.createdAt));
    const picked = new Map<ArtifactType, ArtifactRow & { runId: string | null }>();
    for (const { artifact, runId: rid } of rows) {
      if (artifact.taskId && staleTasks.has(artifact.taskId) && rid !== runId) continue;
      const current = picked.get(artifact.type);
      const fromRun = rid === runId;
      if (!current || (fromRun && current.runId !== runId)) picked.set(artifact.type, { ...artifact, runId: rid });
    }
    return [...picked.values()];
  }

  /** All artifacts of a type produced in this run (e.g. every Dev change set); falls back to the venture's latest. */
  async runArtifactsOfType(productId: string, runId: string, type: ArtifactType, fallbackLimit = 5): Promise<{ rows: ArtifactRow[]; fromRun: boolean }> {
    const inRun = await this.db
      .select({ artifact: artifacts })
      .from(artifacts)
      .innerJoin(agentTasks, eq(artifacts.taskId, agentTasks.id))
      .where(and(eq(artifacts.productId, productId), eq(artifacts.type, type), eq(agentTasks.runId, runId)))
      .orderBy(asc(artifacts.createdAt));
    if (inRun.length) return { rows: inRun.map((r) => r.artifact), fromRun: true };
    const rows = await this.db.select().from(artifacts).where(and(eq(artifacts.productId, productId), eq(artifacts.type, type))).orderBy(desc(artifacts.createdAt)).limit(fallbackLimit);
    return { rows, fromRun: false };
  }

  /** The venture's artifacts of a type, oldest first (bounded to the most recent `limit`). */
  async productArtifactsOfType(productId: string, type: ArtifactType, limit = 30): Promise<ArtifactRow[]> {
    const rows = await this.db.select().from(artifacts).where(and(eq(artifacts.productId, productId), eq(artifacts.type, type))).orderBy(desc(artifacts.createdAt)).limit(limit);
    return rows.reverse();
  }

  /** Change-log entries of this run (draft PRs, previews…); for runs without their own changes, the venture's recent ones. */
  async runChanges(runId: string, productId: string) {
    const own = await this.db.select().from(changeLog).where(eq(changeLog.runId, runId)).orderBy(asc(changeLog.createdAt));
    if (own.length) return own;
    return this.db.select().from(changeLog).where(eq(changeLog.productId, productId)).orderBy(desc(changeLog.createdAt)).limit(20);
  }

  async runStatus(runId: string): Promise<RunStatus> {
    return (await this.getRun(runId)).status;
  }
}
