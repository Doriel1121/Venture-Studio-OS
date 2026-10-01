import { describe, expect, it } from "vitest";
import type { AnyToolDefinition, ExecuteContext } from "../../src/actions/types.js";
import { cdoTokensForFigma, figmaFileKey, hexToRgba, rgbaToHex, withFigmaLive } from "../../src/integrations/catalog/figma-live.js";
import { figmaTools } from "../../src/integrations/catalog/figma.js";
import { frameworkFromPackage, mapState } from "../../src/integrations/catalog/vercel-api.js";
import { buildCommandFor, withVercelLive } from "../../src/integrations/catalog/vercel-live.js";
import { neonBranchName } from "../../src/integrations/catalog/neon.js";
import { vercelTools } from "../../src/integrations/catalog/vercel.js";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ctx = (creds: Record<string, string>): ExecuteContext =>
  ({ productId: "p", runId: null, taskId: null, agentRole: "devops", product: null, creds, settings: {}, credentialsFor: async () => ({ token: "ghp_test" }), storeAsset: async () => ({ assetId: "a", sha256: "s", sizeBytes: 0 }), ventureSettings: async () => null, saveCloudState: async () => undefined }) as ExecuteContext;
const tool = (tools: AnyToolDefinition[], id: string) => tools.find((t) => t.id === id)!;
const SHA = "a".repeat(40);

