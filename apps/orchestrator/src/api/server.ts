import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { and, count, desc, eq, gte, inArray, sql, sum, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import {
  AGENT_ROLES,
  APPROVAL_STATUSES,
  ARTIFACT_TYPES,
  MEMORY_KINDS,
  MEMORY_SCOPES,
  PRODUCT_STATUSES,
  ProductProfileSchema,
  RUN_STATUSES,
} from "@vsos/shared";
import { agentEvents, agentTasks, approvals, artifacts, llmUsage, memories, productMetrics, products, repoRevisions, workflowRuns } from "@vsos/db";
import { loadProductSnapshot } from "../agents/context.js";
import { RevisionPolicySchema, revisionPolicy } from "../repo/dispatch.js";
import { HealPolicySchema, healPolicy } from "../heal/dispatch.js";
import { syncVenture } from "../repo/watcher.js";

const lastRepoSync = new Map<string, number>();
import { AGENTS, resolvePipeline } from "../agents/registry.js";
import { CreateRunSchema } from "../services/run-service.js";
import { deliverRun, deliveryStatus } from "../repo/deliver.js";
import { buildPlan } from "../services/work-queue.js";
import type { Container } from "../container.js";
import { AppError, NotFoundError } from "../errors.js";
import { monthStart } from "../services/budget.js";
import { EventHub } from "./event-hub.js";
import { registerInsightRoutes } from "./insights.js";
import { registerIntakeRoutes } from "./intake.js";
import { registerActionRoutes } from "./actions-api.js";
import { registerSystemRoutes } from "./system-api.js";
import { registerWorkspaceRoutes } from "./workspace-api.js";
import { registerWebhooks } from "./webhooks.js";

const Id = z.object({ id: z.string().uuid() });
const Limit = z.coerce.number().int().min(1).max(500).default(50);

const CreateProductSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,60}$/),
  name: z.string().min(2).max(120),
  tagline: z.string().max(200).nullable().default(null),
  description: z.string().max(4_000).nullable().default(null),
  status: z.enum(PRODUCT_STATUSES).default("idea"),
  monthlyBudgetUsd: z.number().nonnegative().max(1_000_000).default(0),
  repoUrl: z.string().url().nullable().default(null),
  profile: ProductProfileSchema.partial().default({}),
});
// No defaults here: in zod 4 a default inside .partial() still applies, which would reset omitted fields.
const UpdateProductSchema = z
  .object({
    name: z.string().min(2).max(120),
    tagline: z.string().max(200).nullable(),
    description: z.string().max(4_000).nullable(),
    status: z.enum(PRODUCT_STATUSES),
    monthlyBudgetUsd: z.number().nonnegative().max(1_000_000),
    repoUrl: z.string().url().nullable(),
    profile: ProductProfileSchema.partial(),
  })
  .partial();

const MetricsSchema = z.object({
  mrrUsd: z.number().nonnegative(),
  activeUsers: z.number().int().nonnegative().default(0),
  signups: z.number().int().nonnegative().default(0),
  cacUsd: z.number().nonnegative().nullable().default(null),
  ltvUsd: z.number().nonnegative().nullable().default(null),
  churnRate: z.number().min(0).max(1).nullable().default(null),
  extra: z.record(z.string(), z.unknown()).default({}),
});

const CreateMemorySchema = z.object({
  scope: z.enum(MEMORY_SCOPES),
  productId: z.string().uuid().nullable().default(null),
  agentRole: z.enum(AGENT_ROLES).nullable().default(null),
  kind: z.enum(MEMORY_KINDS),
  content: z.string().min(10).max(4_000),
  tags: z.array(z.string().max(40)).max(20).default([]),
});

