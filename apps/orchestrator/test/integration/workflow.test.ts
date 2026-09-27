import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { pino } from "pino";
import { agentEvents, agentTasks, approvals, artifacts, llmUsage, memories, OPTIFLOW_PROFILE, products, workflowRuns } from "@vsos/db";
import { mockPassingReview } from "../../src/agents/critic.js";
import { getAgent } from "../../src/agents/registry.js";
import { loadConfig } from "../../src/config.js";
import { createContainer, type Container } from "../../src/container.js";
import { TEST_DATABASE_URL } from "../global-setup.js";

async function makeContainer(env: Record<string, string> = {}): Promise<Container> {
  const config = loadConfig({
    DATABASE_URL: TEST_DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
    LLM_MODE: "mock",
    NODE_ENV: "test",
    ...env,
  });
  return createContainer(config, { queue: "inline", log: pino({ level: "silent" }) });
}

async function createProduct(c: Container, budgetUsd = 500): Promise<string> {
  const [p] = await c.db
    .insert(products)
    .values({
      slug: `optiflow-${crypto.randomUUID().slice(0, 8)}`,
      name: "OptiFlow AI",
      tagline: "AI-driven experimentation at the edge",
      status: "building",
      monthlyBudgetUsd: budgetUsd,
      profile: OPTIFLOW_PROFILE,
    })
    .returning();
  return p!.id;
}

const pendingApproval = async (c: Container, runId: string) =>
  (await c.db.select().from(approvals).where(and(eq(approvals.runId, runId), eq(approvals.status, "pending"))))[0];

const runRow = async (c: Container, runId: string) => (await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, runId)))[0]!;

/** Approves every gate until the run leaves the paused state. Returns the approval types seen. */
async function approveAll(c: Container, runId: string): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < 20; i++) {
    const a = await pendingApproval(c, runId);
    if (!a) break;
    seen.push(a.type);
    await c.runs.decide(a.id, { decision: "approved", note: null });
  }
  return seen;
}