describe("vercel live adapter", () => {
  it("creates the project linked to the repo, deploys the exact commit and waits until it is ready", async () => {
    const calls: string[] = [];
    let polls = 0;
    const fake = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const key = `${init?.method ?? "GET"} ${u.hostname === "api.github.com" ? "gh" : "vc"}${u.pathname}`;
      calls.push(key);
      if (key === "GET vc/v9/projects/snip") return json(404, { error: { message: "Project not found" } });
      if (key === "GET gh/repos/acme/snip/contents/package.json") return json(200, { content: Buffer.from(JSON.stringify({ dependencies: { next: "15" } })).toString("base64") });
      if (key === "POST vc/v11/projects") {
        const body = JSON.parse(String(init!.body));
        expect(body).toMatchObject({ name: "snip", framework: "nextjs", gitRepository: { type: "github", repo: "acme/snip" } });
        return json(200, { id: "prj_1", name: "snip", framework: "nextjs" });
      }
      if (key === "GET vc/v6/deployments") return json(200, { deployments: [] });
      if (key === "POST vc/v13/deployments") {
        expect(JSON.parse(String(init!.body)).gitSource).toEqual({ type: "github", org: "acme", repo: "snip", ref: "feat/app", sha: SHA });
        return json(200, { id: "dpl_abcdefgh1234", url: "snip-git-feat.vercel.app", readyState: "QUEUED" });
      }
      if (key === "GET vc/v13/deployments/dpl_abcdefgh1234") return json(200, { id: "dpl_abcdefgh1234", url: "snip-git-feat.vercel.app", readyState: ++polls < 2 ? "BUILDING" : "READY", inspectorUrl: "https://vercel.com/i" });
      return json(404, { error: { message: `unexpected ${key}` } });
    }) as typeof fetch;
    const tools = withVercelLive(vercelTools, fake, async () => undefined);
    const out = await tool(tools, "vercel.deploy_preview").execute!({ projectName: "snip", repo: "acme/snip", branch: "feat/app", sha: SHA }, ctx({ token: "v" }));
    expect(out).toEqual({ deploymentId: "dpl_abcdefgh1234", url: "https://snip-git-feat.vercel.app", inspectorUrl: "https://vercel.com/i", target: "preview", state: "READY", simulated: false });
    expect(calls).toContain("POST vc/v11/projects");
  });

  it("reuses the build Vercel already made for the commit, and refuses a project linked to another repo", async () => {
    const fake = (async (url: string | URL) => {
      const p = new URL(String(url)).pathname;
      if (p === "/v9/projects/snip") return json(200, { id: "prj_1", name: "snip", link: { type: "github", org: "acme", repo: "snip" } });
      if (p === "/v9/projects/other") return json(200, { id: "prj_2", name: "other", link: { type: "github", org: "acme", repo: "else" } });
      if (p === "/v6/deployments") return json(200, { deployments: [{ uid: "dpl_existing12345", url: "x.vercel.app", state: "READY", target: null, meta: { githubCommitSha: SHA } }] });
      if (p === "/v13/deployments/dpl_existing12345") return json(200, { uid: "dpl_existing12345", url: "x.vercel.app", readyState: "READY" });
      return json(500, { error: { message: "should not be called" } });
    }) as typeof fetch;
    const tools = withVercelLive(vercelTools, fake, async () => undefined);
    const out = (await tool(tools, "vercel.deploy_preview").execute!({ projectName: "snip", repo: "acme/snip", branch: "feat/app", sha: SHA }, ctx({ token: "v" }))) as { deploymentId: string };
    expect(out.deploymentId).toBe("dpl_existing12345");
    await expect(tool(tools, "vercel.deploy_preview").execute!({ projectName: "other", repo: "acme/snip", branch: "feat/app", sha: SHA }, ctx({ token: "v" }))).rejects.toThrow("linked to acme/else");
  });

  it("gives a Postgres app its own Neon database branch per PR, scoped to the git branch, and rebuilds once", async () => {
    const calls: string[] = [];
    const envs: Array<Record<string, unknown>> = [];
    let saved: Record<string, unknown> = {};
    const fake = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const host = u.hostname === "api.github.com" ? "gh" : u.hostname === "console.neon.tech" ? "neon" : "vc";
      const key = `${init?.method ?? "GET"} ${host}${u.pathname}`;
      calls.push(key);
      if (key === "GET vc/v9/projects/snip") return json(404, { error: { message: "Project not found" } });
      if (key === "GET gh/repos/acme/snip/contents/package.json") return json(200, { content: Buffer.from(JSON.stringify({ dependencies: { next: "15" }, scripts: { build: "next build" } })).toString("base64") });
      if (key === "POST vc/v11/projects") {
        expect(JSON.parse(String(init!.body)).buildCommand).toBe("npx prisma generate && npx prisma migrate deploy && pnpm run build");
        return json(200, { id: "prj_1", name: "snip", framework: "nextjs" });
      }
      if (key === "POST neon/api/v2/projects") return json(201, { project: { id: "np_1" }, branch: { id: "br_main" }, databases: [{ name: "neondb" }], roles: [{ name: "neondb_owner" }] });
      if (key === "GET neon/api/v2/projects/np_1/branches") return json(200, { branches: [{ id: "br_main", name: "main", default: true }] });
      if (key === "POST neon/api/v2/projects/np_1/branches") {
        expect(JSON.parse(String(init!.body)).branch).toEqual({ name: "preview-feat-app", parent_id: "br_main" });
        return json(201, { branch: { id: "br_pr" } });
      }
      if (key === "GET neon/api/v2/projects/np_1/connection_uri") {
        expect(u.searchParams.get("branch_id")).toBe("br_pr");
        return json(200, { uri: "postgres://u:p@ep-pr.neon.tech/neondb" });
      }
      if (key === "POST vc/v10/projects/prj_1/env") {
        envs.push(JSON.parse(String(init!.body)));
        return json(200, {});
      }
      // Vercel already built this commit before the database existed: that build must not be reused.
      if (key === "GET vc/v6/deployments") return json(200, { deployments: [{ uid: "dpl_stale1234567", url: "old.vercel.app", state: "READY", target: null, meta: { githubCommitSha: SHA } }] });
      if (key === "POST vc/v13/deployments") return json(200, { id: "dpl_fresh12345678", url: "snip-git-feat.vercel.app", readyState: "READY" });
      if (key === "GET vc/v13/deployments/dpl_fresh12345678") return json(200, { id: "dpl_fresh12345678", url: "snip-git-feat.vercel.app", readyState: "READY" });
      return json(404, { error: { message: `unexpected ${key}` } });
    }) as typeof fetch;
    const profile = {
      version: 1,
      workingDirectory: ".",
      installCommand: "pnpm install --frozen-lockfile",
      setupCommands: ["npx prisma generate", "npx prisma migrate deploy"],
      startCommand: "pnpm start",
      port: 3000,
      database: "postgres",
      env: { SESSION_SECRET: "test-secret", STRIPE_KEY: "" },
    };
    const c = {
      ...ctx({ token: "v" }),
      credentialsFor: async (id: string) => (id === "neon" ? { apiKey: "napi_test" } : { token: "ghp_test" }),
      ventureSettings: async () => ({ preview: profile }),
      saveCloudState: async (patch: Record<string, unknown>) => void (saved = { ...saved, ...patch }),
    } as ExecuteContext;
    const tools = withVercelLive(vercelTools, fake, async () => undefined);
    const out = (await tool(tools, "vercel.deploy_preview").execute!({ projectName: "snip", repo: "acme/snip", branch: "feat/app", sha: SHA }, c)) as { deploymentId: string };
    expect(out.deploymentId).toBe("dpl_fresh12345678");
    expect(envs).toContainEqual({ key: "DATABASE_URL", value: "postgres://u:p@ep-pr.neon.tech/neondb", type: "encrypted", target: ["preview"], gitBranch: "feat/app" });
    expect(envs).toContainEqual({ key: "SESSION_SECRET", value: "test-secret", type: "encrypted", target: ["preview"] });
    expect(envs.some((e) => e.key === "STRIPE_KEY")).toBe(false); // empty test values are never pushed
    expect(saved).toMatchObject({ neon: { projectId: "np_1", defaultBranchId: "br_main" }, branches: { "feat/app": { neonBranchId: "br_pr" } }, vercelProjectId: "prj_1" });
    expect(typeof saved.envHash).toBe("string");
  });

  it("refuses a Postgres preview without Neon instead of deploying an app with no database", async () => {
    const fake = (async (url: string | URL) => {
      const p = new URL(String(url)).pathname;
      if (p === "/v9/projects/snip") return json(200, { id: "prj_1", name: "snip", link: { type: "github", org: "acme", repo: "snip" } });
      return json(500, { error: { message: "should not be called" } });
    }) as typeof fetch;
    const c = { ...ctx({ token: "v" }), credentialsFor: async () => ({}), ventureSettings: async () => ({ preview: { version: 1, workingDirectory: ".", installCommand: "npm ci", setupCommands: [], startCommand: "npm start", port: 3000, database: "postgres", env: {} } }) } as ExecuteContext;
    const tools = withVercelLive(vercelTools, fake, async () => undefined);
    await expect(tool(tools, "vercel.deploy_preview").execute!({ projectName: "snip", repo: "acme/snip", branch: "feat/app", sha: SHA }, c)).rejects.toThrow("NEON_API_KEY");
  });

  it("derives Neon branch names and the migrate-then-build command", () => {
    expect(neonBranchName("Feat/New_Login")).toBe("preview-feat-new-login");
    expect(neonBranchName("x".repeat(100))).toHaveLength(63);
    const p = { setupCommands: ["npx prisma generate", "npm run seed"], installCommand: "npm ci" } as never;
    expect(buildCommandFor(p, { scripts: { build: "next build" } })).toBe("npx prisma generate && npm run build");
    expect(buildCommandFor(p, { scripts: {} })).toBeNull();
  });

  it("refuses to promote when production changed since the CEO approved", async () => {
    const fake = (async (url: string | URL) => {
      const p = new URL(String(url)).pathname;
      if (p === "/v9/projects/snip") return json(200, { id: "prj_1", name: "snip", targets: { production: { id: "dpl_somethingelse1" } } });
      return json(200, {});
    }) as typeof fetch;
    const tools = withVercelLive(vercelTools, fake, async () => undefined);
    await expect(tool(tools, "vercel.promote_to_production").execute!({ projectName: "snip", deploymentId: "dpl_new123456789", currentProductionDeploymentId: "dpl_approved12345" }, ctx({ token: "v" }))).rejects.toThrow("Production changed");
  });

  it("maps package.json to a Vercel framework preset and Vercel states to ours", () => {
    expect(frameworkFromPackage({ dependencies: { next: "15", react: "19" } })).toBe("nextjs");
    expect(frameworkFromPackage({ devDependencies: { vite: "6" } })).toBe("vite");
    expect(frameworkFromPackage(null)).toBeNull();
    expect(["INITIALIZING", "READY", "ERROR", "QUEUED"].map(mapState)).toEqual(["BUILDING", "READY", "ERROR", "QUEUED"]);
  });
});

