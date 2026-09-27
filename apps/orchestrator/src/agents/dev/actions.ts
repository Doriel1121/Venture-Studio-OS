import type { ActionOutcomeSummary, ProposedAction } from "../../actions/types.js";
import type { AgentContext } from "../types.js";
import type { DevOutput } from "./schema.js";

/** Check purposes the sandbox runs (install/migrate/rollback never run automatically). */
const CHECK_PURPOSES = new Set(["build", "typecheck", "lint", "test", "format"]);

/**
 * Deterministic mapping from the accepted (validated + critic-reviewed + CEO-approved) change set to actions.
 * The model does not choose tools or arguments here: code does.
 */
export function devActions(output: DevOutput, ctx: AgentContext, meta: { gateApprovalId: string | null }): ProposedAction[] {
  const repoUrl = ctx.product.repoUrl;
  const files = [
    ...output.files.map((f) => ({ path: f.path, action: f.action, content: f.action === "delete" ? null : (f.content ?? "") })),
    ...output.tests.map((t) => ({ path: t.path, action: "create" as const, content: t.content })),
  ];
  const commands = output.commands
    .filter((c) => CHECK_PURPOSES.has(c.purpose))
    .slice(0, 12)
    .map((c) => ({ id: c.id, purpose: c.purpose as "build" | "typecheck" | "lint" | "test" | "format", command: c.command, workingDirectory: c.workingDirectory || "." }));
  const install = output.commands.find((c) => c.purpose === "install")?.command ?? null;

  const actions: ProposedAction[] = [];
  if (commands.length > 0) {
    actions.push({
      toolId: "sandbox.run_checks",
      input: { repoUrl, baseBranch: output.pullRequest.baseBranch || null, files, installCommand: install, commands },
      rationale: `Verify work item ${output.workItemId} builds and its tests pass before proposing it.`,
    });
  }
  if (repoUrl) {
    actions.push({
      toolId: "github.propose_change",
      input: {
        repoUrl,
        baseBranch: output.pullRequest.baseBranch || null,
        branch: output.pullRequest.branch,
        title: output.pullRequest.title,
        body: output.pullRequest.body,
        labels: [...new Set([...output.pullRequest.labels, "vsos-agent"])].slice(0, 10),
        draft: true,
        files,
        workItemId: output.workItemId,
      },
      rationale: `Propose the approved change set for ${output.workItemId} as a draft pull request for human review.`,
      preApprovedByApprovalId: meta.gateApprovalId,
      enrich: (input: { body: string }, previous: ActionOutcomeSummary[]) => {
        const checks = previous.find((p) => p.toolId === "sandbox.run_checks");
        if (!checks) return input;
        const out = checks.output as { passed?: boolean; results?: Array<{ command: string; exitCode: number }>; simulated?: boolean } | null;
        const lines = (out?.results ?? []).map((r) => `- ${r.exitCode === 0 ? "✅" : "❌"} \`${r.command}\``).join("\n");
        const verdict = checks.status !== "succeeded" ? "⚠️ Sandbox checks could not run" : out?.passed ? "✅ Sandbox checks passed" : "❌ Sandbox checks failed";
        return { ...input, body: `${input.body}\n\n---\n### Venture Studio OS sandbox\n${verdict}${out?.simulated ? " (simulated)" : ""}\n${lines}` };
      },
    });
  }
  return actions;
}
