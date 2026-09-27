import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { pino } from "pino";
import { approvals, autonomyPolicies, changeLog, OPTIFLOW_PROFILE, products, toolInvocations, workflowRuns } from "@vsos/db";
import { generateVaultKey } from "../../src/actions/vault.js";
import type { ActionContext } from "../../src/actions/types.js";
import { loadConfig } from "../../src/config.js";
import { createContainer, type Container } from "../../src/container.js";
import { buildToolRegistry } from "../../src/integrations/index.js";
import { TEST_DATABASE_URL } from "../global-setup.js";

/** A fake GitHub REST API that records every call, so tests prove exactly what would have happened. */
function fakeGithub() {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  let pr = 41;
  const impl = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path: u.pathname, body });
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    const p = u.pathname;
    if (method === "GET" && p === "/user") return json(200, { login: "ceo-bot" });
    if (method === "GET" && /^\/repos\/[^/]+\/[^/]+$/.test(p)) return json(200, { default_branch: "main", permissions: { push: true } });
    if (method === "GET" && p.includes("/git/ref/heads/")) return json(200, { object: { sha: "a".repeat(40) } });
    if (method === "GET" && p.includes("/git/commits/")) return json(200, { tree: { sha: "t".repeat(40) } });
    if (method === "POST" && p.endsWith("/git/blobs")) return json(201, { sha: "b".repeat(40) });
    if (method === "POST" && p.endsWith("/git/trees")) return json(201, { sha: "e".repeat(40) });
    if (method === "POST" && p.endsWith("/git/commits")) return json(201, { sha: "c".repeat(40) });
    if (method === "POST" && p.endsWith("/git/refs")) return json(201, {});
    if (method === "POST" && p.endsWith("/pulls")) return json(201, { number: ++pr, html_url: `https://github.com/acme/app/pull/${pr}` });
    if (method === "POST" && p.includes("/labels")) return json(200, []);
    return json(404, { message: "Not Found" });
  }) as typeof fetch;
  return { impl, calls, pulls: () => calls.filter((c) => c.method === "POST" && c.path.endsWith("/pulls")) };
}

let gh: ReturnType<typeof fakeGithub>;
let c: Container;
let productId: string;

const ctx = (): ActionContext => ({ productId, runId: null, taskId: null, agentRole: "dev", product: { id: productId, name: "OptiFlow AI", repoUrl: "https://github.com/acme/app" } });
let branchN = 0;
const change = (over: Record<string, unknown> = {}) => ({
  repoUrl: "https://github.com/acme/app",
  baseBranch: "main",
  branch: `feat/wi-change-${++branchN}`,
  title: "feat(api): add experiment endpoint",
  body: "Adds the experiment API with validation and tests.",
  labels: ["vsos-agent"],
  draft: true as const,
  files: [{ path: "src/api/experiments.ts", action: "create" as const, content: "export const ok = true;\n" }],
  workItemId: "wi-experiment-api",
  ...over,
});
const request = (input: unknown, key?: string, role: ActionContext["agentRole"] = "dev") =>
  c.actions.request({ toolId: "github.propose_change", input, rationale: "test", idempotencyKey: key }, { ...ctx(), agentRole: role });
const approve = async (approvalId: string, decision: "approved" | "rejected" = "approved", note: string | null = null) => c.runs.decide(approvalId, { decision, note });

beforeAll(async () => {
  process.env.GITHUB_TOKEN = "ghp_testtokentesttokentesttokentesttoken12";
  gh = fakeGithub();
  const config = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379", LLM_MODE: "mock", NODE_ENV: "test", VAULT_KEY: generateVaultKey(), SANDBOX_ENABLED: "false" });
  c = await createContainer(config, { queue: "inline", log: pino({ level: "silent" }), tools: buildToolRegistry(config, gh.impl), actionsMode: "live", fetchImpl: gh.impl });
});
afterAll(async () => {
  delete process.env.GITHUB_TOKEN;
  await c.close();
});
beforeEach(async () => {
  gh.calls.length = 0;
  await c.killSwitch.set(false, null);
  const [p] = await c.db
    .insert(products)
    .values({ slug: `acme-${crypto.randomUUID().slice(0, 8)}`, name: "OptiFlow AI", status: "building", monthlyBudgetUsd: 500, profile: OPTIFLOW_PROFILE, repoUrl: "https://github.com/acme/app" })
    .returning();
  productId = p!.id;
});

