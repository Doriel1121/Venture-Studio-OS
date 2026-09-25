import type { FastifyInstance } from "fastify";
import { and, asc, avg, count, desc, eq, gte, inArray, max, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { AGENT_ROLES, type AgentRole } from "@vsos/shared";
import { agentEvents, agentTasks, approvals, artifacts, llmUsage, productMetrics, products, workflowRuns } from "@vsos/db";
import type { Container } from "../container.js";
import { monthStart } from "../services/budget.js";

const Id = z.object({ id: z.string().uuid() });
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const num = (v: unknown) => Number(v ?? 0);

/** Aggregates for the CEO dashboard: portfolio overview, agent performance, time series. */
export function registerInsightRoutes(app: FastifyInstance, c: Container) {
  app.get("/overview", async () => {
    const since = daysAgo(30);
    const month = monthStart();
    const [productRows, runStatus, pending, spendMonth, spendDaily, recentRuns, working] = await Promise.all([
      c.db.select({ id: products.id }).from(products),
      c.db.select({ status: workflowRuns.status, n: count() }).from(workflowRuns).groupBy(workflowRuns.status),
      c.db.select({ n: count() }).from(approvals).where(eq(approvals.status, "pending")),
      c.db.select({ total: sum(llmUsage.costUsd) }).from(llmUsage).where(gte(llmUsage.createdAt, month)),
      c.db
        .select({ day: sql<string>`to_char(date_trunc('day', ${llmUsage.createdAt}), 'YYYY-MM-DD')`, usd: sum(llmUsage.costUsd), calls: count() })
        .from(llmUsage)
        .where(gte(llmUsage.createdAt, since))
        .groupBy(sql`date_trunc('day', ${llmUsage.createdAt})`)
        .orderBy(sql`date_trunc('day', ${llmUsage.createdAt})`),
      c.db
        .select({
          id: workflowRuns.id,
          productId: workflowRuns.productId,
          productName: products.name,
          graph: workflowRuns.graph,
          goal: workflowRuns.goal,
          status: workflowRuns.status,
          currentNode: workflowRuns.currentNode,
          createdAt: workflowRuns.createdAt,
          updatedAt: workflowRuns.updatedAt,
        })
        .from(workflowRuns)
        .innerJoin(products, eq(workflowRuns.productId, products.id))
        .orderBy(desc(workflowRuns.updatedAt))
        .limit(8),
      c.db
        .select({ agentRole: agentTasks.agentRole, status: agentTasks.status, title: agentTasks.title, runId: agentTasks.runId })
        .from(agentTasks)
        .where(inArray(agentTasks.status, ["running", "in_review", "awaiting_approval"])),
    ]);

    // Portfolio totals from each product's live snapshot (budget + latest metrics).
    let mrrUsd = 0;
    let budgetMonthUsd = 0;
    for (const { id } of productRows) {
      const s = await c.budget.status(id);
      budgetMonthUsd += s.allocatedUsd;
      const [m] = await c.db
        .select({ mrr: productMetrics.mrrCents })
        .from(productMetrics)
        .where(eq(productMetrics.productId, id))
        .orderBy(desc(productMetrics.capturedAt))
        .limit(1);
      mrrUsd += (m?.mrr ?? 0) / 100;
    }

    // Fill missing days so charts get a continuous 30-day series.
    const byDay = new Map(spendDaily.map((d) => [d.day, { usd: num(d.usd), calls: d.calls }]));
    const series = Array.from({ length: 30 }, (_, i) => {
      const day = daysAgo(29 - i).toISOString().slice(0, 10);
      return { date: day, usd: byDay.get(day)?.usd ?? 0, calls: byDay.get(day)?.calls ?? 0 };
    });

    return {
      totals: {
        products: productRows.length,
        activeRuns: runStatus.filter((r) => ["queued", "running", "paused"].includes(r.status)).reduce((s, r) => s + r.n, 0),
        pendingApprovals: pending[0]?.n ?? 0,
        spendMonthUsd: num(spendMonth[0]?.total),
        budgetMonthUsd,
        mrrUsd,
      },
      runsByStatus: Object.fromEntries(runStatus.map((r) => [r.status, r.n])),
      spendDaily: series,
      recentRuns,
      working,
      llmMode: c.config.LLM_MODE,
    };
  });

  /** Per-agent performance: throughput, first-time-right rate, critic score, cost. */
  app.get("/agents/stats", async () => {
    const month = monthStart();
    const [tasks, scores, cost, lastEvent] = await Promise.all([
      c.db
        .select({
          role: agentTasks.agentRole,
          total: count(),
          completed: sql<number>`count(*) filter (where ${agentTasks.status} = 'completed')`,
          active: sql<number>`count(*) filter (where ${agentTasks.status} in ('running','in_review','awaiting_approval'))`,
          firstPass: sql<number>`count(*) filter (where ${agentTasks.status} = 'completed' and ${agentTasks.attempts} = 1)`,
          avgAttempts: avg(agentTasks.attempts),
        })
        .from(agentTasks)
        .groupBy(agentTasks.agentRole),
      c.db
        .select({ role: agentTasks.agentRole, avgScore: sql<number>`avg((${artifacts.metadata}->>'weightedScore')::numeric)` })
        .from(artifacts)
        .innerJoin(agentTasks, eq(artifacts.taskId, agentTasks.id))
        .groupBy(agentTasks.agentRole),
      c.db
        .select({ role: llmUsage.agentRole, usd: sum(llmUsage.costUsd), calls: count() })
        .from(llmUsage)
        .where(gte(llmUsage.createdAt, month))
        .groupBy(llmUsage.agentRole),
      c.db.select({ role: agentEvents.agentRole, at: max(agentEvents.createdAt) }).from(agentEvents).groupBy(agentEvents.agentRole),
    ]);
    const pick = <T extends { role: AgentRole | null }>(rows: T[], role: AgentRole) => rows.find((r) => r.role === role);
    return AGENT_ROLES.map((role) => {
      const t = pick(tasks, role);
      const completed = num(t?.completed);
      return {
        role,
        tasks: num(t?.total),
        completed,
        active: num(t?.active),
        firstPassRate: completed ? num(t?.firstPass) / completed : null,
        avgAttempts: t?.avgAttempts ? num(t.avgAttempts) : null,
        avgScore: pick(scores, role)?.avgScore ? num(pick(scores, role)!.avgScore) : null,
        costMonthUsd: num(pick(cost, role)?.usd),
        callsMonth: num(pick(cost, role)?.calls),
        lastActiveAt: pick(lastEvent, role)?.at ?? null,
      };
    });
  });

  app.get("/products/:id/metrics", async (req) => {
    const { id } = Id.parse(req.params);
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(365).default(90) }).parse(req.query);
    const rows = await c.db
      .select()
      .from(productMetrics)
      .where(eq(productMetrics.productId, id))
      .orderBy(desc(productMetrics.capturedAt))
      .limit(limit);
    return rows.reverse().map((m) => ({
      capturedAt: m.capturedAt,
      mrrUsd: m.mrrCents / 100,
      activeUsers: m.activeUsers,
      signups: m.signups,
      cacUsd: m.cacCents === null ? null : m.cacCents / 100,
      ltvUsd: m.ltvCents === null ? null : m.ltvCents / 100,
      churnRate: m.churnRate,
    }));
  });

  /** Daily AI spend for a product, split by agent role (stacked chart). */
  app.get("/products/:id/spend", async (req) => {
    const { id } = Id.parse(req.params);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(180).default(30) }).parse(req.query);
    const rows = await c.db
      .select({
        day: sql<string>`to_char(date_trunc('day', ${llmUsage.createdAt}), 'YYYY-MM-DD')`,
        role: llmUsage.agentRole,
        usd: sum(llmUsage.costUsd),
      })
      .from(llmUsage)
      .where(and(eq(llmUsage.productId, id), gte(llmUsage.createdAt, daysAgo(days - 1))))
      .groupBy(sql`date_trunc('day', ${llmUsage.createdAt})`, llmUsage.agentRole)
      .orderBy(asc(sql`date_trunc('day', ${llmUsage.createdAt})`));
    const series = Array.from({ length: days }, (_, i) => {
      const date = daysAgo(days - 1 - i).toISOString().slice(0, 10);
      const byRole: Partial<Record<AgentRole, number>> = {};
      for (const r of rows.filter((r) => r.day === date)) if (r.role) byRole[r.role] = num(r.usd);
      return { date, byRole, total: Object.values(byRole).reduce((s, v) => s + (v ?? 0), 0) };
    });
    return series;
  });
}
