import type { ActionOutcomeSummary, ProposedAction } from "../../actions/types.js";
import type { AgentContext } from "../types.js";
import type { IncidentFix } from "./schema.js";

type CheckOutput = { passed?: boolean; simulated?: boolean; results?: Array<{ command: string; exitCode: number }> } | null;

const line = (o: ActionOutcomeSummary | undefined, label: string, want: "fail" | "pass") => {
  if (!o) return `- ${label}: not run`;
  const out = o.output as CheckOutput;
  if (o.status !== "succeeded") return `- ⚠️ ${label}: could not run`;
  const ok = want === "fail" ? out?.passed === false : out?.passed === true;
  return `- ${ok ? "✅" : "❌"} ${label}: ${out?.passed ? "passed" : "failed"}${out?.simulated ? " (simulated)" : ""}`;
};

/**
 * The heal loop, derived deterministically from the approved fix (the model never picks tools):
 *   1. reproduction test alone on the current code → must FAIL (proves the bug is reproduced)
 *   2. reproduction test + fix + the repo's checks → must PASS (the QA loop sends failures back)
 *   3. draft pull request (never merged by an agent)
 */
export function sreActions(o: IncidentFix, ctx: AgentContext, meta: { gateApprovalId: string | null }): ProposedAction[] {
  const repoUrl = ctx.product.repoUrl;
  const test = { path: o.reproduction.testPath, action: "create" as const, content: o.reproduction.content };
  const fixFiles = o.fix.files.map((f) => ({ path: f.path, action: f.action, content: f.action === "delete" ? null : (f.content ?? "") }));
  const reproduce = { ...o.reproduction.command, workingDirectory: o.reproduction.command.workingDirectory || "." };
  const checks = [reproduce, ...o.checks.filter((c) => c.id !== reproduce.id).map((c) => ({ ...c, workingDirectory: c.workingDirectory || "." }))].slice(0, 12);
  const baseBranch = o.pullRequest.baseBranch || null;
  const short = o.incidentId.slice(0, 8);

  const actions: ProposedAction[] = [
    {
      toolId: "sandbox.run_checks",
      input: { repoUrl, baseBranch, files: [test], installCommand: o.installCommand, commands: [reproduce] },
      rationale: `Prove the bug: the reproduction test for incident ${short} must fail on the current code.`,
      expect: "fail",
    },
    {
      toolId: "sandbox.run_checks",
      input: { repoUrl, baseBranch, files: [test, ...fixFiles], installCommand: o.installCommand, commands: checks },
      rationale: `Prove the fix: the reproduction test and the repository checks must pass with the fix for incident ${short}.`,
    },
  ];
  if (repoUrl) {
    actions.push({
      toolId: "github.propose_change",
      input: {
        repoUrl,
        baseBranch,
        branch: o.pullRequest.branch,
        title: o.pullRequest.title,
        body: o.pullRequest.body,
        labels: [...new Set([...o.pullRequest.labels, "vsos-agent", "vsos-heal"])].slice(0, 10),
        draft: true,
        files: [test, ...fixFiles],
        workItemId: `incident-${short}`,
      },
      rationale: `Propose the verified fix for incident ${short} as a draft pull request for human review.`,
      preApprovedByApprovalId: meta.gateApprovalId,
      enrich: (input: { body: string }, previous: ActionOutcomeSummary[]) => {
        const [repro, full] = previous.filter((p) => p.toolId === "sandbox.run_checks");
        return {
          ...input,
          body: `${input.body}\n\n---\n### Venture Studio OS heal loop\n${line(repro, "Reproduction test fails without the fix", "fail")}\n${line(full, "Reproduction test and checks pass with the fix", "pass")}\n\nIncident \`${o.incidentId}\` · watch ${o.verification.watchHours} h after merge: ${o.verification.successCriteria}`,
        };
      },
    });
  }
  return actions;
}