describe("action gateway — human in the loop", () => {
  it("asks the CEO first, shows an exact preview, and opens only a DRAFT PR after approval", async () => {
    const res = await request(change());
    expect(res.state).toBe("awaiting_approval");
    expect(gh.pulls()).toHaveLength(0);

    const [approval] = await c.db.select().from(approvals).where(eq(approvals.id, (res as { approvalId: string }).approvalId));
    expect(approval!.type).toBe("action");
    expect(String((approval!.payload as { markdown: string }).markdown)).toContain("src/api/experiments.ts");

    await approve(approval!.id);
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, res.invocationId));
    expect(row).toMatchObject({ status: "succeeded", decision: "ceo_approved", executionMode: "live" });
    expect(gh.pulls()).toHaveLength(1);
    expect(gh.pulls()[0]!.body).toMatchObject({ draft: true, base: "main" });

    const [ch] = await c.db.select().from(changeLog).where(eq(changeLog.toolInvocationId, row!.id));
    expect(ch).toMatchObject({ kind: "code", status: "applied", authorizedBy: "ceo" });
    expect(ch!.rollback).toMatch(/Close PR/);
  });

  it("a CEO rejection executes nothing and records the reason", async () => {
    const res = await request(change());
    await approve((res as { approvalId: string }).approvalId, "rejected", "Split this into smaller PRs");
    const again = await request(change({ branch: `feat/wi-change-${branchN}` }));
    expect(again).toMatchObject({ state: "denied" });
    expect((again as { reason: string }).reason).toMatch(/Split this/);
    expect(gh.pulls()).toHaveLength(0);
  });

  it("earns trust after N approved successes, then loses it after a bad outcome", async () => {
    await c.db.insert(autonomyPolicies).values({ productId, scope: "tool:github.propose_change", mode: "earned_trust", trustThreshold: 2, cooldownHours: 24 });
    for (let i = 0; i < 2; i++) {
      const r = await request(change());
      await approve((r as { approvalId: string }).approvalId);
    }
    const third = await request(change());
    expect(third.state).toBe("executed");
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, third.invocationId));
    expect(row!.decision).toBe("auto_trust");

    await c.actions.setOutcome(third.invocationId, "bad", "Broke the build");
    const fourth = await request(change());
    expect(fourth.state).toBe("awaiting_approval");
  });

  it("escalated changes (auth code) always need the CEO, even with earned trust", async () => {
    await c.db.insert(autonomyPolicies).values({ productId, scope: "tool:github.propose_change", mode: "earned_trust", trustThreshold: 1 });
    const first = await request(change());
    await approve((first as { approvalId: string }).approvalId);
    const sensitive = await request(change({ files: [{ path: "src/auth/session.ts", action: "modify", content: "export {}\n" }] }));
    expect(sensitive.state).toBe("awaiting_approval");
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, sensitive.invocationId));
    expect(row!.effectiveRisk).toBe("irreversible");
    expect(row!.riskFactors.join()).toMatch(/authentication/);
  });

  it("guards block hallucinated or unsafe inputs outright (no approval can override)", async () => {
    const cases = [
      change({ branch: "main" }),
      change({ files: [{ path: "../../etc/passwd", action: "create", content: "x" }] }),
      change({ files: [{ path: ".github/workflows/deploy.yml", action: "create", content: "on: push" }] }),
      change({ files: [{ path: "src/config.ts", action: "create", content: "const key = 'sk-ant-abcdefghijklmnopqrstuvwxyz0123';" }] }),
      { repoUrl: "https://github.com/acme/app", invented: "field" },
    ];
    for (const input of cases) {
      const r = await request(input);
      expect(r.state).toBe("denied");
    }
    const rows = await c.db.select().from(toolInvocations).where(and(eq(toolInvocations.productId, productId), eq(toolInvocations.status, "denied")));
    expect(rows.every((r) => r.decision === "denied_guard")).toBe(true);
    expect(gh.calls).toHaveLength(0);
  });

  it("least privilege: other agents cannot use the PR tool", async () => {
    const r = await request(change(), undefined, "cmo");
    expect(r).toMatchObject({ state: "denied" });
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, r.invocationId));
    expect(row!.decision).toBe("denied_role");
  });

  it("the kill switch blocks new actions and approved-but-pending ones", async () => {
    const pending = await request(change());
    await c.killSwitch.set(true, "Investigating an incident");
    const blocked = await request(change());
    expect(blocked).toMatchObject({ state: "denied" });
    await approve((pending as { approvalId: string }).approvalId);
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, pending.invocationId));
    expect(row!.status).not.toBe("succeeded");
    expect(gh.pulls()).toHaveLength(0);
  });

  it("is idempotent: the same action never executes twice", async () => {
    await c.db.insert(autonomyPolicies).values({ productId, scope: "tool:github.propose_change", mode: "earned_trust", trustThreshold: 1 });
    const warm = await request(change());
    await approve((warm as { approvalId: string }).approvalId);
    const input = change();
    const a = await request(input, `idem-${productId}`);
    const b = await request(input, `idem-${productId}`);
    expect(a.invocationId).toBe(b.invocationId);
    expect(gh.pulls()).toHaveLength(2); // warm-up + one
  });

  it("reads run automatically and are fully audited", async () => {
    const r = await c.actions.request({ toolId: "github.get_pull_request", input: { repoUrl: "https://github.com/acme/app", prNumber: 7 }, rationale: "check status" }, ctx());
    const [row] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.id, r.invocationId));
    expect(row!.decision).toBe("auto_policy");
    expect(row!.rationale).toBe("check status");
  });

  it("stores credentials encrypted and never returns them", async () => {
    const def = c.tools.integration("github");
    await c.connections.save(def, productId, { token: "ghp_storedstoredstoredstoredstoredstored12" }, {});
    const list = await c.connections.list(productId);
    const stored = list.find((r) => r.productId === productId)!;
    expect(JSON.stringify(stored)).not.toContain("ghp_stored");
    expect(stored.hints.token).toBe("ghp_…ed12");
    expect((await c.connections.resolve(def, productId)).source).toBe("venture");
  });
});

