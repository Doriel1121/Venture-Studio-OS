import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { pino } from "pino";
import { changeLog, OPTIFLOW_PROFILE, products, toolInvocations } from "@vsos/db";
import { ToolRegistry } from "../../src/actions/registry.js";
import { loadConfig } from "../../src/config.js";
import { createContainer, type Container } from "../../src/container.js";
import { createGithubTools, githubIntegration } from "../../src/integrations/github.js";
import { stripeIntegration, stripeTools } from "../../src/integrations/catalog/stripe.js";
import { probeCreateCapability } from "../../src/repo/github-access.js";
import { TEST_DATABASE_URL } from "../global-setup.js";

/** A fake GitHub: acme/good is fully usable, acme/empty has no commits, acme/readonly cannot be pushed to. */
let canCreate = true;
const created: string[] = [];
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = new URL(String(url));
  const p = u.pathname;
  const method = init?.method ?? "GET";
  const json = (s: number, d: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", ...headers } });
  if (p === "/user") return json(200, { login: "ceo" });
  if (p === "/user/orgs") return json(200, [{ login: "acme" }]);
  if (method === "POST" && p === "/user/repos") {
    if (!canCreate) return json(403, { message: "Resource not accessible by personal access token" }, { "x-accepted-github-permissions": "administration=write" });
    const body = JSON.parse(String(init!.body)) as { name: string; private: boolean };
    if (!body.name) return json(422, { message: "Repository creation failed." });
    created.push(body.name);
    return json(201, { full_name: `ceo/${body.name}`, html_url: `https://github.com/ceo/${body.name}`, default_branch: "main", private: body.private });
  }
  const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(p);
  if (!m) return json(404, { message: "Not Found" });
  const [, owner, repo, rest = ""] = m;
  const full = `${owner}/${repo}`;
  const known = ["acme/good", "acme/empty", "acme/readonly", ...created.map((n) => `ceo/${n}`)];
  if (!known.includes(full)) return json(404, { message: "Not Found" });
  if (rest === "") return json(200, { private: true, default_branch: "main", archived: false, size: full === "acme/empty" ? 0 : 100, html_url: `https://github.com/${full}`, permissions: { push: full !== "acme/readonly", pull: true } });
  if (rest.startsWith("/commits") && full === "acme/empty") return json(409, { message: "Git Repository is empty." });
  if (rest.startsWith("/pulls") || rest.startsWith("/commits") || rest.startsWith("/actions")) return json(200, rest.startsWith("/actions") ? { workflow_runs: [] } : []);
  return json(404, { message: "Not Found" });
}) as typeof fetch;

let c: Container;
let productId: string;

async function makeContainer(actionsMode: "mock" | "live") {
  const config = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379", LLM_MODE: "mock", NODE_ENV: "test" });
  const tools = new ToolRegistry().register(githubIntegration, createGithubTools(fakeFetch));
  return createContainer(config, { queue: "inline", log: pino({ level: "silent" }), tools, actionsMode, fetchImpl: fakeFetch });
}

beforeAll(async () => {
  process.env.GITHUB_TOKEN = "ghp_workspaceworkspaceworkspaceworkspace12";
  c = await makeContainer("live");
  const [p] = await c.db.insert(products).values({ slug: `ws-${crypto.randomUUID().slice(0, 8)}`, name: "New Venture", status: "idea", monthlyBudgetUsd: 100, profile: OPTIFLOW_PROFILE }).returning();
  productId = p!.id;
});
afterAll(async () => {
  delete process.env.GITHUB_TOKEN;
  await c.close();
});

