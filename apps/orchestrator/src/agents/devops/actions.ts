import type { ActionOutcomeSummary, ProposedAction } from "../../actions/types.js";
import type { AgentContext } from "../types.js";
import { changeSetFiles, codeChanges, previewDeployments, releaseBaseBranch, vercelProjectFor, type SandboxFile } from "./context.js";
import type { ReleasePlan } from "./schema.js";

/** sandbox.run_e2e accepts at most 80 changed files. */
const MAX_SANDBOX_FILES = 80;
const MAX_COMMENT = 19_000;

interface E2eOutcome {
  passed?: boolean;
  total?: number;
  failed?: number;
  installOk?: boolean;
  simulated?: boolean;
  results?: Array<{ title: string; file: string; status: string; durationMs: number; error: string | null; videoAssetId: string | null; screenshotAssetId: string | null }>;
}

const e2eOf = (previous: ActionOutcomeSummary[]) => {
  const run = previous.find((p) => p.toolId === "sandbox.run_e2e");
  return run ? { status: run.status, out: run.output as E2eOutcome | null } : null;
};

/** Markdown QA report for a pull request, built only from the sandbox's actual result. */
export function qaReport(workItemId: string | null, previous: ActionOutcomeSummary[]): string {
  const e2e = e2eOf(previous);
  const head = `### Venture Studio OS — QA report${workItemId ? ` for \`${workItemId}\`` : ""}`;
  if (!e2e || e2e.status !== "succeeded" || !e2e.out) {
    return `${head}\n\n⚠️ The end-to-end run did not complete (${e2e ? e2e.status : "not run"}), so there is **no QA evidence** for this change yet. Do not merge on the basis of this report.`;
  }
  const o = e2e.out;
  const results = o.results ?? [];
  const recordings = results.filter((r) => r.videoAssetId).length;
  const icon = (s: string) => (s === "passed" ? "✅" : s === "skipped" ? "⏭️" : "❌");
  const verdict = !o.installOk ? "❌ Dependency install failed; no tests ran" : o.passed ? "✅ All end-to-end tests passed" : `❌ ${o.failed ?? "?"} of ${o.total ?? results.length} end-to-end tests failed`;
  const lines = [
    head,
    "",
    `${verdict}${o.simulated ? " — **simulated run** (no real browser executed; this is not evidence)" : ""}`,
    "",
    `Tests: ${o.total ?? results.length} · failed: ${o.failed ?? 0} · recordings: ${recordings}`,
    "",
    ...results.map((r) => `- ${icon(r.status)} \`${r.file}\` — ${r.title} (${r.status}, ${Math.round(r.durationMs / 100) / 10}s)${r.error ? `\n  > ${r.error.split("\n")[0]?.slice(0, 300)}` : ""}`),
  ];
  return lines.join("\n").slice(0, MAX_COMMENT);
}

/** Change-set files for the sandbox; Dev's unit tests are dropped first if the union exceeds the sandbox limit. */
function sandboxFiles(ctx: AgentContext): SandboxFile[] {
  const { production, tests } = changeSetFiles(ctx);
  const all = [...production, ...tests];
  // The E2E run does not execute Dev's unit tests; they are only included when they fit.
  return all.length <= MAX_SANDBOX_FILES ? all : production;
}

/**
 * Deterministic mapping from the CEO-approved release plan to gateway actions. The model does not choose tools,
 * ids or arguments here: identifiers come from the change log and the Dev change sets, never from the model.
 */
