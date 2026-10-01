import { z } from "zod";
import type { AnyToolDefinition, IntegrationDefinition } from "../../actions/types.js";
import { defineTool, md, mockId, probe } from "./util.js";

/**
 * Vercel — preview and production deployments (live adapter: catalog/vercel-live.ts).
 * Safety model: agents may only create *preview* deployments; production changes (promote / rollback)
 * are system-initiated, previewed with the exact deployment ids, and need the CEO by default.
 */

export const vercelIntegration: IntegrationDefinition = {
  id: "vercel",
  name: "Vercel",
  description: "Preview deployments for every change, CEO-approved promotion to production, and instant rollback.",
  livePhase: 6,
  docsUrl: "https://vercel.com/docs/rest-api",
  credentials: [
    {
      key: "token",
      label: "Vercel access token",
      secret: true,
      required: true,
      env: "VERCEL_TOKEN",
      help:
        "vercel.com → Account Settings → Tokens (https://vercel.com/account/settings/tokens) → Create Token. " +
        "Scope: select ONLY the team that owns the product projects (not 'Full Account'). Expiration: 90 days (rotate on expiry). " +
        "Vercel tokens have no finer permissions, so keep them team-scoped and store them only here or in VERCEL_TOKEN.",
    },
    {
      key: "teamId",
      label: "Team ID",
      secret: false,
      required: false,
      env: "VERCEL_TEAM_ID",
      help: "Team → Settings → General → 'Team ID' (starts with team_). Required when the projects belong to a team rather than your personal account.",
      pattern: /^team_[A-Za-z0-9]+$/,
    },
  ],
  defaultSettings: {
    /** Production promotions and rollbacks always go to the CEO, whatever the autonomy policy says (enforced by the live adapter). */
    productionRequiresApproval: true,
    /** Agents only ever create deployments with target "preview". */
    allowedAgentTargets: ["preview"],
  },
  healthCheck: async (creds) =>
    probe("https://api.vercel.com/v2/user", { Authorization: `Bearer ${creds.token ?? ""}` }, (b) => `Authenticated as ${b?.user?.username ?? b?.user?.email ?? "a Vercel user"}`),
};

const projectName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/, "Vercel project name (lowercase slug)");
const deploymentId = z.string().regex(/^dpl_[A-Za-z0-9]{8,40}$/, "Vercel deployment id (dpl_…)");
const reason = z.string().min(10, "explain why (at least 10 characters)").max(500);
const deploymentState = z.enum(["QUEUED", "BUILDING", "READY", "ERROR", "CANCELED"]);

// ─── vercel.get_deployment ──────────────────────────────────────────────────

const getDeploymentInput = z.object({ deploymentId });
const getDeploymentOutput = z.object({
  id: z.string(),
  url: z.string(),
  state: deploymentState,
  target: z.enum(["preview", "production"]),
  createdAt: z.string(),
  gitSha: z.string().nullable(),
  simulated: z.boolean(),
});

const getDeployment = defineTool({
  id: "vercel.get_deployment",
  integration: "vercel",
  title: "Read deployment status",
  description: "Reads one deployment's state, target and git commit. Read-only.",
  category: "deploy",
  risk: "read",
  maxAutonomy: "auto",
  allowedRoles: ["dev", "cto", "critic", "devops"],
  input: getDeploymentInput,
  output: getDeploymentOutput,
  summarize: (i) => `Read deployment ${i.deploymentId}`,
  preview: (i) => `**Read-only.** Fetch the status of Vercel deployment \`${i.deploymentId}\`. Nothing changes.`,
  mock: (i) => ({
    id: i.deploymentId,
    url: `${i.deploymentId.slice(4, 14).toLowerCase()}-preview.vercel.app`,
    state: "READY" as const,
    target: "preview" as const,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    gitSha: mockId("", i, 40),
    simulated: true,
  }),
  rateLimitPerHour: 120,
});

// ─── vercel.deploy_preview ──────────────────────────────────────────────────

const deployPreviewInput = z.object({
  projectName,
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "owner/name"),
  branch: z.string().min(1).max(200).regex(/^[A-Za-z0-9._\/-]+$/, "git branch name"),
  sha: z.string().regex(/^[0-9a-f]{40}$/, "full 40-character commit sha"),
});
const deployPreviewOutput = z.object({
  deploymentId: z.string(),
  url: z.string(),
  inspectorUrl: z.string(),
  target: z.literal("preview"),
  state: deploymentState,
  simulated: z.boolean(),
});

