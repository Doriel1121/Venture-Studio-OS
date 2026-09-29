import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNull, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  ACTION_OUTCOMES,
  ACTION_STATUSES,
  ASSET_KINDS,
  AUTONOMY_MODES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INTEGRATIONS,
  TOOL_CATEGORIES,
  TOOL_RISKS,
  type IntegrationId,
} from "@vsos/shared";
import { autonomyPolicies, changeLog, incidents, toolInvocations } from "@vsos/db";
import { redact } from "../actions/guards.js";
import { dispatchIncident } from "../heal/dispatch.js";
import { DEFAULT_LIMITS, DEFAULT_MODE, RISK_CEILING } from "../actions/policy.js";
import type { Container } from "../container.js";
import { AppError, NotFoundError } from "../errors.js";

const Id = z.object({ id: z.string().uuid() });
const ProductQuery = z.object({ productId: z.string().uuid().optional() });
const Limit = z.coerce.number().int().min(1).max(500).default(100);

const ScopeSchema = z.string().refine(
  (s) =>
    s === "*" ||
    (s.startsWith("category:") && (TOOL_CATEGORIES as readonly string[]).includes(s.slice(9))) ||
    (s.startsWith("risk:") && (TOOL_RISKS as readonly string[]).includes(s.slice(5))) ||
    /^tool:[a-z]+\.[a-z0-9_]+$/.test(s),
  "scope must be '*', 'category:<category>', 'risk:<risk>' or 'tool:<toolId>'",
);

const PolicyInput = z.object({
  productId: z.string().uuid().nullable(),
  scope: ScopeSchema,
  mode: z.enum(AUTONOMY_MODES),
  trustThreshold: z.number().int().min(1).max(100).default(DEFAULT_LIMITS.trustThreshold),
  maxAutoPerDay: z.number().int().min(0).max(1000).default(DEFAULT_LIMITS.maxAutoPerDay),
  cooldownHours: z.number().int().min(0).max(24 * 30).default(DEFAULT_LIMITS.cooldownHours),
  reconfirmEvery: z.number().int().min(1).max(1000).default(DEFAULT_LIMITS.reconfirmEvery),
  note: z.string().max(500).nullable().default(null),
});