export function devopsActions(output: ReleasePlan, ctx: AgentContext, meta: { gateApprovalId: string | null }): ProposedAction[] {
  const repoUrl = ctx.product.repoUrl;
  const plan = output.e2ePlan;
  const tests = plan.tests.map((t) => ({ id: t.id, path: t.path, content: t.content }));
  const e2eBase = {
    repoUrl,
    workingDirectory: plan.workingDirectory || ".",
    installCommand: plan.installCommand,
    startCommand: plan.startCommand,
    appUrl: plan.appUrl,
    tests,
    record: true,
    readyTimeoutMs: plan.readyTimeoutMs,
  };
  const actions: ProposedAction[] = [];

  if (output.mode === "qa") {
    const files = sandboxFiles(ctx);
    const { baseBranch } = changeSetFiles(ctx);
    actions.push({
      toolId: "sandbox.run_e2e",
      input: { ...e2eBase, baseBranch, files },
      rationale: `Run ${tests.length} recorded Playwright spec(s) against this run's ${output.changeSetsCovered.length} change set(s) in the isolated sandbox before anything is deployed.`,
      preApprovedByApprovalId: meta.gateApprovalId,
    });

    // Previews and PR comments only for REAL pull requests: a simulated PR's commit does not exist on GitHub or Vercel.
    const prs = codeChanges(ctx).filter((c) => !c.simulated);
    const projectName = vercelProjectFor(ctx);
    for (const pr of prs) {
      actions.push({
        toolId: "vercel.deploy_preview",
        input: { projectName, repo: pr.repo, branch: pr.branch, sha: pr.commitSha },
        rationale: `Build ${pr.repo}@${pr.commitSha.slice(0, 7)} (${pr.branch}${pr.workItemId ? `, ${pr.workItemId}` : ""}) as an isolated preview so the CEO can try the change. Production is not touched.`,
        preApprovedByApprovalId: meta.gateApprovalId,
      });
    }
    if (repoUrl) {
      for (const pr of prs) {
        if (pr.prNumber === null) continue;
        actions.push({
          toolId: "github.comment_pull_request",
          input: { repoUrl, prNumber: pr.prNumber, body: qaReport(pr.workItemId, []) },
          rationale: `Post the end-to-end QA result on PR #${pr.prNumber} so reviewers see the evidence (or its absence) next to the diff.`,
          preApprovedByApprovalId: meta.gateApprovalId,
          enrich: (input: { body: string }, previous: ActionOutcomeSummary[]) => ({ ...input, body: qaReport(pr.workItemId, previous) }),
        });
      }
    }
    return actions;
  }

  // ── production mode ──
  actions.push({
    toolId: "sandbox.run_e2e",
    input: { ...e2eBase, baseBranch: releaseBaseBranch(ctx), files: [] },
    rationale: `Run the ${tests.length} recorded release spec(s) against the merged base branch before production is touched.`,
    preApprovedByApprovalId: meta.gateApprovalId,
  });

  const promotion = output.promotion;
  const preview = promotion?.deploymentId ? previewDeployments(ctx).find((d) => d.deploymentId === promotion.deploymentId) : undefined;
  if (promotion && preview && output.goNoGo.decision !== "no_go") {
    actions.push({
      toolId: "vercel.promote_to_production",
      // Safe defaults: if enrichment never runs, both checks are false and the tool's guard blocks the promotion.
      input: {
        projectName: vercelProjectFor(ctx),
        deploymentId: preview.deploymentId,
        currentProductionDeploymentId: null,
        checks: { ciPassed: false, previewVerified: false },
        reason: promotion.reason.trim().length >= 10 ? promotion.reason.trim().slice(0, 500) : `Release plan approved: ${output.executiveSummary}`.slice(0, 500),
      },
      rationale: `Promote preview ${preview.deploymentId} to production after the release E2E run. Irreversible for users: the CEO is always asked.`,
      // No preApprovedByApprovalId: production promotion always needs its own explicit CEO decision.
      enrich: (input: { checks: { ciPassed: boolean; previewVerified: boolean } }, previous: ActionOutcomeSummary[]) => {
        const e2e = e2eOf(previous);
        const ran = !!e2e && e2e.status === "succeeded" && !!e2e.out;
        const passed = ran && e2e!.out!.passed === true && (e2e!.out!.total ?? 0) > 0;
        const real = ran && e2e!.out!.simulated === false;
        // Conservative on purpose:
        // - ciPassed: the release E2E suite reported a pass with at least one test.
        // - previewVerified: additionally requires the run to be REAL (not simulated) and the preview deployment to be
        //   real. A simulated run proves nothing about the deployed build, so the tool's guard blocks promotion in demo
        //   mode. Limitation: the suite runs on the merged base branch; the preview must have been built from that code
        //   (the CEO sees both ids in the approval preview before deciding).
        return { ...input, checks: { ciPassed: passed, previewVerified: passed && real && !preview.simulated } };
      },
    });
  }
  return actions;
}