describe("figma live adapter", () => {
  it("parses file links and converts colors both ways", () => {
    expect(figmaFileKey("https://www.figma.com/design/AbCdEf1234567890/Snip?node-id=0-1")).toBe("AbCdEf1234567890");
    expect(figmaFileKey("https://www.figma.com/file/AbCdEf1234567890/x")).toBe("AbCdEf1234567890");
    expect(figmaFileKey("not a link")).toBeNull();
    expect(rgbaToHex({ r: 1, g: 0.5, b: 0, a: 1 })).toBe("#FF8000");
    expect(rgbaToHex(hexToRgba("#4F46E5"))).toBe("#4F46E5");
  });

  it("reads color and text styles with their real values", async () => {
    const fake = (async (url: string | URL) => {
      const p = new URL(String(url)).pathname;
      if (p === "/v1/files/FILEKEY12345") return json(200, { name: "Snip DS", styles: { "1:2": { name: "Brand / Primary", styleType: "FILL" }, "1:3": { name: "Body", styleType: "TEXT" } } });
      if (p === "/v1/files/FILEKEY12345/styles") return json(200, { meta: { styles: [] } });
      if (p === "/v1/files/FILEKEY12345/nodes") {
        return json(200, { nodes: { "1:2": { document: { fills: [{ type: "SOLID", color: { r: 0.31, g: 0.275, b: 0.898, a: 1 } }] } }, "1:3": { document: { style: { fontFamily: "Inter", fontSize: 16, fontWeight: 400, lineHeightPx: 24 } } } } });
      }
      return json(404, {});
    }) as typeof fetch;
    const tools = withFigmaLive(figmaTools, fake);
    const out = (await tool(tools, "figma.read_file_tokens").execute!({ fileKey: "FILEKEY12345", source: "styles" }, ctx({ token: "figd_x" }))) as { fileName: string; tokens: Array<{ name: string; value: unknown }> };
    expect(out.fileName).toBe("Snip DS");
    expect(out.tokens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "color/Brand/Primary", value: "#4F46E5" }),
        expect.objectContaining({ name: "font/Body/family", value: "Inter" }),
        expect.objectContaining({ name: "font/Body/size", value: 16 }),
      ]),
    );
  });

  it("pushes tokens as create/update only and records previous values", async () => {
    let posted: { variables: unknown[]; variableModeValues: unknown[] } | null = null;
    const fake = (async (url: string | URL, init?: RequestInit) => {
      const p = new URL(String(url)).pathname;
      if (p.endsWith("/variables/local")) {
        return json(200, { meta: { variableCollections: { "VC:1": { id: "VC:1", name: "Snip · Colors", modes: [{ modeId: "M:1", name: "Light" }], defaultModeId: "M:1" } }, variables: { "V:1": { id: "V:1", name: "color/text/primary", variableCollectionId: "VC:1", resolvedType: "COLOR", valuesByMode: { "M:1": { r: 0, g: 0, b: 0, a: 1 } } } } } });
      }
      if (p.endsWith("/variables") && init?.method === "POST") {
        posted = JSON.parse(String(init.body));
        return json(200, { meta: { tempIdToRealId: {} } });
      }
      return json(404, {});
    }) as typeof fetch;
    const tools = withFigmaLive(figmaTools, fake);
    const out = (await tool(tools, "figma.push_design_tokens").execute!(
      { fileKey: "FILEKEY12345", collectionName: "Snip · Colors", tokens: [{ name: "color/text/primary", type: "color", value: "#111827", mode: "Light" }, { name: "color/text/primary", type: "color", value: "#F9FAFB", mode: "Dark" }] },
      ctx({ token: "figd_x" }),
    )) as { updated: number; created: number; previousValues: Record<string, unknown> };
    // The Dark mode is new for this variable: "no previous value" is recorded too, so a revert knows to clear it.
    expect(out.previousValues).toEqual({ "color/text/primary@Light": "#000000", "color/text/primary@Dark": null });
    // Both values land on the existing variable (one in a mode created for it): two updates, no new variable.
    expect(out).toMatchObject({ updated: 2, created: 0 });
    expect(posted!.variables).toEqual([]);
    expect(posted!.variableModeValues).toHaveLength(2);
  });

  it("turns the CDO's tokens into Light/Dark colors and a Default scale", () => {
    const t = cdoTokensForFigma({ colors: [{ name: "color.text.primary", lightHex: "#111827", darkHex: "#f9fafb" }], spacing: [{ name: "space.4", px: 16 }], radii: [], typography: [{ name: "text.body.md", sizePx: 16, lineHeightPx: 24, weight: 400 }], fontFamilies: [{ id: "font-sans", name: "Inter" }] });
    expect(t.colors.map((c) => `${c.name}@${c.mode}=${c.value}`)).toEqual(["color/text/primary@Light=#111827", "color/text/primary@Dark=#F9FAFB"]);
    expect(t.scale.map((s) => s.name)).toEqual(["space/4", "text/body/md/size", "text/body/md/line-height", "text/body/md/weight", "font/font-sans"]);
  });
});
