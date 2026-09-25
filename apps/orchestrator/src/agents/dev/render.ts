import { md } from "../common.js";
import type { DevOutput } from "./schema.js";

const code = (s: string) => `\`${s}\``;
const loc = (content: string | null) => (content ? content.split("\n").length : 0);
const fence = (lang: string, content: string) => {
  const ticks = content.includes("```") ? "````" : "```";
  return `${ticks}${lang}\n${content.replace(/\n$/, "")}\n${ticks}`;
};
const FENCE_LANG: Record<string, string> = { typescript: "ts", tsx: "tsx", javascript: "js", shell: "bash", other: "" };

export function renderDev(o: DevOutput): string {
  const pr = o.pullRequest;
  const totalCases = o.tests.reduce((s, t) => s + t.cases.length, 0);
  const totalLoc = o.files.reduce((s, f) => s + loc(f.content), 0) + o.tests.reduce((s, t) => s + loc(t.content), 0);
  const sections: string[] = [
    `# ${pr.title}`,
    `**Work item:** ${code(o.workItemId)} · **Branch:** ${code(pr.branch)} → ${code(pr.baseBranch)} · **Confidence:** ${o.confidence} · ` +
      `**Files:** ${o.files.length} + ${o.tests.length} test files (${totalLoc.toLocaleString()} lines, ${totalCases} test cases)`,
    `## Summary\n\n${o.summary}`,
    `## Approach\n\n${o.approach.chosen}\n\n**Why:** ${o.approach.rationale}\n\n` +
      md.table(["Alternative", "Why rejected"], o.approach.alternativesConsidered.map((a) => [a.option, a.reasonRejected])),
    `## Traceability\n\n` +
      md.table(
        ["Kind", "Ids"],
        [
          ["PRD requirements", o.traceability.requirementIds.join(", ") || null],
          ["Architecture components", o.traceability.componentIds.join(", ") || null],
          ["Design refs", o.traceability.designRefIds.join(", ") || null],
          ["Depends on work items", o.traceability.dependsOnWorkItemIds.join(", ") || null],
        ],
      ),
    `## Acceptance criteria coverage\n\n` +
      md.table(
        ["#", "Criterion", "How it is satisfied", "Proven by", "Caveats"],
        o.acceptanceCriteriaCoverage.map((c) => [c.criterionNumber, c.criterion, c.implementation, c.testCaseIds.join(", "), c.caveats]),
      ),
    `## Implementation plan\n\n` +
      [...o.implementationPlan]
        .sort((a, b) => a.order - b.order)
        .map((s) => `${s.order}. **${s.title}** — ${s.description}\n   _Rationale:_ ${s.rationale}\n   _Files:_ ${s.filePaths.map(code).join(", ") || "—"}`)
        .join("\n"),
    `## Assumptions\n\n` +
      md.table(["Id", "Assumption", "Impact if wrong", "Confidence"], o.assumptions.map((a) => [a.id, a.assumption, a.impactIfWrong, a.confidence])),
    `## Files changed\n\n` +
      md.table(
        ["Path", "Action", "Language", "Components", "Lines", "Purpose"],
        o.files.map((f) => [code(f.path), f.action, f.language, f.componentIds.join(", "), loc(f.content), f.purpose]),
      ),
    `## Tests\n\n` +
      md.table(
        ["Path", "Type", "Framework", "Cases", "What it proves"],
        o.tests.map((t) => [code(t.path), t.type, t.framework, t.cases.length, t.description]),
      ) +
      "\n\n" +
      md.table(
        ["Case", "Kind", "Criteria", "Test title"],
        o.tests.flatMap((t) => t.cases.map((c) => [c.id, c.kind, c.criterionNumbers.join(", ") || "—", c.name])),
      ),
    `## Verification commands\n\n` +
      md.table(["Purpose", "Command", "Directory", "Expected outcome"], o.commands.map((c) => [c.purpose, code(c.command), c.workingDirectory, c.expectedOutcome])),
    `## Migrations\n\n` +
      md.table(
        ["Id", "Forward", "Rollback", "Reversible", "Locking risk", "Data impact", "Rollback procedure"],
        o.migrations.map((m) => [m.id, code(m.path), m.rollbackPath ? code(m.rollbackPath) : null, m.reversible ? "yes" : "NO", m.lockingRisk, m.dataImpact, m.rollbackProcedure]),
      ),
    `## Configuration\n\n` +
      md.table(
        ["Env var", "Purpose", "Secret", "Required", "Default", "Example"],
        o.configuration.map((e) => [code(e.name), e.purpose, e.secret ? "yes" : "no", e.required ? "yes" : "no", e.defaultValue, e.example]),
      ),
    `## Dependencies\n\n` +
      md.table(["Package", "Range", "Scope", "License", "Reason"], o.dependencies.map((d) => [code(d.name), d.versionRange, d.scope, d.license, d.reason])),
    `## Security\n\n` +
      md.table(
        ["Id", "Category", "Threat", "Mitigation", "Residual risk"],
        o.securityConsiderations.map((s) => [s.id, s.category, s.threat, s.mitigation, s.residualRisk]),
      ),
    `## Performance\n\n` +
      md.table(["Id", "Concern", "Mitigation", "Budget"], o.performanceConsiderations.map((p) => [p.id, p.concern, p.mitigation, p.budget])),
    `## Observability\n\n` +
      md.table(["Type", "Name", "Description", "Fields"], o.observability.map((x) => [x.type, code(x.name), x.description, x.fields.join(", ")])),
    `## Breaking changes\n\n` +
      md.table(["Change", "Affected", "Migration path"], o.breakingChanges.map((b) => [b.description, b.affected, b.migrationPath])),
    `## Rollout\n\n` +
      `- **Feature flag:** ${o.rolloutPlan.featureFlag ? code(o.rolloutPlan.featureFlag) : "none"}\n` +
      `- **Backwards compatible:** ${o.rolloutPlan.backwardsCompatible ? "yes" : "NO"}\n` +
      `- **Strategy:** ${o.rolloutPlan.strategy}\n\n` +
      `**Steps**\n\n${o.rolloutPlan.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n\n` +
      `**Rollback:** ${o.rolloutPlan.rollbackProcedure}\n\n**Healthy rollout signals**\n\n${md.list(o.rolloutPlan.verificationSignals)}`,
    `## Risks\n\n` +
      md.table(["Id", "Risk", "Likelihood", "Impact", "Mitigation"], o.risks.map((r) => [r.id, r.risk, r.likelihood, r.impact, r.mitigation])),
    `## Follow-ups and technical debt\n\n` +
      md.table(["Id", "Priority", "Type", "Title", "Description"], o.followUps.map((f) => [f.id, f.priority, f.type, f.title, f.description])),
    `## Issues found upstream\n\n` +
      md.table(["Role", "Reference", "Issue", "Resolution"], o.upstreamIssues.map((u) => [u.role, u.reference, u.issue, u.resolution])),
    `## Pull request\n\n- **Title:** ${pr.title}\n- **Labels:** ${pr.labels.join(", ")}\n- **Reviewers:** ${pr.reviewers.join(", ")}\n- **Draft:** ${pr.draft ? "yes" : "no"}\n\n` +
      `**Commits**\n\n${pr.commits.map((c, i) => `${i + 1}. ${code(c.message)} — ${c.filePaths.length} files`).join("\n")}\n\n` +
      `<details><summary>PR description</summary>\n\n${pr.body}\n\n</details>`,
    `## Source\n\n` +
      [
        ...o.files.map((f) =>
          f.action === "delete" || !f.content
            ? `### ${code(f.path)} (deleted)`
            : `### ${code(f.path)} (${f.action})\n\n${fence(FENCE_LANG[f.language] ?? f.language, f.content)}`,
        ),
        ...o.tests.map((t) => `### ${code(t.path)} (test, ${t.type})\n\n${fence("ts", t.content)}`),
      ].join("\n\n"),
  ];
  return sections.join("\n\n") + "\n";
}