const PRODUCTION_BRANCHES = new Set(["main", "master", "production", "prod", "release"]);

const deployPreview = defineTool({
  id: "vercel.deploy_preview",
  integration: "vercel",
  title: "Create a preview deployment",
  description: "Builds an exact commit as an isolated preview deployment (target=preview). Production is never touched.",
  category: "deploy",
  risk: "reversible",
  maxAutonomy: "earned_trust",
  allowedRoles: ["dev", "devops"],
  input: deployPreviewInput,
  output: deployPreviewOutput,
  guards: (i) => {
    const v: string[] = [];
    if (PRODUCTION_BRANCHES.has(i.branch)) v.push(`Branch "${i.branch}" is a production branch; previews must come from a feature branch (production goes through vercel.promote_to_production)`);
    return v;
  },
  summarize: (i) => `Preview ${i.repo}@${i.sha.slice(0, 7)} (${i.branch}) on ${i.projectName}`,
  preview: (i) =>
    [
      `**Create a Vercel preview deployment** — production is not affected.`,
      ``,
      `| | |`,
      `|---|---|`,
      `| Project | \`${md(i.projectName)}\` |`,
      `| Source | \`${md(i.repo)}\` branch \`${md(i.branch)}\` |`,
      `| Commit | \`${i.sha}\` (exact commit, not branch head) |`,
      `| Target | **preview** (unique URL, no production alias) |`,
      ``,
      `Environment variables used: the project's *Preview* environment only.`,
      `If the Vercel project does not exist yet, it is created and linked to \`${md(i.repo)}\` (the Vercel GitHub app must have access to the repository).`,
    ].join("\n"),
  mock: (i) => {
    const id = mockId("dpl_", i, 20);
    return {
      deploymentId: id,
      url: `${i.projectName}-git-${i.sha.slice(0, 7)}.vercel.app`,
      inspectorUrl: `https://vercel.com/inspect/${id}`,
      target: "preview" as const,
      state: "READY" as const,
      simulated: true,
    };
  },
  recordChange: (i, o) => ({
    kind: "deploy",
    title: `Preview deployment of ${i.branch}@${i.sha.slice(0, 7)}`,
    summary: `Preview ${o.url} for ${i.repo}@${i.sha.slice(0, 7)} (project ${i.projectName}).`,
    refs: { deploymentId: o.deploymentId, url: o.url, sha: i.sha, branch: i.branch, repo: i.repo, target: "preview" },
  }),
  rollback: (_i, o) => `Preview only: production is unaffected. Delete it if needed (DELETE /v13/deployments/${o.deploymentId}).`,
  rateLimitPerHour: 12,
  timeoutMs: 15 * 60_000,
});

// ─── vercel.promote_to_production ───────────────────────────────────────────

const promoteInput = z.object({
  projectName,
  deploymentId,
  /**
   * The deployment production serves right now — recorded so rollback is one click.
   * null = unknown to the agent (e.g. first release); the live adapter looks it up before promoting and never guesses.
   */
  currentProductionDeploymentId: deploymentId.nullable(),
  /** Evidence the CEO sees; the guard requires both. */
  checks: z.object({ ciPassed: z.boolean(), previewVerified: z.boolean() }),
  reason,
});
const promoteOutput = z.object({
  deploymentId: z.string(),
  productionUrl: z.string(),
  previousDeploymentId: z.string(),
  simulated: z.boolean(),
});