const toCents = (usd: number | null) => (usd === null ? null : Math.round(usd * 100));

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function buildServer(c: Container): Promise<FastifyInstance> {
  const app = Fastify({ loggerInstance: c.log as FastifyBaseLogger, bodyLimit: 2 * 1024 * 1024 });
  const hub = new EventHub(c.redis, c.log);
  await hub.start();
  app.addHook("onClose", async () => hub.stop());

  await app.register(cors, { origin: c.config.CORS_ORIGINS.split(",").map((o) => o.trim()) });

  if (c.config.ORCHESTRATOR_API_KEY) {
    const key = c.config.ORCHESTRATOR_API_KEY;
    app.addHook("onRequest", async (req, reply) => {
      // Health is public; webhooks authenticate with their own HMAC signatures.
      if (req.url === "/health" || req.url.startsWith("/webhooks/")) return;
      // EventSource cannot set headers, so the stream also accepts ?key=.
      const provided = (req.headers["x-api-key"] as string | undefined) ?? (req.query as { key?: string } | undefined)?.key;
      if (!provided || !safeEqual(provided, key)) return reply.code(401).send({ error: "unauthorized" });
    });
  }

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "validation_error", issues: err.issues });
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.code, message: err.message, details: err.details });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: "bad_request", message: (err as Error).message });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "internal_error" });
  });

  // ─── System ────────────────────────────────────────────────────────────────
  /**
   * A build mission whose Dev stage will open real pull requests needs a repository with a base branch. An empty
   * repository fails hours later (sandbox clone, PR creation); refuse at launch with the one-click fix instead.
   */
  async function assertRepoReadyForBuild(productId: string, body: unknown): Promise<void> {
    if (c.config.ACTIONS_MODE !== "live") return;
    const input = CreateRunSchema.safeParse(body);
    if (!input.success) return; // the run service reports the validation error
    let pipeline: string[];
    try {
      pipeline = resolvePipeline(input.data.graph, input.data.stages);
    } catch {
      return;
    }
    if (!pipeline.includes("dev")) return;
    const [p] = await c.db.select({ repoUrl: products.repoUrl }).from(products).where(eq(products.id, productId));
    if (!p?.repoUrl) return;
    const report = await c.repos.verify(productId, p.repoUrl).catch(() => null);
    if (report?.checks.some((check) => check.id === "not_empty" && check.status !== "ok")) {
      throw new AppError(
        "The repository has no commits yet, so the Dev agent cannot open pull requests (they need a base branch). Initialize it first: Pipeline tab → Repository → Initialize repository, then launch again.",
        "repo_empty",
        409,
      );
    }
  }

  app.get("/health", async (_req, reply) => {
    const [pgOk, redisOk] = await Promise.all([
      c.pool.query("SELECT extversion FROM pg_extension WHERE extname = 'vector'").then((r) => r.rows[0]?.extversion as string | undefined, () => undefined),
      c.redis.ping().then((p) => p === "PONG", () => false),
    ]);
    const ok = !!pgOk && redisOk;
    return reply.code(ok ? 200 : 503).send({
      status: ok ? "ok" : "degraded",
      postgres: { ok: !!pgOk, pgvector: pgOk },
      redis: { ok: redisOk },
      llmMode: c.config.LLM_MODE,
    });
  });

  app.get("/agents", async () =>
    Object.values(AGENTS)
      .filter((a) => !!a)
      .map((a) => ({
        role: a.role,
        title: a.title,
        description: a.description,
        artifactType: a.artifactType,
        dependsOn: a.dependsOn,
        approval: a.approval,
        usesWebResearch: !!a.webResearch,
        model: c.models.get(a.role),
        rubric: a.rubric,
      })),
  );

  registerInsightRoutes(app, c);
  registerIntakeRoutes(app, c);
  registerActionRoutes(app, c);
  registerSystemRoutes(app, c);
  registerWorkspaceRoutes(app, c);
  await registerWebhooks(app, c);

  // ─── Portfolio ─────────────────────────────────────────────────────────────
  app.get("/products", async () => {
    const rows = await c.db.select().from(products).orderBy(products.createdAt);
    const ids = rows.map((p) => p.id);
    if (ids.length === 0) return [];
    const [active, pending] = await Promise.all([
      c.db
        .select({ productId: workflowRuns.productId, n: count() })
        .from(workflowRuns)
        .where(and(inArray(workflowRuns.productId, ids), inArray(workflowRuns.status, ["queued", "running", "paused"])))
        .groupBy(workflowRuns.productId),
      c.db
        .select({ productId: approvals.productId, n: count() })
        .from(approvals)
        .where(and(inArray(approvals.productId, ids), eq(approvals.status, "pending")))
        .groupBy(approvals.productId),
    ]);
    const activeBy = new Map(active.map((r) => [r.productId, r.n]));
    const pendingBy = new Map(pending.map((r) => [r.productId, r.n]));
    return Promise.all(
      rows.map(async (p) => {
        const snap = await loadProductSnapshot(c.db, c.budget, p.id);
        return {
          id: p.id,
          slug: p.slug,
          name: p.name,
          tagline: p.tagline,
          repoUrl: p.repoUrl,
          status: p.status,
          metrics: snap.latestMetrics,
          budget: snap.budget,
          activeRuns: activeBy.get(p.id) ?? 0,
          pendingApprovals: pendingBy.get(p.id) ?? 0,
        };
      }),
    );
  });

  app.post("/products", async (req, reply) => {
    const input = CreateProductSchema.parse(req.body);
    const [row] = await c.db.insert(products).values(input).returning();
    return reply.code(201).send(row);
  });

  app.get("/products/:id", async (req) => {
    const { id } = Id.parse(req.params);
    const snapshot = await loadProductSnapshot(c.db, c.budget, id);
    // Opening a venture nudges a repository check in the background (throttled); the watcher covers the rest.
    const last = lastRepoSync.get(id) ?? 0;
    if (snapshot.repoUrl && Date.now() - last > 60_000) {
      lastRepoSync.set(id, Date.now());
      void syncVenture(c, id).catch((err) => c.log.warn({ err, productId: id }, "repository sync on open failed"));
    }
    const [head, runs, latestArtifacts, revision] = await Promise.all([
      c.db.select({ headSha: products.headSha, headBranch: products.headBranch, settings: products.settings }).from(products).where(eq(products.id, id)),
      c.db.select().from(workflowRuns).where(eq(workflowRuns.productId, id)).orderBy(desc(workflowRuns.createdAt)).limit(20),
      c.db
        .select({ id: artifacts.id, type: artifacts.type, title: artifacts.title, version: artifacts.version, metadata: artifacts.metadata, createdAt: artifacts.createdAt })
        .from(artifacts)
        .where(eq(artifacts.productId, id))
        .orderBy(desc(artifacts.createdAt))
        .limit(50),
      c.db.select().from(repoRevisions).where(eq(repoRevisions.productId, id)).orderBy(desc(repoRevisions.createdAt)).limit(1),
    ]);
    // Approved decisions the repository has moved past: shown so the CEO knows what no longer describes the code.
    const staleApprovals = await c.db
      .select({ id: approvals.id, type: approvals.type, title: approvals.title, decidedAt: approvals.decidedAt, runId: approvals.runId })
      .from(approvals)
      .where(and(eq(approvals.productId, id), eq(approvals.status, "approved"), eq(approvals.revisionStatus, "stale")))
      .orderBy(desc(approvals.createdAt))
      .limit(20);
    return {
      ...snapshot,
      headSha: head[0]?.headSha ?? null,
      headBranch: head[0]?.headBranch ?? null,
      revisionPolicy: revisionPolicy(head[0]?.settings),
      healingPolicy: healPolicy(head[0]?.settings),
      runs,
      artifacts: latestArtifacts,
      revision: revision[0] ?? null,
      staleApprovals,
    };
  });

  /** What the studio does when the venture's repository moves outside it (off / ask / auto, daily cap, cost cap). */
  app.put("/products/:id/revision-policy", async (req) => {
    const { id } = Id.parse(req.params);
    const [existing] = await c.db.select({ settings: products.settings }).from(products).where(eq(products.id, id));
    if (!existing) throw new NotFoundError("Product", id);
    const policy = RevisionPolicySchema.parse({ ...revisionPolicy(existing.settings), ...(req.body as object) });
    await c.db.update(products).set({ settings: { ...existing.settings, revisions: policy } }).where(eq(products.id, id));
    await c.events.emit({ productId: id, type: "revision.policy_changed", message: `Auto-analysis set to ${policy.mode} (daily cap ${policy.dailyCap}, $${policy.costLimitUsd} per review)`, data: policy });
    return policy;
  });

  /** What the studio does when a production incident opens: off / ask / auto, severity threshold, caps, circuit breaker. */
  app.put("/products/:id/healing-policy", async (req) => {
    const { id } = Id.parse(req.params);
    const [existing] = await c.db.select({ settings: products.settings }).from(products).where(eq(products.id, id));
    if (!existing) throw new NotFoundError("Product", id);
    const policy = HealPolicySchema.parse({ ...healPolicy(existing.settings), ...(req.body as object) });
    await c.db.update(products).set({ settings: { ...existing.settings, healing: policy } }).where(eq(products.id, id));
    await c.events.emit({ productId: id, type: "heal.policy_changed", message: `Auto-healing set to ${policy.mode} (≥ ${policy.minSeverity}, ${policy.dailyCap}/day, $${policy.costLimitUsd} per heal, stop after ${policy.maxAttempts} attempts)`, data: policy });
    return policy;
  });

  /** Check the repository now instead of waiting for the watcher. */
  app.post("/products/:id/revisions/sync", async (req, reply) => {
    const { id } = Id.parse(req.params);
    lastRepoSync.set(id, Date.now());
    await syncVenture(c, id);
    const [revision] = await c.db.select().from(repoRevisions).where(eq(repoRevisions.productId, id)).orderBy(desc(repoRevisions.createdAt)).limit(1);
    return reply.send({ revision: revision ?? null });
  });

  app.patch("/products/:id", async (req) => {
    const { id } = Id.parse(req.params);
    const input = UpdateProductSchema.parse(req.body);
    const [existing] = await c.db.select().from(products).where(eq(products.id, id));
    if (!existing) throw new NotFoundError("Product", id);
    // Merge only the profile fields actually sent: parsing fills omitted fields with defaults,
    // which would otherwise wipe personas, competitors, capabilities… on a partial edit.
    const sentProfileKeys = Object.keys(((req.body as { profile?: object } | null)?.profile ?? {}) as object);
    const profilePatch = Object.fromEntries(sentProfileKeys.map((k) => [k, (input.profile as Record<string, unknown> | undefined)?.[k]]));
    const [row] = await c.db
      .update(products)
      .set({ ...input, ...(input.profile ? { profile: { ...existing.profile, ...profilePatch } } : {}) })
      .where(eq(products.id, id))
      .returning();
    return row;
  });

  app.post("/products/:id/metrics", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const m = MetricsSchema.parse(req.body);
    const [row] = await c.db
      .insert(productMetrics)
      .values({
        productId: id,
        mrrCents: toCents(m.mrrUsd)!,
        activeUsers: m.activeUsers,
        signups: m.signups,
        cacCents: toCents(m.cacUsd),
        ltvCents: toCents(m.ltvUsd),
        churnRate: m.churnRate,
        extra: m.extra,
      })
      .returning();
    return reply.code(201).send(row);
  });

  app.get("/products/:id/usage", async (req) => {
    const { id } = Id.parse(req.params);
    const rows = await c.db
      .select({
        agentRole: llmUsage.agentRole,
        provider: llmUsage.provider,
        model: llmUsage.model,
        calls: count(),
        inputTokens: sum(llmUsage.inputTokens),
        outputTokens: sum(llmUsage.outputTokens),
        costUsd: sum(llmUsage.costUsd),
      })
      .from(llmUsage)
      .where(and(eq(llmUsage.productId, id), gte(llmUsage.createdAt, monthStart())))
      .groupBy(llmUsage.agentRole, llmUsage.provider, llmUsage.model);
    return rows.map((r) => ({ ...r, inputTokens: Number(r.inputTokens ?? 0), outputTokens: Number(r.outputTokens ?? 0), costUsd: Number(r.costUsd ?? 0) }));
  });

  // ─── Runs ──────────────────────────────────────────────────────────────────
  app.post("/products/:id/runs", async (req, reply) => {
    const { id } = Id.parse(req.params);
    await assertRepoReadyForBuild(id, req.body);
    const run = await c.runs.create(id, req.body as never);
    return reply.code(202).send(run);
  });

  app.get("/runs", async (req) => {
    const q = z.object({ productId: z.string().uuid().optional(), status: z.enum(RUN_STATUSES).optional(), limit: Limit }).parse(req.query);
    const where: SQL[] = [];
    if (q.productId) where.push(eq(workflowRuns.productId, q.productId));
    if (q.status) where.push(eq(workflowRuns.status, q.status));
    return c.db.select().from(workflowRuns).where(and(...where)).orderBy(desc(workflowRuns.createdAt)).limit(q.limit);
  });

  app.get("/runs/:id", async (req) => {
    const { id } = Id.parse(req.params);
    const run = await c.store.getRun(id);
    const [tasks, runApprovals, spentUsd] = await Promise.all([
      c.db.select().from(agentTasks).where(eq(agentTasks.runId, id)).orderBy(agentTasks.createdAt),
      c.db.select().from(approvals).where(eq(approvals.runId, id)).orderBy(approvals.createdAt),
      c.budget.runSpendUsd(id),
    ]);
    const taskIds = tasks.map((t) => t.id);
    const runArtifacts = taskIds.length
      ? await c.db
          .select({ id: artifacts.id, taskId: artifacts.taskId, type: artifacts.type, title: artifacts.title, version: artifacts.version, metadata: artifacts.metadata })
          .from(artifacts)
          .where(inArray(artifacts.taskId, taskIds))
      : [];
    return { ...run, spentUsd, tasks, approvals: runApprovals, artifacts: runArtifacts };
  });

  app.post("/runs/:id/cancel", async (req) => {
    await c.runs.cancel(Id.parse(req.params).id);
    return { ok: true };
  });

  /** The venture's build plan: work items of its latest architecture, built and still to build. */
  app.get("/products/:id/build-plan", async (req) => {
    const plan = await buildPlan(c.db, Id.parse(req.params).id);
    return { architectureId: plan.architectureId, planned: plan.planned.map((w) => ({ id: w.id, title: w.title })), built: plan.built, remaining: plan.remaining.map((w) => ({ id: w.id, title: w.title })) };
  });

  /** Code delivery: where each approved change set of the mission stands (pull request opened or not). */
  app.get("/runs/:id/delivery", async (req) => deliveryStatus(c, Id.parse(req.params).id));
  /** Opens the missing pull requests, in order and stacked (the CEO confirmed the list in the dashboard). */
  app.post("/runs/:id/deliver", async (req) => deliverRun(c, Id.parse(req.params).id));

  app.post("/runs/:id/retry", async (req, reply) => {
    await c.runs.retry(Id.parse(req.params).id);
    return reply.code(202).send({ ok: true });
  });

  // ─── Approvals (CEO inbox) ─────────────────────────────────────────────────
  app.get("/approvals", async (req) => {
    const q = z.object({ status: z.enum(APPROVAL_STATUSES).optional(), productId: z.string().uuid().optional(), limit: Limit }).parse(req.query);
    const where: SQL[] = [];
    if (q.status) where.push(eq(approvals.status, q.status));
    if (q.productId) where.push(eq(approvals.productId, q.productId));
    return c.db
      .select({
        id: approvals.id,
        productId: approvals.productId,
        productName: products.name,
        runId: approvals.runId,
        taskId: approvals.taskId,
        type: approvals.type,
        status: approvals.status,
        requestedBy: approvals.requestedBy,
        title: approvals.title,
        summary: approvals.summary,
        amountUsd: approvals.amountUsd,
        createdAt: approvals.createdAt,
        decidedAt: approvals.decidedAt,
      })
      .from(approvals)
      .innerJoin(products, eq(approvals.productId, products.id))
      .where(and(...where))
      .orderBy(desc(approvals.createdAt))
      .limit(q.limit);
  });

  app.get("/approvals/:id", async (req) => c.store.getApproval(Id.parse(req.params).id));

  app.post("/approvals/:id/decision", async (req, reply) => {
    const approval = await c.runs.decide(Id.parse(req.params).id, req.body as never);
    return reply.code(202).send(approval);
  });

  // ─── Artifacts ─────────────────────────────────────────────────────────────
  app.get("/artifacts", async (req) => {
    const q = z.object({ productId: z.string().uuid(), type: z.enum(ARTIFACT_TYPES).optional(), limit: Limit }).parse(req.query);
    return c.db
      .select({ id: artifacts.id, type: artifacts.type, title: artifacts.title, version: artifacts.version, metadata: artifacts.metadata, createdAt: artifacts.createdAt })
      .from(artifacts)
      .where(and(eq(artifacts.productId, q.productId), q.type ? eq(artifacts.type, q.type) : undefined))
      .orderBy(desc(artifacts.createdAt))
      .limit(q.limit);
  });

  app.get("/artifacts/:id", async (req) => {
    const { id } = Id.parse(req.params);
    const [row] = await c.db.select().from(artifacts).where(eq(artifacts.id, id));
    if (!row) throw new NotFoundError("Artifact", id);
    return row;
  });

  // ─── Memory ────────────────────────────────────────────────────────────────
  app.get("/memories", async (req) => {
    const q = z
      .object({
        scope: z.enum(MEMORY_SCOPES).optional(),
        productId: z.string().uuid().optional(),
        agentRole: z.enum(AGENT_ROLES).optional(),
        q: z.string().min(2).max(500).optional(),
        limit: Limit,
      })
      .parse(req.query);
    if (q.q && q.productId && q.agentRole) {
      return c.memory.recall({ productId: q.productId, agentRole: q.agentRole, query: q.q, limit: q.limit });
    }
    const where: SQL[] = [];
    if (q.scope) where.push(eq(memories.scope, q.scope));
    if (q.productId) where.push(eq(memories.productId, q.productId));
    if (q.agentRole) where.push(eq(memories.agentRole, q.agentRole));
    if (q.q) where.push(sql`${memories.content} ILIKE ${`%${q.q}%`}`);
    return c.db
      .select({
        id: memories.id,
        scope: memories.scope,
        productId: memories.productId,
        agentRole: memories.agentRole,
        kind: memories.kind,
        content: memories.content,
        tags: memories.tags,
        outcomeScore: memories.outcomeScore,
        usageCount: memories.usageCount,
        createdAt: memories.createdAt,
      })
      .from(memories)
      .where(and(...where))
      .orderBy(desc(memories.createdAt))
      .limit(q.limit);
  });

  /** The CEO can teach the studio directly (e.g. "Never propose paid ads before product-market fit"). */
  app.post("/memories", async (req, reply) => {
    const m = CreateMemorySchema.parse(req.body);
    if (m.scope === "product" && !m.productId) throw new AppError("productId is required for product memories", "validation_error", 400);
    const result = await c.memory.remember({ ...m, productId: m.scope === "product" ? m.productId : null, outcomeScore: 0.5, metadata: { author: "ceo" } });
    return reply.code(201).send(result);
  });

  // ─── Activity ──────────────────────────────────────────────────────────────
  app.get("/events", async (req) => {
    const q = z.object({ productId: z.string().uuid().optional(), runId: z.string().uuid().optional(), limit: Limit }).parse(req.query);
    return c.db
      .select()
      .from(agentEvents)
      .where(and(q.productId ? eq(agentEvents.productId, q.productId) : undefined, q.runId ? eq(agentEvents.runId, q.runId) : undefined))
      .orderBy(desc(agentEvents.id))
      .limit(q.limit);
  });

  app.get("/events/stream", async (req, reply) => {
    const q = z.object({ productId: z.string().uuid().optional(), runId: z.string().uuid().optional() }).parse(req.query);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": (req.headers.origin as string | undefined) ?? "*",
    });
    res.write(": connected\n\n");
    const unsubscribe = hub.subscribe((e) => {
      if (q.productId && e.productId !== q.productId) return;
      if (q.runId && e.runId !== q.runId) return;
      res.write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  return app;
}
