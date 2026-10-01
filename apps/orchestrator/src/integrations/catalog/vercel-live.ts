import type { AnyToolDefinition, ExecuteContext } from "../../actions/types.js";
import { githubClient } from "../github.js";
import { hashInput } from "../../actions/guards.js";
import { PreviewProfileSchema, type PreviewProfile } from "../../preview/profile.js";
import { deleteBranchEnv, frameworkFromPackage, getProject, gitLinkHelp, mapState, upsertPreviewEnv, VercelError, vercelClient, type VercelDeployment, type VercelProject } from "./vercel-api.js";
import { deleteNeonBranch, ensureNeonBranch, ensureNeonProject, type NeonVentureDb } from "./neon.js";

const POLL_MS = 6_000;
const BUILD_WAIT_MS = 12 * 60_000;
/** Neon Free allows 10 branches per project: the default branch, and at most 8 PR previews with one spare. */
const MAX_PREVIEW_DBS = 8;

export interface CloudState {
  neon?: NeonVentureDb;
  /** git branch → its Neon database branch. */
  branches?: Record<string, { neonBranchId: string; neonBranchName: string; at: string }>;
  envHash?: string;
  /** For cleanup when a pull request closes. */
  vercelProjectId?: string;
}

/** The app's build preceded by its database setup (generate / migrate / push), with the repo's package manager. */
export function buildCommandFor(profile: PreviewProfile | null, pkg: { scripts?: Record<string, string> } | null): string | null {
  if (!profile || !pkg?.scripts?.build) return null;
  const setup = profile.setupCommands.filter((c) => /prisma (generate|migrate deploy|db push)|drizzle-kit (migrate|push)|\bmigrate\b/.test(c));
  if (!setup.length) return null;
  const pm = /^pnpm/.test(profile.installCommand ?? "") ? "pnpm run build" : /^yarn/.test(profile.installCommand ?? "") ? "yarn build" : /^bun/.test(profile.installCommand ?? "") ? "bun run build" : "npm run build";
  return [...setup, pm].join(" && ");
}