describe("workflow integration", () => {
  it("Dev's approved change set is checked in the sandbox and proposed as a draft PR (covered by the PR gate)", async () => {
    const run = await c.runs.create(productId, { goal: "Build the experiment API for OptiFlow", stages: ["researcher", "cpo", "cdo", "cto", "dev"], maxDevWorkItems: 1 });
    for (let i = 0; i < 10; i++) {
      const [a] = await c.db.select().from(approvals).where(and(eq(approvals.runId, run.id), eq(approvals.status, "pending")));
      if (!a) break;
      await approve(a.id);
    }
    const [r] = await c.db.select().from(workflowRuns).where(eq(workflowRuns.id, run.id));
    expect(r!.status).toBe("completed");
    const actions = await c.db.select().from(toolInvocations).where(eq(toolInvocations.runId, run.id));
    const byTool = Object.fromEntries(actions.map((a) => [a.toolId, a]));
    expect(byTool["sandbox.run_checks"]).toMatchObject({ decision: "auto_policy" });
    const pr = byTool["github.propose_change"]!;
    expect(pr.status).toBe("succeeded");
    // A plain change is covered by the CEO's PR-gate approval; an escalated one (migrations, manifests…) was asked separately.
    expect(pr.decision).toBe(pr.effectiveRisk === "irreversible" ? "ceo_approved" : "gate_approved");
    // The sandbox result was folded into the PR description.
    expect(String((gh.pulls().at(-1)!.body as { body: string }).body)).toMatch(/Venture Studio OS sandbox/);
  });
});
