import { md } from "../common.js";
import type { ReleasePlan } from "./schema.js";

const code = (s: string) => `\`${s}\``;
const fence = (lang: string, content: string) => {
  const ticks = content.includes("```") ? "````" : "```";
  return `${ticks}${lang}\n${content.replace(/\n$/, "")}\n${ticks}`;
};
const met = (v: boolean | null) => (v === null ? "⏳ pending" : v ? "✅ met" : "❌ not met");

export function renderReleasePlan(o: ReleasePlan): string {
  const r = o.riskAssessment;
  const plan = o.e2ePlan;
  const sections: string[] = [
    `# Release plan — ${o.mode === "qa" ? "QA of this run's change sets" : "production release"}`,
    `**Decision:** ${o.goNoGo.decision.replace(/_/g, " ")} · **Overall risk:** ${r.overallRisk} · **E2E specs:** ${plan.tests.length} (recorded) · **Change sets:** ${o.changeSetsCovered.length}`,
    `## Executive summary\n\n${o.executiveSummary}`,
    `## Change sets covered\n\n` +
      md.table(
        ["Work item", "Title", "PR", "Branch", "Commit", "Simulated", "User-facing", "Summary"],
        o.changeSetsCovered.map((c) => [c.workItemId, c.title, c.prNumber !== null ? `#${c.prNumber}` : null, c.branch ? `${c.branch} → ${c.baseBranch ?? "?"}` : null, c.commitSha?.slice(0, 12) ?? null, c.simulated ? "yes" : "no", c.userFacing ? "yes" : "no", c.summary]),
      ),
    `## Risk assessment\n\n**Blast radius:** ${r.blastRadius}\n\n**Reversibility:** ${r.reversibility}\n\n` +
      md.table(
        ["Id", "Risk", "Category", "L/I", "Detection", "Mitigation", "Contingency"],
        r.risks.map((x) => [x.id, x.risk, x.category, `${x.likelihood}/${x.impact}`, x.detection, x.mitigation, x.contingency]),
      ) +
      `\n\n### Data migrations\n\n` +
      md.table(
        ["Id", "Work item", "Description", "Reversible", "Lock risk", "Runs", "Rollback"],
        r.dataMigrations.map((m) => [m.id, m.workItemId, m.description, m.reversible ? "yes" : "**no**", m.lockingRisk, m.runOrder.replace(/_/g, " "), m.rollbackProcedure]),
      ) +
      `\n\n### Feature flags\n\n` +
      md.table(
        ["Key", "Purpose", "Default", "Rollout", "Kill switch"],
        r.featureFlags.map((f) => [code(f.key), f.purpose, f.defaultState, f.rolloutPlan, f.killSwitch ? "yes" : "no"]),
      ),
    `## Environments\n\n` +
      md.table(
        ["Environment", "Purpose", "Deploys", "Data", "Config differences", "Secrets (names)"],
        o.environments.map((e) => [e.name, e.purpose, e.deploySource, e.dataSource, e.configDifferences.join("; ") || null, e.secretsRequired.join(", ") || null]),
      ),
    `## End-to-end test plan\n\n` +
      md.table(
        ["Setting", "Value"],
        [
          ["Working directory", code(plan.workingDirectory)],
          ["Install", plan.installCommand ? code(plan.installCommand) : "auto-detected from the lockfile"],
          ["Start", code(plan.startCommand)],
          ["App URL", plan.appUrl],
          ["Ready timeout", `${Math.round(plan.readyTimeoutMs / 1000)} s`],
          ["Recording", plan.record ? "video of every test" : "off"],
          ["Test data", plan.testDataStrategy],
        ],
      ) +
      `\n\n` +
      md.table(
        ["Spec", "Proves", "Requirements", "Screens", "Work items"],
        plan.tests.map((t) => [code(t.path), t.title, t.coversRequirementIds.join(", "), t.coversScreenIds.join(", ") || null, t.coversWorkItemIds.join(", ") || null]),
      ) +
      `\n\n` +
      plan.tests.map((t) => `### ${code(t.path)}\n\n${t.title}\n\n${fence("ts", t.content)}`).join("\n\n"),
    `## Smoke checks\n\n` +
      md.table(
        ["Id", "Env", "Check", "Method", "Expected", "Blocking"],
        o.smokeChecks.map((s) => [s.id, s.environment, s.check, s.method, s.expected, s.blocking ? "yes" : "no"]),
      ),
    `## Deploy steps\n\n` +
      md.table(
        ["#", "Step", "Env", "Owner", "Action", "Verification", "Abort if", "Min"],
        [...o.deploySteps].sort((a, b) => a.order - b.order).map((s) => [s.order, s.title, s.environment, s.owner.replace(/_/g, " "), s.action, s.verification, s.abortCriteria, s.estimatedMinutes]),
      ),
    `## Go / no-go\n\n**Decision: ${o.goNoGo.decision.replace(/_/g, " ")}** — ${o.goNoGo.rationale}\n\n` +
      md.table(
        ["Id", "Criterion", "Blocking", "Status", "Evidence", "Ref"],
        o.goNoGo.criteria.map((c) => [c.id, c.criterion, c.blocking ? "yes" : "no", met(c.met), c.evidence, c.evidenceRef]),
      ) +
      `\n\n**Conditions**\n\n${md.list(o.goNoGo.conditions)}`,
    `## Rollback plan\n\n**Decision owner:** ${o.rollbackPlan.decisionOwner} · **Time to restore:** ~${o.rollbackPlan.estimatedMinutes} min\n\n` +
      md.table(["Id", "Signal", "Threshold", "Window"], o.rollbackPlan.triggers.map((t) => [t.id, t.signal, t.threshold, t.window])) +
      `\n\n${o.rollbackPlan.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n\n**Data:** ${o.rollbackPlan.dataConsiderations}\n\n**Verification:** ${o.rollbackPlan.verification}`,
    `## Monitoring (${o.monitoring.watchWindowHours} h watch window)\n\n` +
      md.table(
        ["Id", "Signal", "Source", "Threshold", "Window", "Severity", "Action"],
        o.monitoring.signals.map((s) => [s.id, s.name, s.source, s.threshold, s.window, s.severity, s.action]),
      ) +
      `\n\n**Dashboards:** ${o.monitoring.dashboards.join(", ") || "—"}`,
    `## Communication\n\n### Release notes — ${o.communication.releaseNotes.headline}\n\n_Audience: ${o.communication.releaseNotes.audience}_\n\n${o.communication.releaseNotes.body}\n\n**Known issues**\n\n${md.list(o.communication.releaseNotes.knownIssues)}\n\n**Customer impact:** ${o.communication.customerImpact}\n\n### Internal notes\n\n${o.communication.internalNotes}`,
    `## Production promotion\n\n` +
      (o.promotion
        ? md.table(
            ["Field", "Value"],
            [
              ["Vercel project", code(o.promotion.vercelProject)],
              ["Deployment", o.promotion.deploymentId ? code(o.promotion.deploymentId) : "none available yet"],
              ["Current production", o.promotion.currentProductionDeploymentId ?? "looked up at promotion time"],
              ["Reason", o.promotion.reason],
            ],
          ) + "\n\nPromotion is irreversible for users: it always requires its own CEO approval, and its CI/preview checks are filled from the actual E2E result."
        : "_Not part of this plan (qa mode: production is not touched)._"),
    `## Open questions\n\n` + md.table(["Id", "Question", "Owner", "Blocking"], o.openQuestions.map((q) => [q.id, q.question, q.owner, q.blocking ? "yes" : "no"])),
  ];
  return sections.join("\n\n");
}
