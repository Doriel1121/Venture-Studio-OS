import { z } from "zod";
import { readDevChanges, readUpstream, type DevChangeView } from "../contracts.js";
import type { AgentContext } from "../types.js";

/**
 * Deterministic readers over the DevOps context. Validation, the task brief, the mock and actions() all use
 * these, so the model, the validator and the action mapping agree on what exists.
 */

export type ReleaseMode = "qa" | "production";

/** Dev change sets produced in THIS run (origin "run"), read through the DevChangeContract. */
export function runChangeSets(ctx: AgentContext): Array<DevChangeView & { artifactId: string }> {
  const fromRun = new Set(ctx.devChanges.filter((a) => a.origin === "run").map((a) => a.artifactId));
  return readDevChanges(ctx).filter((c) => fromRun.has(c.artifactId));
}

/** qa = this run produced change sets to verify; production = a release of already-merged work. */
export function releaseMode(ctx: AgentContext): ReleaseMode {
  return runChangeSets(ctx).length > 0 ? "qa" : "production";
}

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEPLOYMENT = /^dpl_[A-Za-z0-9]{8,40}$/;

export interface CodeChangeRef {
  repo: string;
  branch: string;
  baseBranch: string | null;
  commitSha: string;
  prNumber: number | null;
  prUrl: string | null;
  workItemId: string | null;
  simulated: boolean;
}

export interface PreviewRef {
  deploymentId: string;
  url: string | null;
  sha: string | null;
  branch: string | null;
  simulated: boolean;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Code changes (PRs) from the change log that carry a real branch + full commit sha + owner/name repo. */
export function codeChanges(ctx: AgentContext): CodeChangeRef[] {
  const seen = new Set<string>();
  const out: CodeChangeRef[] = [];
  for (const c of ctx.runChanges) {
    if (c.kind !== "code") continue;
    const repo = str(c.refs.repo);
    const branch = str(c.refs.branch);
    const commitSha = str(c.refs.commitSha);
    if (!repo || !REPO.test(repo) || !branch || !commitSha || !SHA.test(commitSha)) continue;
    const key = `${repo}@${branch}@${commitSha}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pr = c.refs.prNumber;
    out.push({
      repo,
      branch,
      baseBranch: str(c.refs.baseBranch),
      commitSha,
      prNumber: typeof pr === "number" && Number.isInteger(pr) && pr > 0 ? pr : null,
      prUrl: str(c.refs.prUrl),
      workItemId: str(c.refs.workItemId),
      simulated: c.simulated,
    });
  }
  return out;
}

/** Preview deployments recorded in the change log (vercel.deploy_preview). */
export function previewDeployments(ctx: AgentContext): PreviewRef[] {
  return ctx.runChanges.flatMap((c) => {
    const deploymentId = str(c.refs.deploymentId);
    if (c.kind !== "deploy" || c.refs.target !== "preview" || !deploymentId || !DEPLOYMENT.test(deploymentId)) return [];
    return [{ deploymentId, url: str(c.refs.url), sha: str(c.refs.sha), branch: str(c.refs.branch), simulated: c.simulated }];
  });
}

/** Every id an evidenceRef may cite: change-log refs, change-set work items and artifact ids. */
export function knownEvidenceRefs(ctx: AgentContext): Set<string> {
  const refs = new Set<string>();
  for (const c of ctx.runChanges) {
    for (const [k, v] of Object.entries(c.refs)) {
      if (typeof v === "string" && v) refs.add(v);
      if (typeof v === "number") {
        refs.add(String(v));
        if (k === "prNumber") refs.add(`#${v}`);
      }
    }
  }
  for (const a of ctx.devChanges) refs.add(a.artifactId);
  for (const c of readDevChanges(ctx)) refs.add(c.workItemId);
  return refs;
}

/**
 * The Vercel project name. No integration setting maps products to Vercel projects yet, so it is derived from the
 * product slug (the studio's convention: one Vercel project per venture, named after its slug).
 */
export function vercelProjectFor(ctx: AgentContext): string {
  const slug = ctx.product.slug.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "");
  return (slug || "product").slice(0, 100);
}

/** PRD "must" requirements with a user-facing surface (mapped to a design screen); all musts when there is no design. */
export function uiMustRequirements(ctx: AgentContext): string[] | null {
  const prd = readUpstream(ctx, "cpo");
  if (!prd) return null;
  const must = prd.requirements.filter((r) => r.priority === "must").map((r) => r.id);
  const design = readUpstream(ctx, "cdo");
  if (!design) return must;
  const onScreens = new Set(design.screens.flatMap((s) => s.requirementIds));
  return must.filter((r) => onScreens.has(r));
}

/** Screens with their routes (route is not part of the design contract; read defensively). */
export function designScreens(ctx: AgentContext): Array<{ id: string; name: string; route: string | null; requirementIds: string[] }> {
  const design = readUpstream(ctx, "cdo");
  if (!design) return [];
  return design.screens.map((s) => ({ id: s.id, name: s.name, route: str((s as Record<string, unknown>).route), requirementIds: s.requirementIds }));
}

const FullDevOutput = z
  .object({
    workItemId: z.string(),
    files: z.array(z.object({ path: z.string(), action: z.enum(["create", "modify", "delete"]), content: z.string().nullable() }).passthrough()),
    tests: z.array(z.object({ path: z.string(), content: z.string() }).passthrough()),
    pullRequest: z.object({ baseBranch: z.string() }).passthrough(),
  })
  .passthrough();

export interface SandboxFile {
  path: string;
  action: "create" | "modify" | "delete";
  content: string | null;
}

/** The union of this run's change sets as sandbox files (later change sets win on the same path). */
export function changeSetFiles(ctx: AgentContext): { production: SandboxFile[]; tests: SandboxFile[]; baseBranch: string | null } {
  const production = new Map<string, SandboxFile>();
  const tests = new Map<string, SandboxFile>();
  let baseBranch: string | null = null;
  for (const a of ctx.devChanges) {
    if (a.origin !== "run") continue;
    const parsed = FullDevOutput.safeParse(a.output);
    if (!parsed.success) continue;
    baseBranch ??= parsed.data.pullRequest.baseBranch || null;
    for (const f of parsed.data.files) {
      production.set(f.path, { path: f.path, action: f.action, content: f.action === "delete" ? null : (f.content ?? "") });
      tests.delete(f.path);
    }
    for (const t of parsed.data.tests) {
      tests.set(t.path, { path: t.path, action: "create", content: t.content });
      production.delete(t.path);
    }
  }
  return { production: [...production.values()], tests: [...tests.values()], baseBranch };
}

/** Base branch for production-mode runs: latest change set, else the change log, else the repo default. */
export function releaseBaseBranch(ctx: AgentContext): string | null {
  for (const c of readDevChanges(ctx)) if (c.pullRequest.baseBranch) return c.pullRequest.baseBranch;
  for (const c of codeChanges(ctx)) if (c.baseBranch) return c.baseBranch;
  return null;
}
