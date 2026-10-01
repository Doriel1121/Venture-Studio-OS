import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { pino } from "pino";
import { ApiError } from "@google/genai";
import { approvals, changeLog, incidents, OPTIFLOW_PROFILE, products, workflowRuns } from "@vsos/db";
import { loadConfig } from "../../src/config.js";
import { createContainer, type Container } from "../../src/container.js";
import { dispatchIncident, resolveIncidentByChange } from "../../src/heal/dispatch.js";
import type { InlineWorkflowQueue } from "../../src/queue/queue.js";
import { TEST_DATABASE_URL } from "../global-setup.js";

let c: Container;

beforeAll(async () => {
  const config = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379", LLM_MODE: "mock", NODE_ENV: "test" });
  const offline = (async () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 })) as typeof fetch;
  c = await createContainer(config, { queue: "inline", log: pino({ level: "silent" }), fetchImpl: offline });
});
afterAll(async () => {
  await c.close();
});

async function venture(healing?: Record<string, unknown>) {
  const slug = `heal-${crypto.randomUUID().slice(0, 8)}`;
  const [p] = await c.db
    .insert(products)
    .values({ slug, name: "OptiFlow AI", status: "launched", monthlyBudgetUsd: 500, profile: OPTIFLOW_PROFILE, repoUrl: `https://github.com/acme/${slug}`, settings: healing ? { healing } : {} })
    .returning();
  return p!.id;
}

const deps = () => ({ db: c.db, runs: c.runs, events: c.events });
const sentry = (productId: string, fingerprint = "issue-1") =>
  c.trail.upsertIncident({ productId, source: "sentry", fingerprint, title: "TypeError: Cannot read properties of undefined (reading 'variants')", severity: "high", culprit: "src/app/api/experiments/[id]/route.ts in GET", evidence: "TypeError at GET (src/app/api/experiments/[id]/route.ts:18:32)" });

describe("interrupted runs", () => {
  it("resumes a run left 'running' by a stopped process, but never one that is really executing", async () => {
    const productId = await venture();
    const stale = new Date(Date.now() - 5 * 60_000);
    const mk = async () => {
      const [r] = await c.db.insert(workflowRuns).values({ productId, graph: "build", threadId: crypto.randomUUID(), status: "running", currentNode: "cdo:act", goal: "g", updatedAt: stale }).returning();
      return r!.id;
    };
    const orphan = await mk();
    const live = await mk();
    // The live run's executor holds its lock (as WorkflowEngine.withRunLock does).
    const holder = await c.pool.connect();
    await holder.query("SELECT pg_advisory_lock(hashtext($1))", [`run:${live}`]);
    try {
      const recovered = await c.recovery.reconcileInterrupted();
      expect(recovered).toContain(orphan);
      expect(recovered).not.toContain(live);
    } finally {
      await holder.query("SELECT pg_advisory_unlock(hashtext($1))", [`run:${live}`]);
      holder.release();
    }
    const [o] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, orphan));
    expect(o!.status).toBe("failed");
    expect(o!.failure).toMatchObject({ category: "interrupted", node: "cdo:act", autoRetries: 1 });
    expect((c.queue as InlineWorkflowQueue).delayed).toContainEqual(expect.objectContaining({ kind: "retry", runId: orphan }));
    const [l] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, live));
    expect(l!.status).toBe("running");
  });
});