describe("build workflow (mock LLM, real Postgres + checkpointer)", () => {
  let c: Container;
  let productId: string;

  beforeAll(async () => {
    c = await makeContainer();
  });
  afterAll(async () => {
    await c.close();
  });
  beforeEach(async () => {
    c.mock.reset();
    productId = await createProduct(c);
  });

  it("runs Researcher → CPO → CDO → CTO → Dev → DevOps, pausing at every CEO gate, and learns", async () => {
    const run = await c.runs.create(productId, { goal: "Validate, define, design and architect the OptiFlow AI MVP", maxDevWorkItems: 2 });

    // Research has no gate, so the first stop is the PRD.
    let pending = await pendingApproval(c, run.id);
    expect(pending?.type).toBe("prd");
    expect((await runRow(c, run.id)).status).toBe("paused");

    const gates = await approveAll(c, run.id);
    expect(gates).toEqual(["prd", "design", "architecture", "pull_request", "pull_request", "release"]);
    expect((await runRow(c, run.id)).status).toBe("completed");

    const produced = await c.db.select({ type: artifacts.type, data: artifacts.data }).from(artifacts).where(eq(artifacts.productId, productId));
    expect(produced.map((a) => a.type).sort()).toEqual(["architecture", "code_change", "code_change", "design_spec", "prd", "release_plan", "research_report"]);
    // Artifacts store the structured output for downstream agents.
    const prd = produced.find((a) => a.type === "prd")!;
    expect(getAgent("cpo").schema.safeParse(prd.data).success).toBe(true);

    const tasks = await c.db.select().from(agentTasks).where(eq(agentTasks.runId, run.id));
    expect(tasks).toHaveLength(7);
    expect(tasks.every((t) => t.status === "completed")).toBe(true);
    expect(new Set(tasks.filter((t) => t.agentRole === "dev").map((t) => t.workItemKey))).toEqual(new Set(["wi-data-model", "wi-experiment-api"]));

    // Downstream agents received upstream artifacts and the product profile in their prompts.
    const ctoCall = c.mock.calls.find((call) => call.system.includes(getAgent("cto").systemPrompt.slice(0, 200)));
    expect(ctoCall?.user).toContain('role="cpo"');
    expect(ctoCall?.user).toContain("<product>");

    // Every model call is attributed and costed.
    const usage = await c.db.select().from(llmUsage).where(eq(llmUsage.runId, run.id));
    expect(usage.length).toBeGreaterThanOrEqual(12); // 6 acts + 6 critic reviews (+ web research)

    // Product knowledge was distilled into memory.
    const productMemories = await c.db.select().from(memories).where(eq(memories.productId, productId));
    expect(productMemories.length).toBeGreaterThan(5);
    expect(productMemories.every((m) => m.embedding !== null)).toBe(true);

    const events = await c.db.select({ type: agentEvents.type }).from(agentEvents).where(eq(agentEvents.runId, run.id));
    const types = new Set(events.map((e) => e.type));
    for (const t of ["run.queued", "stage.started", "agent.acting", "review.passed", "approval.requested", "stage.completed", "run.completed"]) {
      expect(types).toContain(t);
    }
  });

  it("sends rejected work back to the same agent with the CEO's feedback, and remembers it", async () => {
    const run = await c.runs.create(productId, { goal: "Define the OptiFlow AI MVP", stages: ["researcher", "cpo"] });
    const prdGate = (await pendingApproval(c, run.id))!;
    c.mock.calls.length = 0;

    await c.runs.decide(prdGate.id, { decision: "rejected", note: "Add a pricing experiment for the Growth tier before GA." });

    const cpoCall = c.mock.calls.find((call) => call.schemaName === getAgent("cpo").schemaName);
    expect(cpoCall?.user).toContain("<ceo_feedback>");
    expect(cpoCall?.user).toContain("Add a pricing experiment for the Growth tier before GA.");
    expect(cpoCall?.user).toContain("<previous_attempt>");

    const second = (await pendingApproval(c, run.id))!;
    expect(second.id).not.toBe(prdGate.id);
    await c.runs.decide(second.id, { decision: "approved", note: null });
    expect((await runRow(c, run.id)).status).toBe("completed");

    const ceoMemories = await c.db.select().from(memories).where(and(eq(memories.productId, productId), eq(memories.agentRole, "cpo")));
    expect(ceoMemories.some((m) => m.content.includes("pricing experiment") && m.tags.includes("ceo-feedback"))).toBe(true);
  });

  it("loops act → critic until the attempt cap, then escalates to the CEO; critic lessons become studio memory", async () => {
    const cpo = getAgent("cpo");
    const failing = {
      ...mockPassingReview(cpo.rubric),
      criteria: cpo.rubric.criteria.map((cr) => ({ criterionId: cr.id, score: 4, rationale: "Too vague" })),
      requiredChanges: ["Quantify every success metric with a baseline and a target date"],
      lessonsForAgent: ["Always attach a baseline, target and deadline to each success metric"],
      summary: "Metrics are not measurable.",
    };
    c.mock.override = (call) => (call.schemaName === "critic_review" && call.user.includes('agent="cpo"') ? failing : undefined);

    const run = await c.runs.create(productId, { goal: "Define the OptiFlow AI MVP", stages: ["researcher", "cpo"], maxAttemptsPerStage: 2 });
    const escalation = (await pendingApproval(c, run.id))!;
    expect(escalation.type).toBe("escalation");

    const [task] = await c.db.select().from(agentTasks).where(and(eq(agentTasks.runId, run.id), eq(agentTasks.agentRole, "cpo")));
    expect(task!.attempts).toBe(2);
    expect((task!.reviews as unknown[]).length).toBe(2);

    await c.runs.decide(escalation.id, { decision: "approved", note: "Accept for now." });
    expect((await runRow(c, run.id)).status).toBe("completed");

    const lessons = await c.db.select().from(memories).where(and(eq(memories.scope, "studio"), eq(memories.agentRole, "cpo")));
    expect(lessons.some((m) => m.content.includes("baseline, target and deadline"))).toBe(true);
    const mistakes = await c.db.select().from(memories).where(and(eq(memories.productId, productId), eq(memories.kind, "mistake")));
    expect(mistakes.length).toBeGreaterThan(0);
  });

  it("stops at the next step boundary when the CEO cancels", async () => {
    const run = await c.runs.create(productId, { goal: "Define the OptiFlow AI MVP", stages: ["researcher", "cpo"] });
    await c.runs.cancel(run.id);
    expect((await runRow(c, run.id)).status).toBe("cancelled");
    expect(await pendingApproval(c, run.id)).toBeUndefined();
  });
});

describe("budget guard", () => {
  let c: Container;
  beforeAll(async () => {
    // Price mock tokens so a single call is expensive enough to hit the run cap.
    c = await makeContainer({ MODEL_PRICING_JSON: JSON.stringify({ "mock:mock": { inputPerMTok: 500, outputPerMTok: 500 } }) });
  });
  afterAll(async () => {
    await c.close();
  });

  it("pauses the run with a budget approval, and resumes from the checkpoint after a top-up", async () => {
    const productId = await createProduct(c, 10_000);
    const run = await c.runs.create(productId, { goal: "Validate the OptiFlow AI market", stages: ["researcher", "cpo"], costLimitUsd: 0.5 });

    const budgetStop = (await pendingApproval(c, run.id))!;
    expect(budgetStop.type).toBe("budget");
    expect(budgetStop.taskId).toBeNull();
    const paused = await runRow(c, run.id);
    expect(paused.status).toBe("paused");
    expect(paused.error).toMatch(/cap/i);

    await c.runs.decide(budgetStop.id, { decision: "approved", note: null, amountUsd: 1_000 });
    const next = (await pendingApproval(c, run.id))!;
    expect(next.type).toBe("prd");
    expect(((await runRow(c, run.id)).input as { costLimitUsd: number }).costLimitUsd).toBeCloseTo(1_000.5);
  });
});
