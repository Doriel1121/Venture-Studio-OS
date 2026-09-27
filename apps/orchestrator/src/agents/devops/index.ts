import { blueprintTaskLine } from "../blueprint.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { devopsActions } from "./actions.js";
import { codeChanges, designScreens, previewDeployments, releaseBaseBranch, releaseMode, uiMustRequirements, vercelProjectFor } from "./context.js";
import { devopsMock } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderReleasePlan } from "./render.js";
import { ReleasePlanSchema, type ReleasePlan } from "./schema.js";
import { validateReleasePlan } from "./validate.js";

const json = (v: unknown) => JSON.stringify(v, null, 1);
/** Budget for UI source excerpts in the brief (the model needs real copy/labels to write stable locators). */
const UI_SOURCE_BUDGET = 40_000;

interface LooseDevOutput {
  workItemId?: string;
  summary?: string;
  files?: Array<{ path: string; action: string; language?: string; purpose?: string; content?: string | null }>;
  tests?: Array<{ path: string; type?: string; framework?: string; cases?: Array<{ name: string }> }>;
  migrations?: unknown[];
  configuration?: Array<{ name: string; secret?: boolean; required?: boolean }>;
  rolloutPlan?: unknown;
  risks?: unknown[];
  breakingChanges?: unknown[];
  traceability?: unknown;
  pullRequest?: { branch?: string; baseBranch?: string; title?: string };
}

/** Condensed change sets: metadata for every file, full source only for UI files within a budget. */
function renderChangeSets(ctx: AgentContext): string {
  let budget = UI_SOURCE_BUDGET;
  const sets = ctx.devChanges.map((a) => {
    const o = (a.output ?? {}) as LooseDevOutput;
    const uiSources = (o.files ?? [])
      .filter((f) => f.action !== "delete" && f.content && /\.(tsx|jsx|vue|svelte|html)$/.test(f.path))
      .flatMap((f) => {
        const content = f.content ?? "";
        if (content.length > budget) return [];
        budget -= content.length;
        return [{ path: f.path, content }];
      });
    return {
      artifactId: a.artifactId,
      origin: a.origin,
      workItemId: o.workItemId,
      summary: o.summary,
      pullRequest: o.pullRequest ? { branch: o.pullRequest.branch, baseBranch: o.pullRequest.baseBranch, title: o.pullRequest.title } : null,
      traceability: o.traceability,
      files: (o.files ?? []).map((f) => ({ path: f.path, action: f.action, language: f.language, purpose: f.purpose })),
      tests: (o.tests ?? []).map((t) => ({ path: t.path, type: t.type, framework: t.framework, cases: (t.cases ?? []).map((c) => c.name) })),
      migrations: o.migrations,
      configuration: (o.configuration ?? []).map((c) => ({ name: c.name, secret: c.secret, required: c.required })),
      rolloutPlan: o.rolloutPlan,
      risks: o.risks,
      breakingChanges: o.breakingChanges,
      uiSources,
    };
  });
  return json(sets);
}