describe("auto-healing", () => {
  it("asks first, heals through a CEO-approved fix, resolves on merge and re-heals a regression", async () => {
    const productId = await venture();
    const { id: incidentId } = await sentry(productId);

    const asked = await dispatchIncident(deps(), incidentId);
    expect(asked.state).toBe("asked");
    const [request] = await c.db.select().from(approvals).where(eq(approvals.id, (asked as { approvalId: string }).approvalId));
    expect(request!.payload).toMatchObject({ kind: "heal_request", incidentId });

    // Approving the request starts the heal run; the fix itself is the next gate.
    await c.runs.decide(request!.id, { decision: "approved", note: null });
    const [run] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.productId, productId));
    expect(run!.input).toMatchObject({ pipeline: ["sre"], incident: { id: incidentId }, costLimitUsd: 5 });
    let [inc] = await c.db.select().from(incidents).where(eq(incidents.id, incidentId));
    expect(inc!.status).toBe("triaging");

    const [gate] = await c.db.select().from(approvals).where(and(eq(approvals.runId, run!.id), eq(approvals.status, "pending")));
    expect(gate!.type).toBe("pull_request");
    await c.runs.decide(gate!.id, { decision: "approved", note: null });

    [inc] = await c.db.select().from(incidents).where(eq(incidents.id, incidentId));
    expect(inc!.status).toBe("fix_proposed");
    expect(inc!.rootCause).toBeTruthy();
    const [change] = await c.db.select().from(changeLog).where(eq(changeLog.id, inc!.fixChangeId!));
    expect(change!.incidentId).toBe(incidentId);
    const [done] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, run!.id));
    expect(done!.status).toBe("completed");

    // While a fix waits for review, the same incident is not healed twice.
    expect((await dispatchIncident(deps(), incidentId)).state).toBe("skipped");

    await resolveIncidentByChange(c.db, c.events, change!.id, "f".repeat(40));
    [inc] = await c.db.select().from(incidents).where(eq(incidents.id, incidentId));
    expect(inc!.status).toBe("resolved");

    // The error comes back: regressed, and a new heal is requested with the earlier attempt in context.
    const again = await sentry(productId);
    expect(again.regressed).toBe(true);
    const second = await dispatchIncident(deps(), incidentId);
    expect(second.state).toBe("asked");
    const [secondRequest] = await c.db.select().from(approvals).where(eq(approvals.id, (second as { approvalId: string }).approvalId));
    expect(secondRequest!.payload).toMatchObject({ attempts: [{ outcome: "merged" }] });
  });

  it("asks again after the CEO declined, instead of reusing the answered decision", async () => {
    const productId = await venture();
    const { id: incidentId } = await sentry(productId, "issue-3");
    const first = (await dispatchIncident(deps(), incidentId)) as { state: string; approvalId: string };
    await c.runs.decide(first.approvalId, { decision: "rejected", note: null });
    const second = (await dispatchIncident(deps(), incidentId)) as { state: string; approvalId: string };
    expect(second.state).toBe("asked");
    expect(second.approvalId).not.toBe(first.approvalId);
  });

  it("opens the circuit breaker after repeated attempts and escalates to the CEO", async () => {
    const productId = await venture({ mode: "auto", minSeverity: "low", maxAttempts: 1 });
    const { id: incidentId } = await sentry(productId, "issue-2");
    const first = await dispatchIncident(deps(), incidentId);
    expect(first.state).toBe("started");
    const [run] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.productId, productId));
    await c.runs.cancel(run!.id);
    const [inc] = await c.db.select().from(incidents).where(eq(incidents.id, incidentId));
    expect(inc!.status).toBe("open");
    const second = await dispatchIncident(deps(), incidentId);
    expect(second.state).toBe("circuit_open");
    const [esc] = await c.db.select().from(approvals).where(eq(approvals.id, (second as { approvalId: string }).approvalId));
    expect(esc!.type).toBe("escalation");
  });
});

describe("run self-healing", () => {
  it("diagnoses a temporary failure and schedules an automatic retry, but never retries a retired model", async () => {
    const productId = await venture();
    const run = await c.runs.create(productId, { goal: "A mission that will hit a provider outage", stages: ["cpo"] });
    const queue = c.queue as InlineWorkflowQueue;
    const before = queue.delayed.length;

    const overloaded = await c.recovery.handleFailure(run.id, new ApiError({ status: 503, message: "This model is currently experiencing high demand." }));
    expect(overloaded).toMatchObject({ category: "overloaded", autoRetries: 1, maxAutoRetries: 3 });
    expect(queue.delayed.length).toBe(before + 1);
    let [row] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, run.id));
    expect(row!.status).toBe("failed");
    expect(row!.failure).toMatchObject({ category: "overloaded", nextRetryAt: expect.any(String) });

    // A different kind of failure gets its own retry budget (an overload retry must not use up the quota-reset retry).
    const quota = await c.recovery.handleFailure(run.id, new ApiError({ status: 429, message: "Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier, limit: 20" }));
    expect(quota).toMatchObject({ category: "quota_daily", autoRetries: 1, maxAutoRetries: 1, nextRetryAt: expect.any(String) });
    expect(queue.delayed.length).toBe(before + 2);

    const retired = await c.recovery.handleFailure(run.id, new ApiError({ status: 404, message: "models/gemini-2.5-pro is no longer available to new users" }));
    expect(retired).toMatchObject({ category: "model_retired", nextRetryAt: null });
    expect(queue.delayed.length).toBe(before + 2);

    // A delayed retry that fires after the CEO cancelled must not revive the run.
    await c.db.update(workflowRuns).set({ status: "cancelled" }).where(eq(workflowRuns.id, run.id));
    await c.engine.retry(run.id);
    [row] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, run.id));
    expect(row!.status).toBe("cancelled");
  });
});
