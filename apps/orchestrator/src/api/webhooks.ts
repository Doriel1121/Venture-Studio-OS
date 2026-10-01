import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { IncidentSeverity } from "@vsos/shared";
import { products, toolInvocations } from "@vsos/db";
import type { Container } from "../container.js";
import { ingestRepoEvent, parseGithubRepoEvent } from "../repo/revisions.js";
import { dispatchIncident, resolveIncidentByChange } from "../heal/dispatch.js";
import { cleanupPreviewDatabases } from "../repo/cloud-cleanup.js";

/** HMAC-SHA256 hex of the raw body, compared in constant time. */
export function validSignature(secret: string, rawBody: string, provided: string | undefined, prefix = ""): boolean {
  if (!provided) return false;
  const expected = prefix + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(provided.trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

const SENTRY_LEVEL: Record<string, IncidentSeverity> = { fatal: "critical", error: "high", warning: "medium", info: "low", debug: "low" };

/**
 * Inbound webhooks. Encapsulated plugin with a raw-body JSON parser (signatures are computed over exact bytes).
 * A webhook is disabled (404) until its secret is configured, and every request must carry a valid signature.
 */
export async function registerWebhooks(app: FastifyInstance, c: Container) {
  await app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) => done(null, body));

    scope.post("/webhooks/github", async (req, reply) => {
      const secret = c.config.GITHUB_WEBHOOK_SECRET;
      if (!secret) return reply.code(404).send({ error: "github webhook not configured" });
      const raw = String(req.body ?? "");
      if (!validSignature(secret, raw, req.headers["x-hub-signature-256"] as string | undefined, "sha256=")) {
        c.log.warn({ ip: req.ip }, "rejected GitHub webhook with an invalid signature");
        return reply.code(401).send({ error: "invalid signature" });
      }
      const event = req.headers["x-github-event"];
      const payload = JSON.parse(raw) as { action?: string; pull_request?: { number: number; merged: boolean; merge_commit_sha: string | null; head?: { ref?: string } }; repository?: { full_name: string } };
      const repoEvent = parseGithubRepoEvent(typeof event === "string" ? event : undefined, payload);
      if (repoEvent) await ingestRepoEvent({ db: c.db, runs: c.runs, events: c.events }, repoEvent);
      if (event === "pull_request" && payload.action === "closed" && payload.pull_request && payload.repository) {
        const changes = await c.trail.findChangeByRefs({ repo: payload.repository.full_name, prNumber: payload.pull_request.number });
        for (const change of changes) {
          const merged = payload.pull_request.merged;
          await c.trail.updateChangeStatus(change.id, merged ? "merged" : "discarded", merged ? { mergeSha: payload.pull_request.merge_commit_sha } : { closedWithoutMerge: true });
          // A merged heal PR resolves its incident; the incident reopens as regressed if the error comes back.
          if (merged) await resolveIncidentByChange(c.db, c.events, change.id, payload.pull_request.merge_commit_sha);
          // A human merging the agent's PR is a positive signal for earned trust; closing it is neutral.
          if (merged && change.toolInvocationId) {
            await c.db
              .update(toolInvocations)
              .set({ outcome: "good", outcomeNote: "PR merged by a human" })
              .where(and(eq(toolInvocations.id, change.toolInvocationId), eq(toolInvocations.outcome, "unknown")));
          }
          await c.events.emit({
            productId: change.productId,
            type: merged ? "change.merged" : "change.discarded",
            message: `${merged ? "Merged" : "Closed without merge"}: ${change.title} (PR #${payload.pull_request.number})`,
            data: { changeId: change.id },
          });
        }
        // The closed PR's preview database and branch-scoped variables go with it.
        const headRef = payload.pull_request.head?.ref;
        if (headRef) {
          const ventures = await c.db.select({ id: products.id }).from(products).where(sql`lower(${products.repoUrl}) = lower(${`https://github.com/${payload.repository.full_name}`})`);
          for (const v of ventures) await cleanupPreviewDatabases(c, v.id, { onlyBranch: headRef }).catch((err: unknown) => c.log.warn({ err }, "preview database cleanup failed"));
        }
      }
      return reply.code(202).send({ ok: true });
    });

    scope.post("/webhooks/sentry/:productId", async (req, reply) => {
      const secret = c.config.SENTRY_WEBHOOK_SECRET;
      if (!secret) return reply.code(404).send({ error: "sentry webhook not configured" });
      const raw = String(req.body ?? "");
      if (!validSignature(secret, raw, req.headers["sentry-hook-signature"] as string | undefined)) {
        c.log.warn({ ip: req.ip }, "rejected Sentry webhook with an invalid signature");
        return reply.code(401).send({ error: "invalid signature" });
      }
      const { productId } = z.object({ productId: z.string().uuid() }).parse(req.params);
      const [product] = await c.db.select({ id: products.id }).from(products).where(eq(products.id, productId));
      if (!product) return reply.code(404).send({ error: "unknown venture" });

      const body = JSON.parse(raw) as { action?: string; data?: { issue?: SentryIssue; event?: SentryEvent } };
      const issue = body.data?.issue;
      const event = body.data?.event;
      const id = issue?.id ?? event?.issue_id ?? event?.event_id;
      if (!id) return reply.code(202).send({ ignored: true });
      const res = await c.trail.upsertIncident({
        productId,
        source: "sentry",
        fingerprint: String(id),
        title: (issue?.title ?? event?.title ?? "Sentry error").slice(0, 300),
        severity: SENTRY_LEVEL[(issue?.level ?? event?.level ?? "error").toLowerCase()] ?? "high",
        externalId: String(id),
        externalUrl: issue?.permalink ?? event?.web_url ?? null,
        culprit: issue?.culprit ?? event?.culprit ?? null,
        evidence: JSON.stringify(event?.exception ?? issue?.metadata ?? {}, null, 1),
        metadata: { resource: req.headers["sentry-hook-resource"] ?? null, action: body.action ?? null },
      });
      // New incidents and regressions go to the heal dispatcher (policy: off / ask / auto, circuit breaker).
      const heal = res.created || res.regressed ? await dispatchIncident({ db: c.db, runs: c.runs, events: c.events }, res.id).catch((err: unknown) => (c.log.warn({ err }, "heal dispatch failed"), null)) : null;
      return reply.code(202).send({ ...res, heal });
    });
  });
}

interface SentryIssue {
  id?: string;
  title?: string;
  culprit?: string;
  level?: string;
  permalink?: string;
  metadata?: unknown;
}
interface SentryEvent {
  event_id?: string;
  issue_id?: string;
  title?: string;
  culprit?: string;
  level?: string;
  web_url?: string;
  exception?: unknown;
}
