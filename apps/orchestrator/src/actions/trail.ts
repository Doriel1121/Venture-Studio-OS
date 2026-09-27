import { and, eq, sql } from "drizzle-orm";
import type { AgentRole, ChangeKind, ChangeStatus, IncidentSeverity, IncidentSource, IncidentStatus } from "@vsos/shared";
import { changeLog, incidents, type Database } from "@vsos/db";
import type { EventBus } from "../services/events.js";
import { scrubEvidence } from "./guards.js";

/**
 * The studio's permanent record of what changed in each product (and who authorized it), and of every bug
 * and how it was fixed. Append-mostly: rows are updated only to move forward (proposed → applied → merged/reverted).
 */
export class TrailService {
  constructor(
    private readonly db: Database,
    private readonly events: EventBus,
  ) {}

  async recordChange(input: {
    productId: string;
    kind: ChangeKind;
    title: string;
    summary: string;
    refs: Record<string, unknown>;
    authorizedBy: string;
    rollback: string | null;
    toolInvocationId?: string | null;
    incidentId?: string | null;
    runId?: string | null;
    taskId?: string | null;
    agentRole?: AgentRole | null;
    status?: ChangeStatus;
  }) {
    const [row] = await this.db
      .insert(changeLog)
      .values({ ...input, status: input.status ?? "applied" })
      .returning();
    await this.events.emit({
      productId: input.productId,
      runId: input.runId ?? null,
      taskId: input.taskId ?? null,
      agentRole: input.agentRole ?? null,
      type: "change.recorded",
      message: `Change recorded: ${input.title} (authorized by ${input.authorizedBy})`,
      data: { changeId: row!.id, kind: input.kind, refs: input.refs },
    });
    return row!;
  }

  async updateChangeStatus(changeId: string, status: ChangeStatus, refs?: Record<string, unknown>) {
    const [row] = await this.db.select().from(changeLog).where(eq(changeLog.id, changeId));
    if (!row) return;
    await this.db
      .update(changeLog)
      .set({ status, ...(refs ? { refs: { ...row.refs, ...refs } } : {}) })
      .where(eq(changeLog.id, changeId));
  }

  /** Changes whose refs match (e.g. { prNumber: 12, repo: "o/r" }) — used by GitHub webhooks. */
  async findChangeByRefs(match: Record<string, unknown>) {
    return this.db
      .select()
      .from(changeLog)
      .where(sql`${changeLog.refs} @> ${JSON.stringify(match)}::jsonb`);
  }

  /** Opens or updates an incident, de-duplicated by (product, source, fingerprint). Evidence is scrubbed. */
  async upsertIncident(input: {
    productId: string;
    source: IncidentSource;
    fingerprint: string;
    title: string;
    severity: IncidentSeverity;
    externalId?: string | null;
    externalUrl?: string | null;
    culprit?: string | null;
    evidence?: string | null;
    metadata?: Record<string, unknown>;
  }) {
    const evidence = input.evidence ? scrubEvidence(input.evidence) : null;
    const [existing] = await this.db
      .select()
      .from(incidents)
      .where(and(eq(incidents.productId, input.productId), eq(incidents.source, input.source), eq(incidents.fingerprint, input.fingerprint)));
    if (existing) {
      const regressed = existing.status === "resolved";
      await this.db
        .update(incidents)
        .set({
          occurrences: existing.occurrences + 1,
          lastSeenAt: new Date(),
          severity: input.severity,
          evidence: evidence ?? existing.evidence,
          ...(regressed ? { status: "regressed" as IncidentStatus, resolvedAt: null } : {}),
        })
        .where(eq(incidents.id, existing.id));
      if (regressed) {
        await this.events.emit({ productId: input.productId, type: "incident.regressed", message: `Regression: ${input.title} is back after being resolved`, data: { incidentId: existing.id } });
      }
      return { id: existing.id, created: false, regressed };
    }
    const [row] = await this.db
      .insert(incidents)
      .values({ ...input, evidence, metadata: input.metadata ?? {} })
      .returning({ id: incidents.id });
    await this.events.emit({ productId: input.productId, type: "incident.opened", message: `Incident opened (${input.severity}): ${input.title}`, data: { incidentId: row!.id, source: input.source } });
    return { id: row!.id, created: true, regressed: false };
  }

  async updateIncident(id: string, patch: Partial<{ status: IncidentStatus; rootCause: string; fixSummary: string; fixChangeId: string; runId: string }>) {
    await this.db
      .update(incidents)
      .set({ ...patch, ...(patch.status === "resolved" ? { resolvedAt: new Date() } : {}) })
      .where(eq(incidents.id, id));
  }
}
