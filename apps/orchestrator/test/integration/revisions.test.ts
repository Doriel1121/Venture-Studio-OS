import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { pino } from "pino";
import { approvals, changeLog, OPTIFLOW_PROFILE, products, repoRevisions, workflowRuns } from "@vsos/db";
import { loadConfig } from "../../src/config.js";
import { createContainer, type Container } from "../../src/container.js";
import { ingestRepoEvent, type RepoEvent } from "../../src/repo/revisions.js";
import { dispatchPendingRevisions, type RevisionPolicy } from "../../src/repo/dispatch.js";
import { TEST_DATABASE_URL } from "../global-setup.js";

let c: Container;

beforeAll(async () => {
  const config = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379", LLM_MODE: "mock", NODE_ENV: "test" });
  // GitHub is unreachable in tests: the analyst falls back to the commits and paths recorded with the revision.
  const offline = (async () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 })) as typeof fetch;
  c = await createContainer(config, { queue: "inline", log: pino({ level: "silent" }), fetchImpl: offline });
});
afterAll(async () => {
  await c.close();
});

async function venture(policy?: Partial<RevisionPolicy>) {
  const slug = `rev-${crypto.randomUUID().slice(0, 8)}`;
  const [p] = await c.db
    .insert(products)
    .values({ slug, name: "OptiFlow AI", status: "building", monthlyBudgetUsd: 500, profile: OPTIFLOW_PROFILE, repoUrl: `https://github.com/acme/${slug}`, settings: policy ? { revisions: policy } : {} })
    .returning();
  return { id: p!.id, fullName: `acme/${slug}` };
}

const push = (fullName: string, n: number): RepoEvent => ({
  fullName,
  branch: "main",
  commitSha: String(n).repeat(40).slice(0, 40),
  beforeSha: null,
  message: `feat: change ${n}`,
  paths: ["src/api/handler.ts"],
  event: "push",
});

const ingest = (e: RepoEvent) => ingestRepoEvent({ db: c.db, runs: c.runs, events: c.events }, e);
const runsOf = (productId: string) => c.db.select().from(workflowRuns).where(eq(workflowRuns.productId, productId));
const revisionsOf = (productId: string) => c.db.select().from(repoRevisions).where(eq(repoRevisions.productId, productId)).orderBy(repoRevisions.createdAt);