/** Frees database branches whose pull request is no longer open (merged or closed). Mutates `branches`. */
async function reclaimClosedBranches(ctx: ExecuteContext, repo: string, projectId: string, db: NeonVentureDb, branches: NonNullable<CloudState["branches"]>, neonCreds: Record<string, string>) {
  const gh = githubClient((await ctx.credentialsFor("github")).token);
  const [owner] = repo.split("/");
  for (const [gitBranch, b] of Object.entries(branches)) {
    const open = await gh<unknown[]>("GET", `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${gitBranch}`)}`).then((l) => l.length > 0, () => true);
    if (open) continue;
    await deleteNeonBranch(neonCreds, db.projectId, b.neonBranchId);
    await deleteBranchEnv(vercelClient(ctx.creds), projectId, gitBranch);
    delete branches[gitBranch];
  }
}

/**
 * Live Vercel adapter. Agents only ever produce *preview* deployments of an exact commit; production promotion and
 * rollback verify that production is still what the CEO approved before changing it.
 */
export function withVercelLive(tools: AnyToolDefinition[], fetchImpl: typeof fetch = fetch, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): AnyToolDefinition[] {
  const vc = (ctx: ExecuteContext) => vercelClient(ctx.creds, fetchImpl);

  /**
   * Finds the venture's Vercel project, or creates it linked to the repository: framework from package.json, root
   * directory and a build command that first runs the app's database setup (e.g. prisma migrate deploy) from the
   * venture's preview profile, so every preview database gets its schema.
   */
  async function ensureProject(ctx: ExecuteContext, name: string, repo: string, sha: string, profile: PreviewProfile | null): Promise<VercelProject> {
    const api = vc(ctx);
    const existing = await getProject(api, name);
    if (existing) {
      const linked = existing.link?.org && existing.link.repo ? `${existing.link.org}/${existing.link.repo}` : null;
      if (linked && linked.toLowerCase() !== repo.toLowerCase()) throw new Error(`Vercel project ${name} is linked to ${linked}, not ${repo}. Rename one of them or relink the project.`);
      return existing;
    }
    const gh = githubClient((await ctx.credentialsFor("github")).token, fetchImpl);
    const root = profile && profile.workingDirectory !== "." ? profile.workingDirectory : null;
    const pkgFile = await gh<{ content?: string }>("GET", `/repos/${repo}/contents/${root ? `${root}/` : ""}package.json?ref=${sha}`).catch(() => null);
    let pkg: (Parameters<typeof frameworkFromPackage>[0] & { scripts?: Record<string, string> }) | null = null;
    try {
      pkg = pkgFile?.content ? JSON.parse(Buffer.from(pkgFile.content, "base64").toString("utf8")) : null;
    } catch {
      pkg = null;
    }
    try {
      return await api<VercelProject>("POST", "/v11/projects", {
        name,
        framework: frameworkFromPackage(pkg),
        gitRepository: { type: "github", repo },
        ...(root ? { rootDirectory: root } : {}),
        ...(buildCommandFor(profile, pkg) ? { buildCommand: buildCommandFor(profile, pkg) } : {}),
      });
    } catch (err) {
      if (err instanceof VercelError && (err.status === 400 || err.status === 404) && /git|github|install|repository|integration/i.test(err.message)) throw new Error(gitLinkHelp(repo));
      throw err;
    }
  }

  async function waitForDeployment(ctx: ExecuteContext, id: string): Promise<VercelDeployment> {
    const deadline = Date.now() + BUILD_WAIT_MS;
    for (;;) {
      const d = await vc(ctx)<VercelDeployment>("GET", `/v13/deployments/${id}`);
      const state = mapState(d.readyState ?? d.state);
      if (state === "READY" || state === "ERROR" || state === "CANCELED" || Date.now() > deadline) return d;
      await sleep(POLL_MS);
    }
  }

  const live: Record<string, AnyToolDefinition["execute"]> = {
    "vercel.get_deployment": async (i: { deploymentId: string }, ctx) => {
      const d = await vc(ctx)<VercelDeployment>("GET", `/v13/deployments/${i.deploymentId}`);
      return {
        id: d.id ?? d.uid ?? i.deploymentId,
        url: d.url.startsWith("http") ? d.url : `https://${d.url}`,
        state: mapState(d.readyState ?? d.state),
        target: d.target === "production" ? "production" : "preview",
        createdAt: new Date(d.createdAt ?? d.created ?? Date.now()).toISOString(),
        gitSha: d.meta?.githubCommitSha ?? null,
        simulated: false,
      };
    },

    "vercel.deploy_preview": async (i: { projectName: string; repo: string; branch: string; sha: string }, ctx) => {
      const settings = (await ctx.ventureSettings()) ?? {};
      const parsed = PreviewProfileSchema.safeParse(settings.preview);
      const profile = settings.preview && parsed.success ? parsed.data : null;
      const cloud = (settings.cloud ?? {}) as CloudState;
      const project = await ensureProject(ctx, i.projectName, i.repo, i.sha, profile);
      const api = vc(ctx);
      let rebuild = false;

      // A database for this pull request: an isolated Neon branch, its URL scoped to this git branch only.
      if (profile?.database === "postgres") {
        const neonCreds = await ctx.credentialsFor("neon");
        if (!neonCreds.apiKey) throw new Error("This app needs a database for its cloud preview. Add a free Neon API key (NEON_API_KEY in .env, or Integrations → Neon Postgres) and the studio provisions one per pull request.");
        const db = await ensureNeonProject(neonCreds, `vsos-${i.projectName}`, cloud.neon ?? null, { regionId: "aws-us-east-2" }, fetchImpl);
        const branches = { ...(cloud.branches ?? {}) };
        if (!branches[i.branch] && Object.keys(branches).length >= MAX_PREVIEW_DBS) {
          await reclaimClosedBranches(ctx, i.repo, project.id, db, branches, neonCreds);
          if (Object.keys(branches).length >= MAX_PREVIEW_DBS) throw new Error(`${MAX_PREVIEW_DBS} preview databases are in use by open pull requests (Neon Free allows 10 branches). Close or merge one, then try again.`);
        }
        const nb = await ensureNeonBranch(neonCreds, db, i.branch, fetchImpl);
        await upsertPreviewEnv(api, project.id, "DATABASE_URL", nb.uri, i.branch);
        if (nb.created || !branches[i.branch]) rebuild = true;
        branches[i.branch] = { neonBranchId: nb.branchId, neonBranchName: nb.name, at: new Date().toISOString() };
        await ctx.saveCloudState({ neon: db, branches, vercelProjectId: project.id });
      }

      // The preview profile's test values, mirrored into the project's Preview environment when they change.
      const env = Object.entries(profile?.env ?? {}).filter(([k, v]) => v !== "" && k !== "DATABASE_URL");
      const envHash = hashInput(env);
      if (env.length && envHash !== cloud.envHash) {
        for (const [k, v] of env) await upsertPreviewEnv(api, project.id, k, v);
        await ctx.saveCloudState({ envHash });
        rebuild = true;
      }

      // Vercel builds every push of a linked repository on its own: reuse that build, unless the environment just
      // changed (that build ran without the database / variables).
      const list = await api<{ deployments: VercelDeployment[] }>("GET", `/v6/deployments?projectId=${project.id}&limit=30`);
      let dep = rebuild ? undefined : list.deployments.find((d) => d.meta?.githubCommitSha === i.sha && d.target !== "production" && !["ERROR", "CANCELED"].includes(mapState(d.state ?? d.readyState)));
      if (!dep) {
        const [org, repo] = i.repo.split("/");
        try {
          dep = await api<VercelDeployment>("POST", "/v13/deployments?skipAutoDetectionConfirmation=1", { name: project.name, project: project.id, gitSource: { type: "github", org, repo, ref: i.branch, sha: i.sha } });
        } catch (err) {
          if (err instanceof VercelError && /git|github|install|repository/i.test(err.message)) throw new Error(gitLinkHelp(i.repo));
          throw err;
        }
      }
      const id = dep.uid ?? dep.id!;
      const done = await waitForDeployment(ctx, id);
      const state = mapState(done.readyState ?? done.state);
      if (state === "ERROR") throw new Error(`The Vercel build failed${done.errorMessage ? `: ${done.errorMessage}` : ""}. Open ${done.inspectorUrl ?? `https://vercel.com/${project.name}`} for the build log.`);
      return {
        deploymentId: id,
        url: done.url.startsWith("http") ? done.url : `https://${done.url}`,
        inspectorUrl: done.inspectorUrl ?? `https://vercel.com/${project.name}/${id}`,
        target: "preview" as const,
        state,
        simulated: false,
      };
    },

    "vercel.promote_to_production": async (i: { projectName: string; deploymentId: string; currentProductionDeploymentId: string | null }, ctx) => {
      const api = vc(ctx);
      const project = await getProject(api, i.projectName);
      if (!project) throw new Error(`Vercel project ${i.projectName} does not exist.`);
      const current = project.targets?.production?.id ?? null;
      if (i.currentProductionDeploymentId && current && current !== i.currentProductionDeploymentId) {
        throw new Error(`Production changed since this was approved (now ${current}, expected ${i.currentProductionDeploymentId}). Review again.`);
      }
      const target = await api<VercelDeployment>("GET", `/v13/deployments/${i.deploymentId}`);
      if (mapState(target.readyState ?? target.state) !== "READY") throw new Error(`Deployment ${i.deploymentId} is not ready (${target.readyState ?? target.state}).`);
      await api("POST", `/v10/projects/${project.id}/promote/${i.deploymentId}`);
      const domain = project.targets?.production?.alias?.[0] ?? project.alias?.[0]?.domain ?? `${project.name}.vercel.app`;
      return { deploymentId: i.deploymentId, productionUrl: `https://${domain}`, previousDeploymentId: current ?? "none (first production deployment)", simulated: false };
    },

    "vercel.rollback_deployment": async (i: { projectName: string; targetDeploymentId: string; currentProductionDeploymentId: string }, ctx) => {
      const api = vc(ctx);
      const project = await getProject(api, i.projectName);
      if (!project) throw new Error(`Vercel project ${i.projectName} does not exist.`);
      const current = project.targets?.production?.id ?? null;
      if (current && current !== i.currentProductionDeploymentId) throw new Error(`Production changed since this was approved (now ${current}). Review again.`);
      await api("POST", `/v9/projects/${project.id}/rollback/${i.targetDeploymentId}`);
      return { productionDeploymentId: i.targetDeploymentId, replacedDeploymentId: i.currentProductionDeploymentId, simulated: false };
    },
  };

  return tools.map((t) => (live[t.id] ? { ...t, execute: live[t.id] } : t));
}

