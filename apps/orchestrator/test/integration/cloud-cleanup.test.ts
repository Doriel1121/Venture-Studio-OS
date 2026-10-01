import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import { eq } from "drizzle-orm";
import { products } from "@vsos/db";
import { loadConfig } from "../../src/config.js";
import { createContainer, type Container } from "../../src/container.js";
import { ToolRegistry } from "../../src/actions/registry.js";
import { createGithubTools, githubIntegration } from "../../src/integrations/github.js";
import { neonIntegration } from "../../src/integrations/catalog/neon.js";
import { vercelIntegration, vercelTools } from "../../src/integrations/catalog/vercel.js";
import { cleanupPreviewDatabases } from "../../src/repo/cloud-cleanup.js";
import { TEST_DATABASE_URL } from "../global-setup.js";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const deleted: string[] = [];
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = new URL(String(url));
  const method = init?.method ?? "GET";
  if (u.hostname === "api.github.com" && u.pathname === "/repos/acme/snip/pulls") return json(200, [{ head: { ref: "feat/open" } }]);
  if (u.hostname === "console.neon.tech" && method === "DELETE") return deleted.push(`neon ${u.pathname}`), json(200, {});
  if (u.hostname === "api.vercel.com" && u.pathname === "/v9/projects/prj_1/env") return json(200, { envs: [{ id: "env_1", gitBranch: u.searchParams.get("gitBranch") }] });
  if (u.hostname === "api.vercel.com" && method === "DELETE") return deleted.push(`vercel ${u.pathname}`), json(200, {});
  return json(404, { message: `unexpected ${method} ${u.pathname}` });
}) as typeof fetch;

let c: Container;
let productId: string;
const branch = (id: string) => ({ neonBranchId: id, neonBranchName: `preview-${id}`, at: "2026-10-01T00:00:00Z" });

beforeAll(async () => {
  process.env.GITHUB_TOKEN = "ghp_cleanupcleanupcleanupcleanupcleanup12";
  process.env.NEON_API_KEY = "napi_test";
  process.env.VERCEL_TOKEN = "vercel_test";
  const config = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379", LLM_MODE: "mock", NODE_ENV: "test" });
  const tools = new ToolRegistry().register(githubIntegration, createGithubTools(fakeFetch)).register(neonIntegration, []).register(vercelIntegration, vercelTools);
  c = await createContainer(config, { queue: "inline", log: pino({ level: "silent" }), tools, actionsMode: "mock", fetchImpl: fakeFetch });
  const [p] = await c.db
    .insert(products)
    .values({
      slug: `cl-${crypto.randomUUID().slice(0, 8)}`,
      name: "Snip",
      status: "idea",
      monthlyBudgetUsd: 100,
      repoUrl: "https://github.com/acme/snip",
      settings: {
        cloud: {
          neon: { projectId: "np_1", orgId: null, defaultBranchId: "br_main", databaseName: "neondb", roleName: "neondb_owner" },
          vercelProjectId: "prj_1",
          branches: { "feat/open": branch("br_open"), "feat/merged": branch("br_merged") },
        },
      },
    })
    .returning();
  productId = p!.id;
});
afterAll(async () => {
  delete process.env.GITHUB_TOKEN;
  delete process.env.NEON_API_KEY;
  delete process.env.VERCEL_TOKEN;
  await c.close();
});

describe("preview database cleanup", () => {
  it("deletes the database branch and branch variables of closed PRs only, keeping open ones", async () => {
    const removed = await cleanupPreviewDatabases(c, productId, { fetchImpl: fakeFetch });
    expect(removed).toEqual(["feat/merged"]);
    expect(deleted).toEqual(["neon /api/v2/projects/np_1/branches/br_merged", "vercel /v9/projects/prj_1/env/env_1"]);
    const [p] = await c.db.select({ settings: products.settings }).from(products).where(eq(products.id, productId));
    const cloud = (p!.settings as { cloud: { branches: Record<string, unknown>; neon: unknown } }).cloud;
    expect(Object.keys(cloud.branches)).toEqual(["feat/open"]);
    expect(cloud.neon).toBeTruthy();
    // Nothing left to do: a second pass is a no-op.
    expect(await cleanupPreviewDatabases(c, productId, { fetchImpl: fakeFetch })).toEqual([]);
  });
});