describe("repository change → analysis dispatch", () => {
  it("asks the CEO by default, folds a second push into one decision, and starts the review only on approval", async () => {
    const v = await venture();
    await ingest(push(v.fullName, 1));
    let revs = await revisionsOf(v.id);
    expect(revs[0]!.disposition).toBe("pending_review");
    expect(await runsOf(v.id)).toHaveLength(0);

    await ingest(push(v.fullName, 2));
    revs = await revisionsOf(v.id);
    expect(revs.map((r) => r.disposition)).toEqual(["superseded", "pending_review"]);
    const [first] = await c.db.select().from(approvals).where(eq(approvals.id, revs[0]!.approvalId!));
    // The superseded row now points at the newer decision; the older decision was expired.
    expect(first!.payload).toMatchObject({ kind: "revision_review", commits: [revs[0]!.commitSha, revs[1]!.commitSha] });
    const pending = await c.db.select().from(approvals).where(and(eq(approvals.productId, v.id), eq(approvals.status, "pending")));
    expect(pending).toHaveLength(1);
    const expired = await c.db.select().from(approvals).where(and(eq(approvals.productId, v.id), eq(approvals.status, "expired")));
    expect(expired).toHaveLength(1);

    await c.runs.decide(pending[0]!.id, { decision: "approved", note: null });
    const runs = await runsOf(v.id);
    expect(runs).toHaveLength(1);
    // The analyst goes first; a code change then goes to CTO + Dev, and without an approved PRD the CPO is added.
    expect((runs[0]!.input as { pipeline: string[] }).pipeline).toEqual(["analyst", "cpo", "cto", "dev"]);
    expect(pending[0]!.payload).toMatchObject({ stages: ["analyst", "cpo", "cto", "dev"] });
    expect(runs[0]!.input).toMatchObject({ costLimitUsd: 10, revision: { branch: "main", sha: revs[1]!.commitSha } });
    revs = await revisionsOf(v.id);
    expect(revs[1]!.disposition).toBe("rerun_queued");
    expect(revs[1]!.runId).toBe(runs[0]!.id);

    // The analysis is the first gate. Nothing touches the profile until the CEO approves it.
    const [analysis] = await c.db.select().from(approvals).where(and(eq(approvals.runId, runs[0]!.id), eq(approvals.status, "pending")));
    expect(analysis!.type).toBe("analysis");
    const [before] = await c.db.select({ profile: products.profile }).from(products).where(eq(products.id, v.id));
    await c.runs.decide(analysis!.id, { decision: "approved", note: null });
    const [after] = await c.db.select({ profile: products.profile }).from(products).where(eq(products.id, v.id));
    const added = (after!.profile.currentCapabilities ?? []).filter((x) => !(before!.profile.currentCapabilities ?? []).includes(x));
    expect(added).toHaveLength(1);
    const [logged] = await c.db.select().from(changeLog).where(and(eq(changeLog.productId, v.id), eq(changeLog.kind, "data")));
    expect(logged).toMatchObject({ status: "applied", agentRole: "analyst", authorizedBy: "gate" });
    expect((logged!.refs as { before: { currentCapabilities: string[] } }).before.currentCapabilities).toEqual(before!.profile.currentCapabilities);
    // The review moves on to the product side, which now builds on the analysis.
    const [next] = await c.db.select().from(approvals).where(and(eq(approvals.runId, runs[0]!.id), eq(approvals.status, "pending")));
    expect(next!.type).toBe("prd");
  });

  it("asks again with a new decision when the same commit is requeued after an answered decision", async () => {
    const v = await venture();
    await ingest(push(v.fullName, 7));
    const [rev] = await revisionsOf(v.id);
    await c.runs.decide(rev!.approvalId!, { decision: "rejected", note: null });
    await c.db.update(repoRevisions).set({ disposition: "deferred", approvalId: null }).where(eq(repoRevisions.id, rev!.id));
    const again = await dispatchPendingRevisions({ db: c.db, runs: c.runs, events: c.events }, v.id);
    expect(again).toMatchObject({ disposition: "pending_review" });
    expect(again!.approvalId).not.toBe(rev!.approvalId);
    const [fresh] = await c.db.select().from(approvals).where(eq(approvals.id, again!.approvalId!));
    expect(fresh!.status).toBe("pending");
  });

  it("asks right away in ask mode even while a mission is paused", async () => {
    const v = await venture();
    await c.runs.create(v.id, { goal: "An unrelated paused mission", stages: ["cpo"] });
    await ingest(push(v.fullName, 6));
    expect((await revisionsOf(v.id))[0]!.disposition).toBe("pending_review");
  });

  it("records only when auto-analysis is off", async () => {
    const v = await venture({ mode: "off" });
    await ingest(push(v.fullName, 3));
    expect((await revisionsOf(v.id))[0]!.disposition).toBe("none");
    expect(await runsOf(v.id)).toHaveLength(0);
  });

  it("starts reviews automatically up to the daily cap, defers behind a mission, and asks once the cap is reached", async () => {
    const v = await venture({ mode: "auto", dailyCap: 1, costLimitUsd: 4 });
    await ingest(push(v.fullName, 4));
    let runs = await runsOf(v.id);
    expect(runs).toHaveLength(1);
    expect((runs[0]!.input as { costLimitUsd: number }).costLimitUsd).toBe(4);

    // The review is paused on its first approval, so the next push waits behind it.
    await ingest(push(v.fullName, 5));
    let revs = await revisionsOf(v.id);
    expect(revs[1]!.disposition).toBe("deferred");

    // Ending the mission releases it; the cap is spent, so it becomes a CEO decision instead of a second paid run.
    await c.runs.cancel(runs[0]!.id);
    revs = await revisionsOf(v.id);
    expect(revs[1]!.disposition).toBe("pending_review");
    const [approval] = await c.db.select().from(approvals).where(eq(approvals.id, revs[1]!.approvalId!));
    expect(approval!.payload).toMatchObject({ kind: "revision_review", reason: "daily_cap" });
    runs = await runsOf(v.id);
    expect(runs).toHaveLength(1);
  });
});