/** What the studio needs from Vercel for a venture's cloud previews, checked without changing anything. */
export interface VercelReadiness {
  connected: boolean;
  account: string | null;
  project: { name: string; exists: boolean; linkedRepo: string | null; framework: string | null; productionUrl: string | null } | null;
  repoMatches: boolean | null;
  previewEnv: { present: string[]; missing: string[] } | null;
  /** The app needs Postgres: provisioned per pull request by Neon when it is connected. */
  database: { needed: boolean; neonConnected: boolean };
  notes: string[];
}

/**
 * `requiredEnv`: variables the app needs that the studio cannot fill (empty in the preview profile and absent in Vercel).
 * Filled profile values and DATABASE_URL (Neon) are synced by the preview step itself.
 */
export async function vercelReadiness(creds: Record<string, string>, projectName: string, repo: string | null, requiredEnv: string[], fetchImpl: typeof fetch = fetch, db: { needed: boolean; neonConnected: boolean } = { needed: false, neonConnected: false }): Promise<VercelReadiness> {
  const database = db;
  const dbNote = db.needed && !db.neonConnected ? ["The app uses Postgres: add a free Neon API key (NEON_API_KEY in .env, or Integrations → Neon Postgres) and every pull request gets its own preview database automatically."] : [];
  if (!creds.token) return { connected: false, account: null, project: null, repoMatches: null, previewEnv: null, database, notes: ["Vercel is not connected (VERCEL_TOKEN or Integrations → Vercel).", ...dbNote] };
  const api = vercelClient(creds, fetchImpl);
  const user = await api<{ user: { username?: string; email?: string } }>("GET", "/v2/user").catch(() => null);
  if (!user) return { connected: false, account: null, project: null, repoMatches: null, previewEnv: null, database, notes: ["Vercel rejected the token.", ...dbNote] };
  const project = await getProject(api, projectName).catch(() => null);
  const notes: string[] = [...dbNote];
  if (!project) {
    notes.push(`No Vercel project "${projectName}" yet: the first approved preview creates it, linked to ${repo ?? "the repository"}. The Vercel GitHub app must have access to that repository.`);
    if (requiredEnv.length) notes.push(`Give these a test value in the venture's preview settings (they are synced to Vercel automatically): ${requiredEnv.join(", ")}.`);
    return { connected: true, account: user.user.username ?? user.user.email ?? null, project: { name: projectName, exists: false, linkedRepo: null, framework: null, productionUrl: null }, repoMatches: null, previewEnv: null, database, notes };
  }
  const linkedRepo = project.link?.org && project.link.repo ? `${project.link.org}/${project.link.repo}` : null;
  const repoMatches = repo && linkedRepo ? linkedRepo.toLowerCase() === repo.toLowerCase() : null;
  if (repoMatches === false) notes.push(`The project is linked to ${linkedRepo}, not ${repo}.`);
  const env = await api<{ envs: Array<{ key: string; target?: string[] | string }> }>("GET", `/v9/projects/${project.id}/env`).catch(() => ({ envs: [] }));
  const preview = new Set(env.envs.filter((e) => (Array.isArray(e.target) ? e.target : [e.target]).includes("preview")).map((e) => e.key));
  const missing = requiredEnv.filter((k) => !preview.has(k));
  if (missing.length) notes.push(`No test value yet for ${missing.join(", ")}: set it in the venture's preview settings (synced to Vercel on the next preview) or in Vercel → Project → Settings → Environment Variables.`);
  const domain = project.targets?.production?.alias?.[0] ?? null;
  return {
    connected: true,
    account: user.user.username ?? user.user.email ?? null,
    project: { name: project.name, exists: true, linkedRepo, framework: project.framework, productionUrl: domain ? `https://${domain}` : null },
    repoMatches,
    previewEnv: { present: requiredEnv.filter((k) => preview.has(k)), missing },
    database,
    notes,
  };
}
