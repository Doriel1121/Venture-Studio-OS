import type { ActionOutcomeSummary, ProposedAction } from "../../actions/types.js";
import type { AgentContext } from "../types.js";
import type { DevOutput } from "./schema.js";
import { stackFor } from "./stack.js";

/** Check purposes the sandbox runs (install/migrate/rollback never run automatically). */
const CHECK_PURPOSES = new Set(["build", "typecheck", "lint", "test", "format"]);

/**
 * Deterministic mapping from the accepted (validated + critic-reviewed + CEO-approved) change set to actions.
 * The model does not choose tools or arguments here: code does. Change sets of one mission are stacked
 * (see stack.ts): checks run on top of the earlier work items, and the pull request builds on theirs.
 */
export function devActions(output: DevOutput, ctx: AgentContext, meta: { gateApprovalId: string | null }): ProposedAction[] {
  const repoUrl = ctx.product.repoUrl;
  const stack = stackFor(ctx, output);
  const commands = output.commands
    .filter((c) => CHECK_PURPOSES.has(c.purpose))
    .slice(0, 12)
    .map((c) => ({ id: c.id, purpose: c.purpose as "build" | "typecheck" | "lint" | "test" | "format", command: c.command, workingDirectory: c.workingDirectory || "." }));
  const install = output.commands.find((c) => c.purpose === "install")?.command ?? null;
  const stackNote = [
    stack.stackedOn
      ? `**Stacked on** ${stack.stackedOn.prUrl ? `[#${stack.stackedOn.prNumber ?? "?"}](${stack.stackedOn.prUrl})` : `\`${stack.stackedOn.branch}\``} (${stack.stackedOn.workItemId}): merge that pull request first.`
      : null,
    stack.carried.length ? `**Also contains** the earlier work item(s) ${stack.carried.map((c) => `\`${c}\``).join(", ")}, whose own pull request was not opened.` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const actions: ProposedAction[] = [];
  if (commands.length > 0) {
    actions.push({
      toolId: "sandbox.run_checks",
      // What the project looks like once merged: the stacked branch (or the base plus every earlier work item), then this one.
      input: { repoUrl, baseBranch: stack.stackedOn ? stack.baseBranch : output.pullRequest.baseBranch || null, files: stack.sandboxFiles, installCommand: install, commands },
      rationale: `Verify work item ${output.workItemId} builds and its tests pass on top of the mission's earlier work items before proposing it.`,
    });
  }
  if (repoUrl) {
    actions.push({
      toolId: "github.propose_change",
      input: {
        repoUrl,
        baseBranch: stack.baseBranch,
        branch: output.pullRequest.branch,
        title: output.pullRequest.title,
        body: stackNote ? `${stackNote}\n\n${output.pullRequest.body}` : output.pullRequest.body,
        labels: [...new Set([...output.pullRequest.labels, "vsos-agent", ...(stack.stackedOn ? ["stacked"] : [])])].slice(0, 10),
        draft: true,
        files: stack.prFiles,
        workItemId: output.workItemId,
      },
      rationale: `Propose the approved change set for ${output.workItemId} as a draft pull request${stack.stackedOn ? ` stacked on ${stack.stackedOn.branch}` : ""} for human review.`,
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