/** Governance API: integrations, autonomy, kill switch, action audit log, change log, incidents. */
export function registerActionRoutes(app: FastifyInstance, c: Container) {
  // ─── Integrations & credentials ─────────────────────────────────────────────
  app.get("/integrations", async (req) => {
    const { productId } = ProductQuery.parse(req.query);
    const stored = await c.connections.list(productId ?? null);
    return {
      actionsMode: c.config.ACTIONS_MODE,
      vaultAvailable: c.vault.available,
      integrations: await Promise.all(
        c.tools.allIntegrations().map(async (def) => {
          const resolved = await c.connections.resolve(def, productId ?? null);
          const rows = stored.filter((s) => s.integration === def.id);
          return {
            id: def.id,
            name: def.name,
            description: def.description,
            livePhase: def.livePhase,
            docsUrl: def.docsUrl,
            testable: !!def.healthCheck,
            credentials: def.credentials.map(({ pattern: _p, ...spec }) => spec),
            defaultSettings: def.defaultSettings,
            connection: {
              source: resolved.source,
              missing: resolved.missing,
              stored: rows.map((r) => ({ productId: r.productId, status: r.status, hints: r.hints, settings: r.settings, lastCheckedAt: r.lastCheckedAt, lastError: r.lastError })),
            },
            tools: c.tools.toolsOf(def.id).map((t) => ({
              id: t.id,
              title: t.title,
              description: t.description,
              category: t.category,
              risk: t.risk,
              maxAutonomy: t.maxAutonomy,
              allowedRoles: t.allowedRoles,
              liveAvailable: !!t.execute,
              rateLimitPerHour: t.rateLimitPerHour ?? null,
            })),
          };
        }),
      ),
    };
  });

  app.put("/integrations/:integration/connection", async (req, reply) => {
    const { integration } = z.object({ integration: z.enum(INTEGRATIONS) }).parse(req.params);
    const body = z
      .object({ productId: z.string().uuid().nullable().default(null), credentials: z.record(z.string(), z.string()), settings: z.record(z.string(), z.unknown()).default({}) })
      .parse(req.body);
    const def = c.tools.integration(integration);
    await c.connections.save(def, body.productId, body.credentials, body.settings);
    await c.events.emit({ productId: body.productId, type: "integration.connected", message: `${def.name} credentials saved${body.productId ? "" : " (studio-wide)"}` });
    return reply.code(204).send();
  });

  app.delete("/integrations/:integration/connection", async (req, reply) => {
    const { integration } = z.object({ integration: z.enum(INTEGRATIONS) }).parse(req.params);
    const { productId } = ProductQuery.parse(req.query);
    const def = c.tools.integration(integration);
    await c.connections.disconnect(def, productId ?? null);
    await c.events.emit({ productId: productId ?? null, type: "integration.disconnected", message: `${def.name} disconnected` });
    return reply.code(204).send();
  });

  app.post("/integrations/:integration/test", async (req) => {
    const { integration } = z.object({ integration: z.enum(INTEGRATIONS) }).parse(req.params);
    const { productId } = z.object({ productId: z.string().uuid().nullable().default(null) }).parse(req.body ?? {});
    const def = c.tools.integration(integration as IntegrationId);
    if (!def.healthCheck) return { ok: false, detail: "This integration has no connection test yet" };
    const resolved = await c.connections.resolve(def, productId);
    if (resolved.source === null) return { ok: false, detail: `Missing credentials: ${resolved.missing.join(", ")}` };
    const result = await def.healthCheck(resolved.creds, resolved.settings);
    await c.connections.recordCheck(def, resolved.source === "venture" ? productId : null, result.ok, result.detail);
    return { ...result, source: resolved.source };
  });

  // ─── Autonomy policies & earned trust ───────────────────────────────────────
  app.get("/autonomy", async (req) => {
    const { productId } = ProductQuery.parse(req.query);
    const rows = await c.db
      .select()
      .from(autonomyPolicies)
      .where(productId ? or(eq(autonomyPolicies.productId, productId), isNull(autonomyPolicies.productId)) : isNull(autonomyPolicies.productId))
      .orderBy(autonomyPolicies.scope);
    const tools = await Promise.all(
      c.tools.allTools().map(async (t) => {
        const policy = await c.policies.resolve(t, t.risk, productId ?? null);
        const trust = policy.effectiveMode === "earned_trust" ? await c.policies.trust(t, productId ?? null, policy) : null;
        return {
          toolId: t.id,
          title: t.title,
          integration: t.integration,
          category: t.category,
          risk: t.risk,
          maxAutonomy: t.maxAutonomy,
          policySource: policy.source,
          configuredMode: policy.configuredMode,
          effectiveMode: policy.effectiveMode,
          trust: trust ? { auto: trust.auto, streak: trust.streak, threshold: trust.threshold, reason: trust.reason } : null,
        };
      }),
    );
    return { defaults: { byRisk: DEFAULT_MODE, ceilings: RISK_CEILING, limits: DEFAULT_LIMITS }, policies: rows, tools, killSwitch: await c.killSwitch.state() };
  });

  app.put("/autonomy/policies", async (req) => {
    const p = PolicyInput.parse(req.body);
    const [row] = await c.db
      .insert(autonomyPolicies)
      .values(p)
      .onConflictDoUpdate({
        target: [autonomyPolicies.productId, autonomyPolicies.scope],
        set: { mode: p.mode, trustThreshold: p.trustThreshold, maxAutoPerDay: p.maxAutoPerDay, cooldownHours: p.cooldownHours, reconfirmEvery: p.reconfirmEvery, note: p.note },
      })
      .returning();
    await c.events.emit({ productId: p.productId, type: "autonomy.changed", message: `Autonomy for ${p.scope} set to ${p.mode}${p.productId ? "" : " (studio-wide)"}`, data: p });
    return row;
  });

  app.delete("/autonomy/policies/:id", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const [row] = await c.db.delete(autonomyPolicies).where(eq(autonomyPolicies.id, id)).returning();
    if (!row) throw new NotFoundError("Policy", id);
    await c.events.emit({ productId: row.productId, type: "autonomy.changed", message: `Autonomy rule ${row.scope} removed (defaults apply)` });
    return reply.code(204).send();
  });

  // ─── Kill switch ────────────────────────────────────────────────────────────
  app.get("/kill-switch", async () => c.killSwitch.state());
  app.post("/kill-switch", async (req) => {
    const { engaged, reason } = z.object({ engaged: z.boolean(), reason: z.string().max(500).nullable().default(null) }).parse(req.body);
    const state = await c.killSwitch.set(engaged, reason);
    await c.events.emit({ productId: null, type: engaged ? "kill_switch.engaged" : "kill_switch.released", message: engaged ? `Kill switch ENGAGED: all real-world actions are blocked${reason ? ` (${reason})` : ""}` : "Kill switch released" });
    return state;
  });

  // ─── Action audit log ───────────────────────────────────────────────────────
  app.get("/actions", async (req) => {
    const q = z
      .object({
        productId: z.string().uuid().optional(),
        runId: z.string().uuid().optional(),
        status: z.enum(ACTION_STATUSES).optional(),
        toolId: z.string().optional(),
        limit: Limit,
      })
      .parse(req.query);
    const where: SQL[] = [];
    if (q.productId) where.push(eq(toolInvocations.productId, q.productId));
    if (q.runId) where.push(eq(toolInvocations.runId, q.runId));
    if (q.status) where.push(eq(toolInvocations.status, q.status));
    if (q.toolId) where.push(eq(toolInvocations.toolId, q.toolId));
    const rows = await c.db
      .select({
        id: toolInvocations.id,
        productId: toolInvocations.productId,
        runId: toolInvocations.runId,
        agentRole: toolInvocations.agentRole,
        toolId: toolInvocations.toolId,
        integration: toolInvocations.integration,
        risk: toolInvocations.risk,
        effectiveRisk: toolInvocations.effectiveRisk,
        category: toolInvocations.category,
        status: toolInvocations.status,
        decision: toolInvocations.decision,
        decisionReason: toolInvocations.decisionReason,
        executionMode: toolInvocations.executionMode,
        outcome: toolInvocations.outcome,
        approvalId: toolInvocations.approvalId,
        rationale: toolInvocations.rationale,
        durationMs: toolInvocations.durationMs,
        createdAt: toolInvocations.createdAt,
        finishedAt: toolInvocations.finishedAt,
      })
      .from(toolInvocations)
      .where(and(...where))
      .orderBy(desc(toolInvocations.createdAt))
      .limit(q.limit);
    return rows.map((r) => ({ ...r, title: safeTitle(c, r.toolId) }));
  });

  app.get("/actions/:id", async (req) => {
    const { id } = Id.parse(req.params);
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, id));
    if (!row) throw new NotFoundError("Action", id);
    const tool = (() => {
      try {
        return c.tools.tool(row.toolId);
      } catch {
        return null;
      }
    })();
    // The audit view never exposes secrets, and hides fields the tool marks as sensitive.
    return { ...row, input: redact(row.input, tool?.redact ?? []), title: tool?.title ?? row.toolId };
  });

  app.post("/actions/:id/outcome", async (req) => {
    const { id } = Id.parse(req.params);
    const { outcome, note } = z.object({ outcome: z.enum(ACTION_OUTCOMES), note: z.string().max(2_000).nullable().default(null) }).parse(req.body);
    await c.actions.setOutcome(id, outcome, note);
    return { ok: true };
  });

  // ─── Change log & incidents (the trail) ─────────────────────────────────────
  app.get("/changes", async (req) => {
    const q = z.object({ productId: z.string().uuid().optional(), limit: Limit }).parse(req.query);
    return c.db
      .select()
      .from(changeLog)
      .where(q.productId ? eq(changeLog.productId, q.productId) : undefined)
      .orderBy(desc(changeLog.createdAt))
      .limit(q.limit);
  });

  app.get("/incidents", async (req) => {
    const q = z.object({ productId: z.string().uuid().optional(), status: z.enum(INCIDENT_STATUSES).optional(), limit: Limit }).parse(req.query);
    const where: SQL[] = [];
    if (q.productId) where.push(eq(incidents.productId, q.productId));
    if (q.status) where.push(eq(incidents.status, q.status));
    return c.db.select().from(incidents).where(and(...where)).orderBy(desc(incidents.lastSeenAt)).limit(q.limit);
  });

  app.post("/incidents", async (req, reply) => {
    const body = z
      .object({
        productId: z.string().uuid(),
        title: z.string().min(5).max(300),
        severity: z.enum(INCIDENT_SEVERITIES).default("medium"),
        evidence: z.string().max(20_000).nullable().default(null),
      })
      .parse(req.body);
    const res = await c.trail.upsertIncident({ ...body, source: "manual", fingerprint: `manual:${crypto.randomUUID()}` });
    const heal = await dispatchIncident({ db: c.db, runs: c.runs, events: c.events }, res.id).catch((err: unknown) => (c.log.warn({ err }, "heal dispatch failed"), null));
    return reply.code(201).send({ ...res, heal });
  });

  /** "Heal now": an explicit CEO request starts a heal run (the fix itself still needs approval before it runs). */
  app.post("/incidents/:id/heal", async (req) => {
    const { id } = Id.parse(req.params);
    const [row] = await c.db.select({ id: incidents.id }).from(incidents).where(eq(incidents.id, id));
    if (!row) throw new NotFoundError("Incident", id);
    return dispatchIncident({ db: c.db, runs: c.runs, events: c.events }, id, { force: true });
  });

  app.patch("/incidents/:id", async (req) => {
    const { id } = Id.parse(req.params);
    const patch = z
      .object({ status: z.enum(INCIDENT_STATUSES).optional(), rootCause: z.string().max(5_000).optional(), fixSummary: z.string().max(5_000).optional() })
      .parse(req.body);
    const [row] = await c.db.select({ id: incidents.id }).from(incidents).where(eq(incidents.id, id));
    if (!row) throw new NotFoundError("Incident", id);
    if (Object.keys(patch).length === 0) throw new AppError("Nothing to update", "validation_error", 400);
    await c.trail.updateIncident(id, patch);
    return { ok: true };
  });

  // ─── Assets (UI recordings, screenshots, reports) ───────────────────────────
  app.get("/assets", async (req) => {
    const q = z.object({ productId: z.string().uuid().optional(), runId: z.string().uuid().optional(), kind: z.enum(ASSET_KINDS).optional(), limit: Limit }).parse(req.query);
    return c.assets.list(q);
  });

  app.get("/assets/:id/content", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const asset = await c.assets.get(id);
    const size = (await stat(asset.absolutePath)).size;
    reply.header("Content-Type", asset.mimeType).header("Accept-Ranges", "bytes").header("Cache-Control", "private, max-age=3600").header("X-Content-SHA256", asset.sha256);
    // Byte ranges so browsers can seek in videos.
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
      return reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).header("Content-Length", end - start + 1).send(createReadStream(asset.absolutePath, { start, end }));
    }
    return reply.header("Content-Length", size).send(createReadStream(asset.absolutePath));
  });
}

function safeTitle(c: Container, toolId: string): string {
  try {
    return c.tools.tool(toolId).title;
  } catch {
    return toolId;
  }
}
