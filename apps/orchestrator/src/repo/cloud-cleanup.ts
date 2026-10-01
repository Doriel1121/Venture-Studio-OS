import { eq, sql } from "drizzle-orm";
import { products } from "@vsos/db";
import type { Container } from "../container.js";
import { githubClient } from "../integrations/github.js";
import { deleteNeonBranch } from "../integrations/catalog/neon.js";
import { deleteBranchEnv, vercelClient } from "../integrations/catalog/vercel-api.js";
import type { CloudState } from "../integrations/catalog/vercel-live.js";
import { normalizeRepoUrl } from "./repo-url.js";

type CleanupDeps = Pick<Container, "db" | "log" | "connections" | "tools">;

/**
 * Deletes the preview database (Neon branch) and branch-scoped Vercel variables of every pull request that is no
 * longer open. Runs on the PR-closed webhook (`onlyBranch`) and on every repository-watch tick as the safety net.
 * Returns the git branches cleaned up. Never touches the venture's default (production-parent) branch.
 */
export async function cleanupPreviewDatabases(c: CleanupDeps, productId: string, opts: { onlyBranch?: string; fetchImpl?: typeof fetch } = {}): Promise<string[]> {
  const [product] = await c.db.select({ repoUrl: products.repoUrl, settings: products.settings }).from(products).where(eq(products.id, productId));
  const cloud = ((product?.settings as Record<string, unknown> | null)?.cloud ?? {}) as CloudState;
  const tracked = Object.entries(cloud.branches ?? {}).filter(([b]) => !opts.onlyBranch || b === opts.onlyBranch);
  const repo = normalizeRepoUrl(product?.repoUrl)?.replace("https://github.com/", "") ?? null;
  if (!tracked.length || !cloud.neon || !repo) return [];

  const resolve = (id: "github" | "neon" | "vercel") => c.connections.resolve(c.tools.integration(id), productId).then((r) => r.creds, () => ({}) as Record<string, string>);
  const [gh, neon, vercel] = await Promise.all([resolve("github"), resolve("neon"), resolve("vercel")]);
  if (!gh.token || !neon.apiKey) return [];
  const github = githubClient(gh.token, opts.fetchImpl);
  const open = new Set(
    (await github<Array<{ head: { ref: string } }>>("GET", `/repos/${repo}/pulls?state=open&per_page=100`).catch(() => null))?.map((p) => p.head.ref) ?? tracked.map(([b]) => b), // GitHub unreachable: delete nothing
  );

  const removed: string[] = [];
  for (const [gitBranch, b] of tracked) {
    if (open.has(gitBranch)) continue;
    try {
      await deleteNeonBranch(neon, cloud.neon.projectId, b.neonBranchId, opts.fetchImpl);
      if (vercel.token && cloud.vercelProjectId) await deleteBranchEnv(vercelClient(vercel, opts.fetchImpl), cloud.vercelProjectId, gitBranch);
      removed.push(gitBranch);
    } catch (err) {
      c.log.warn({ err, productId, gitBranch }, "preview database cleanup failed");
    }
  }
  if (removed.length) {
    // Remove only the cleaned keys, atomically, so a concurrent deploy adding a branch is not lost.
    for (const gitBranch of removed) {
      await c.db
        .update(products)
        .set({ settings: sql`coalesce(${products.settings}, '{}'::jsonb) #- ARRAY['cloud', 'branches', ${gitBranch}]::text[]` })
        .where(eq(products.id, productId));
    }
    c.log.info({ productId, branches: removed }, "preview databases of closed pull requests deleted");
  }
  return removed;
}