const promoteToProduction = defineTool({
  id: "vercel.promote_to_production",
  integration: "vercel",
  title: "Promote a deployment to production",
  description: "Points the production domains at an already-built, verified preview deployment. Real users see it immediately.",
  category: "deploy",
  risk: "irreversible",
  maxAutonomy: "earned_trust",
  // Only the DevOps agent may PROPOSE a production promotion; it is irreversible, so the CEO decides (always ask by default).
  allowedRoles: ["devops"],
  input: promoteInput,
  output: promoteOutput,
  guards: (i) => {
    const v: string[] = [];
    if (!i.checks.ciPassed) v.push("CI has not passed for this deployment");
    if (!i.checks.previewVerified) v.push("The preview deployment has not been verified");
    if (i.deploymentId === i.currentProductionDeploymentId) v.push("This deployment is already in production");
    return v;
  },
  assessRisk: () => ({ factors: ["changes what every production user sees", "production requires CEO approval by default (settings.productionRequiresApproval)"] }),
  summarize: (i) => `Promote ${i.deploymentId} to production on ${i.projectName}`,
  preview: (i) =>
    [
      `**Promote to PRODUCTION** — real users are affected immediately.`,
      ``,
      `| | |`,
      `|---|---|`,
      `| Project | \`${md(i.projectName)}\` |`,
      `| New production deployment | \`${i.deploymentId}\` |`,
      `| Currently in production | ${i.currentProductionDeploymentId ? `\`${i.currentProductionDeploymentId}\` (rollback target)` : "looked up at promotion time (rollback target recorded then)"} |`,
      `| CI passed | ${i.checks.ciPassed ? "yes" : "**no**"} |`,
      `| Preview verified | ${i.checks.previewVerified ? "yes" : "**no**"} |`,
      ``,
      `Reason: ${md(i.reason)}`,
      ``,
      `Rollback: \`vercel.rollback_deployment\` back to the previous production deployment (instant, no rebuild).`,
    ].join("\n"),
  mock: (i) => ({ deploymentId: i.deploymentId, productionUrl: `https://${i.projectName}.vercel.app`, previousDeploymentId: i.currentProductionDeploymentId ?? "unknown (simulated)", simulated: true }),
  recordChange: (i, o) => ({
    kind: "deploy",
    title: `Production now serves ${i.deploymentId}`,
    summary: `Promoted ${i.deploymentId} to production on ${i.projectName} (${o.productionUrl}). Reason: ${i.reason}`,
    refs: { deploymentId: i.deploymentId, previousDeploymentId: i.currentProductionDeploymentId, projectName: i.projectName, target: "production" },
  }),
  rollback: (i, o) => `Run vercel.rollback_deployment with targetDeploymentId=${i.currentProductionDeploymentId ?? o.previousDeploymentId} (or Vercel dashboard → Deployments → Instant Rollback).`,
  rateLimitPerHour: 3,
  timeoutMs: 5 * 60_000,
});

// ─── vercel.rollback_deployment ─────────────────────────────────────────────

const rollbackInput = z.object({
  projectName,
  /** A previous production deployment to serve again. */
  targetDeploymentId: deploymentId,
  currentProductionDeploymentId: deploymentId,
  reason,
});
const rollbackOutput = z.object({ productionDeploymentId: z.string(), replacedDeploymentId: z.string(), simulated: z.boolean() });

const rollbackDeployment = defineTool({
  id: "vercel.rollback_deployment",
  integration: "vercel",
  title: "Roll production back",
  description: "Instant rollback: production serves a previous production deployment again (no rebuild). Reversible by promoting forward.",
  category: "deploy",
  risk: "reversible",
  maxAutonomy: "earned_trust",
  allowedRoles: ["dev", "devops"],
  input: rollbackInput,
  output: rollbackOutput,
  guards: (i) => (i.targetDeploymentId === i.currentProductionDeploymentId ? ["Rollback target is the deployment already in production"] : []),
  assessRisk: () => ({ factors: ["changes what production serves"] }),
  summarize: (i) => `Roll ${i.projectName} back to ${i.targetDeploymentId}`,
  preview: (i) =>
    [
      `**Roll production back** on \`${md(i.projectName)}\`.`,
      ``,
      `- Production will serve \`${i.targetDeploymentId}\` (a previous production build, instant, no rebuild)`,
      `- Replacing \`${i.currentProductionDeploymentId}\``,
      `- Reason: ${md(i.reason)}`,
      ``,
      `Undo: promote \`${i.currentProductionDeploymentId}\` again.`,
    ].join("\n"),
  mock: (i) => ({ productionDeploymentId: i.targetDeploymentId, replacedDeploymentId: i.currentProductionDeploymentId, simulated: true }),
  recordChange: (i) => ({
    kind: "deploy",
    title: `Rolled production back to ${i.targetDeploymentId}`,
    summary: `Production on ${i.projectName} rolled back from ${i.currentProductionDeploymentId} to ${i.targetDeploymentId}. Reason: ${i.reason}`,
    refs: { deploymentId: i.targetDeploymentId, previousDeploymentId: i.currentProductionDeploymentId, projectName: i.projectName, target: "production" },
  }),
  rollback: (i) => `Promote ${i.currentProductionDeploymentId} to production again (vercel.promote_to_production).`,
  rateLimitPerHour: 4,
});

export const vercelTools: AnyToolDefinition[] = [getDeployment, deployPreview, promoteToProduction, rollbackDeployment];