describe("repository setup", () => {
  it("explains exactly what is missing before anything is connected", async () => {
    const empty = await c.repos.verify(productId, "git@github.com:acme/empty.git");
    expect(empty.normalized).toBe("https://github.com/acme/empty");
    expect(empty.checks.find((x) => x.id === "not_empty")?.status).toBe("warn");
    expect(empty.blocked).toBe(false);

    const readonly = await c.repos.verify(productId, "acme/readonly");
    expect(readonly.blocked).toBe(true);
    expect(readonly.checks.find((x) => x.id === "contents_write")?.status).toBe("error");

    const missing = await c.repos.verify(productId, "https://github.com/acme/secret");
    expect(missing.checks.find((x) => x.id === "reachable")?.detail).toContain("Repository access");
    await expect(c.repos.verify(productId, "https://gitlab.com/acme/app")).rejects.toThrow("not a GitHub repository");
  });

  it("refuses a blocked repository unless the CEO insists, and records every connection in the audit trail", async () => {
    await expect(c.repos.connect(productId, "acme/readonly")).rejects.toThrow("cannot be used yet");
    await c.repos.connect(productId, "https://github.com/acme/good.git");
    const [p] = await c.db.select().from(products).where(eq(products.id, productId));
    expect(p!.repoUrl).toBe("https://github.com/acme/good");
    const log = await c.db.select().from(changeLog).where(eq(changeLog.productId, productId));
    expect(log.some((l) => l.title.includes("acme/good"))).toBe(true);
    await c.repos.disconnect(productId);
  });

  it("probes whether the token may create repositories without creating one", async () => {
    canCreate = false;
    expect(await probeCreateCapability("ghp_x", fakeFetch)).toMatchObject({ canCreate: false, missing: "administration=write", login: "ceo", orgs: ["acme"] });
    canCreate = true;
    expect((await probeCreateCapability("ghp_x", fakeFetch)).canCreate).toBe(true);
    expect(created).toEqual([]);
  });

  it("creates a private repository through the gateway once the CEO confirms, then connects it", async () => {
    const report = await c.repos.create(productId, { owner: null, name: "new-venture", description: "A test", private: true });
    expect(report.normalized).toBe("https://github.com/ceo/new-venture");
    const [p] = await c.db.select().from(products).where(eq(products.id, productId));
    expect(p!.repoUrl).toBe("https://github.com/ceo/new-venture");
    const [inv] = await c.db.select().from(toolInvocations).where(eq(toolInvocations.toolId, "github.create_repository"));
    expect(inv).toMatchObject({ status: "succeeded", decision: "ceo_approved", executionMode: "live", agentRole: null });
    // The same name again is caught by preflight, before anyone is asked.
    await expect(c.repos.create(productId, { owner: null, name: "new-venture", description: null, private: true })).rejects.toThrow("already exists");
  });

  it("never pretends to create a repository while actions are simulated", async () => {
    const mock = await makeContainer("mock");
    try {
      await expect(mock.repos.create(productId, { owner: null, name: "other", description: null, private: true })).rejects.toThrow("ACTIONS_MODE=mock");
    } finally {
      await mock.close();
    }
  });
});

describe("live mode", () => {
  it("refuses a tool that cannot really run instead of returning a simulated result", async () => {
    const config = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379", LLM_MODE: "mock", NODE_ENV: "test" });
    const tools = new ToolRegistry().register(githubIntegration, createGithubTools(fakeFetch)).register(stripeIntegration, stripeTools);
    const live = await createContainer(config, { queue: "inline", log: pino({ level: "silent" }), tools, actionsMode: "live", fetchImpl: fakeFetch });
    try {
      const res = await live.actions.request(
        { toolId: "stripe.get_revenue_metrics", input: { environment: "test", periodDays: 30 }, rationale: "test" },
        { productId, runId: null, taskId: null, agentRole: null, product: null },
      );
      expect(res.state).toBe("denied");
      expect((res as { reason: string }).reason).toMatch(/not connected|no live adapter/);
    } finally {
      await live.close();
    }
  });
});

describe("preview preconditions", () => {
  it("asks for a repository and a run profile before building anything", async () => {
    const [p] = await c.db.insert(products).values({ slug: `pv-${crypto.randomUUID().slice(0, 8)}`, name: "No Repo", status: "idea", monthlyBudgetUsd: 0, profile: OPTIFLOW_PROFILE }).returning();
    await expect(c.previews.start(p!.id, { kind: "branch", ref: "main" })).rejects.toThrow("Connect a GitHub repository");
    await c.db.update(products).set({ repoUrl: "https://github.com/acme/good" }).where(eq(products.id, p!.id));
    await expect(c.previews.start(p!.id, { kind: "branch", ref: "main" })).rejects.toThrow("Set up how the app runs");
    await expect(c.previews.saveProfile(p!.id, { startCommand: "npm run dev; rm -rf /", port: 3000 })).rejects.toThrow();
    const saved = await c.previews.saveProfile(p!.id, { startCommand: "npm run dev", port: 3000 });
    expect(saved).toMatchObject({ workingDirectory: ".", database: "none", ttlMinutes: 120 });
  });
});