function taskBrief(ctx: AgentContext): string {
  const mode = releaseMode(ctx);
  const prd = readUpstream(ctx, "cpo");
  const uiMust = uiMustRequirements(ctx);
  const screens = designScreens(ctx);
  const prs = codeChanges(ctx);
  const previews = previewDeployments(ctx);
  const lines: string[] = [`Run goal: ${ctx.run.goal}`];

  lines.push(
    `<release_context>\n${json({
      mode,
      vercelProject: vercelProjectFor(ctx),
      repoUrl: ctx.product.repoUrl,
      baseBranch: releaseBaseBranch(ctx),
      realPullRequests: prs.filter((p) => !p.simulated).length,
      simulatedPullRequests: prs.filter((p) => p.simulated).length,
      previewDeployments: previews.length,
    })}\n</release_context>`,
    `<dev_change_sets>\n${ctx.devChanges.length ? renderChangeSets(ctx) : "None."}\n</dev_change_sets>`,
    `<run_changes>\n${ctx.runChanges.length ? json(ctx.runChanges) : "None: no PRs or deployments exist yet."}\n</run_changes>`,
  );

  if (mode === "qa") {
    lines.push(
      `Mode: qa. Set mode to 'qa' and promotion to null. Cover every change set of this run in changeSetsCovered (work item ids: ${[...new Set(ctx.devChanges.filter((a) => a.origin === "run").map((a) => (a.output as LooseDevOutput)?.workItemId).filter(Boolean))].join(", ")}), copying PR numbers, branches and commit shas from <run_changes> only (null when absent).`,
      "Your E2E specs run against the union of these change sets on top of the base branch. Previews and PR comments are created automatically for real (non-simulated) PRs after the CEO approves this plan.",
    );
  } else {
    lines.push(
      "Mode: production. Set mode to 'production'. Your E2E specs run against the merged base branch (no change set applied).",
      previews.length
        ? `Preview deployments available for promotion (copy the id exactly): ${previews.map((d) => `${d.deploymentId} (${d.branch ?? "?"}@${d.sha?.slice(0, 7) ?? "?"}${d.simulated ? ", SIMULATED" : ""})`).join("; ")}. Set promotion.vercelProject to '${vercelProjectFor(ctx)}' and currentProductionDeploymentId to null.`
        : `No preview deployment exists in <run_changes>: set promotion to { vercelProject: '${vercelProjectFor(ctx)}', deploymentId: null, currentProductionDeploymentId: null, reason } and explain in openQuestions what must happen first.`,
      "Promotion is irreversible for users; it is proposed only when goNoGo.decision is not 'no_go', its checks come from the actual E2E result, and the CEO approves that exact action separately.",
    );
  }

  if (prd) {
    lines.push(
      `Every one of these PRD "must" requirements with a user interface needs >= 1 E2E spec (coversRequirementIds): ${uiMust?.join(", ") || "(none)"}. Turn their Given/When/Then acceptance criteria into assertions.`,
    );
  } else {
    lines.push("No conforming PRD is available: derive specs from the change sets and the product profile, and raise an open question for the CPO.");
  }
  if (screens.length) {
    lines.push(`Design screens (use these ids in coversScreenIds and their routes in page.goto): ${screens.map((s) => `${s.id} → ${s.route ?? "(no route)"}`).join(", ")}. Use the design's exact copy for text/role locators.`);
  }
  lines.push(
    "The sandbox has no network during tests: startCommand must serve the app with deterministic local data (npm/pnpm/yarn/npx/node only, no shell metacharacters) at http://localhost:PORT; record must be true.",
    "Test outcomes are unknown until the sandbox runs: keep goNoGo.criteria[].met null (and evidenceRef null) unless an exact id in <run_changes>/<dev_change_sets> proves it; with pending evidence the decision is 'go_with_conditions' at best.",
    "Secrets by NAME only. Quantify every rollback trigger and monitoring threshold using the product's NFRs.",
  );
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  if (ctx.ceoFeedback.length) lines.push("The CEO rejected a previous release plan: address every point in <ceo_feedback>.");
  if (ctx.previousAttempt) lines.push("Revise <previous_attempt>: fix every reviewer issue, keep ids stable.");
  const blueprint = blueprintTaskLine("devops", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n");
}

function summarize(o: ReleasePlan) {
  const pending = o.goNoGo.criteria.filter((c) => c.met === null).length;
  const decision = o.goNoGo.decision.replace(/_/g, " ");
  return {
    title: `Release plan (${o.mode}): ${decision}`,
    summary:
      `${o.executiveSummary} ` +
      `${o.e2ePlan.tests.length} recorded E2E spec(s) cover ${new Set(o.e2ePlan.tests.flatMap((t) => t.coversRequirementIds)).size} requirement(s); ` +
      `${o.changeSetsCovered.length} change set(s); overall risk ${o.riskAssessment.overallRisk}.`,
    highlights: [
      `Mode ${o.mode} · decision ${decision} (${pending} criterion/criteria awaiting evidence)`,
      `${o.e2ePlan.tests.length} Playwright specs via \`${o.e2ePlan.startCommand}\` → ${o.e2ePlan.appUrl}`,
      `${o.riskAssessment.risks.length} risks, ${o.riskAssessment.dataMigrations.length} migration(s), ${o.riskAssessment.featureFlags.length} flag(s)`,
      `Rollback: ${o.rollbackPlan.triggers.length} trigger(s), ~${o.rollbackPlan.estimatedMinutes} min to restore`,
      `Monitoring: ${o.monitoring.signals.length} signals for ${o.monitoring.watchWindowHours} h`,
      o.promotion?.deploymentId ? `Promotion candidate ${o.promotion.deploymentId} (CEO approval required)` : o.mode === "production" ? "No preview deployment to promote yet" : "Production untouched (qa mode)",
    ],
  };
}

function insights(o: ReleasePlan): InsightCandidate[] {
  const tags = ["devops", "release", o.mode];
  const out: InsightCandidate[] = [
    {
      kind: "fact",
      content: `E2E harness: \`${o.e2ePlan.startCommand}\` in \`${o.e2ePlan.workingDirectory}\` serves ${o.e2ePlan.appUrl}; test data via ${o.e2ePlan.testDataStrategy}. Specs: ${o.e2ePlan.tests.map((t) => t.path).join(", ")}.`,
      tags: [...tags, "testing", "e2e"],
    },
  ];
  const top = [...o.riskAssessment.risks].sort((a, b) => score(b) - score(a)).slice(0, 2);
  for (const r of top) out.push({ kind: "insight", content: `Release risk (${r.category}, ${r.likelihood}/${r.impact}): ${r.risk} Mitigation: ${r.mitigation}`, tags: [...tags, "risk", r.category] });
  out.push({
    kind: "strategy",
    content: `Rollback for this product: ${o.rollbackPlan.triggers.map((t) => `${t.signal} ${t.threshold}`).join("; ")} → ${o.rollbackPlan.steps[0] ?? ""} (~${o.rollbackPlan.estimatedMinutes} min).`,
    tags: [...tags, "rollback"],
  });
  if (o.riskAssessment.dataMigrations.length) {
    out.push({
      kind: "fact",
      content: `Migrations in this release: ${o.riskAssessment.dataMigrations.map((m) => `${m.id} (${m.reversible ? "reversible" : "IRREVERSIBLE"}, ${m.runOrder}, lock ${m.lockingRisk})`).join(", ")}.`,
      tags: [...tags, "database", "migration"],
    });
  }
  const guard = o.monitoring.signals.find((s) => s.action === "rollback");
  if (guard) out.push({ kind: "fact", content: `Post-release guardrail: ${guard.name} (${guard.source}) ${guard.threshold} over ${guard.window} triggers rollback.`, tags: [...tags, "monitoring"] });
  return out.slice(0, 6);
}

const LEVEL = { low: 1, medium: 2, high: 3 } as const;
const score = (r: ReleasePlan["riskAssessment"]["risks"][number]) => LEVEL[r.likelihood] * LEVEL[r.impact];

export const agent: AgentDefinition<ReleasePlan> = {
  role: "devops",
  title: "DevOps & QA Lead",
  description:
    "Verifies each change set with recorded Playwright E2E tests in the sandbox, deploys previews, reports QA results on PRs and, in release runs, plans a CEO-approved production promotion with risk assessment, go/no-go, rollback and monitoring.",
  artifactType: "release_plan",
  dependsOn: ["cpo", "cdo", "cto", "dev"],
  requires: [],
  approval: { type: "release", required: true },
  schema: ReleasePlanSchema,
  schemaName: "release_plan",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "e2e_coverage_of_acceptance_criteria",
        description:
          "Every PRD 'must' requirement with a UI is exercised by at least one E2E spec whose assertions map to its Given/When/Then acceptance criteria and the design's screens, states and exact copy; the specs also exercise what the change sets actually changed, including the key empty/error state. Gaps (e.g. UI not yet built) are called out honestly.",
        weight: 3,
        blocking: true,
      },
      {
        id: "evidence_based_go_no_go",
        description:
          "No invented results: criteria are null until evidenced, any true/false cites an exact id present in the change log or change sets, 'go' only with complete evidence, conditions are concrete and checkable; PR numbers, shas and deployment ids are copied from context, never made up.",
        weight: 2.5,
        blocking: true,
      },
      {
        id: "rollback_readiness",
        description:
          "Rollback triggers are quantified with windows, steps are exact (instant rollback to the previous production deployment, flag off, migration rollback only when safe), data written after release is addressed, time-to-restore and verification are stated, and the decision owner is clear.",
        weight: 2,
        blocking: true,
      },
      {
        id: "test_quality",
        description:
          "Specs are complete and runnable offline: @playwright/test imports, relative URLs, role/label/text locators, web-first assertions on user-visible outcomes, no sleeps or CSS-class selectors, independent tests, deterministic data strategy; startCommand/appUrl fit the sandbox.",
        weight: 2,
        blocking: false,
      },
      {
        id: "risk_assessment_depth",
        description:
          "Blast radius is concrete; every migration has run order, locking risk and rollback; flags have kill switches; risks are specific to these change sets with detection, mitigation and contingency; overall risk is calibrated.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "monitoring_and_alerting",
        description:
          "A defined watch window with signals tied to the product's NFRs (latency budgets, error rates, business guardrails), each with source, threshold, window, severity and action, and at least one automatic rollback signal.",
        weight: 1,
        blocking: false,
      },
      {
        id: "environment_hygiene",
        description:
          "Preview/staging/production have clear purposes and config differences, no real PII outside production, secrets referenced by name only, previews never from production branches, production changes only through CEO-approved promotion.",
        weight: 1,
        blocking: false,
      },
      {
        id: "communication_quality",
        description:
          "User-facing release notes are plain, accurate and free of internal ids or overclaiming; known issues and customer impact are honest; internal notes tell the team how to verify, watch and roll back.",
        weight: 1,
        blocking: false,
      },
    ],
  },
  // Release planning relies on the change sets, the change log and upstream artifacts; live web research adds no evidence.
  webResearch: () => null,
  memoryQuery: (ctx) =>
    [
      "release deployment rollback e2e playwright flaky tests incidents monitoring",
      releaseMode(ctx),
      ctx.product.profile.technical?.preferredStack.join(" ") ?? "",
      ctx.devChanges.map((a) => (a.output as LooseDevOutput)?.workItemId ?? "").join(" "),
    ]
      .filter(Boolean)
      .join(" | "),
  taskBrief,
  validate: validateReleasePlan,
  summarize,
  render: renderReleasePlan,
  insights,
  mock: devopsMock,
  actions: devopsActions,
};
