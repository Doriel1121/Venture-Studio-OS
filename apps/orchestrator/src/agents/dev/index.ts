import { blueprintTaskLine } from "../blueprint.js";
import { readUpstream, revisionBriefLine } from "../contracts.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { devActions } from "./actions.js";
import { devMock } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderDev } from "./render.js";
import { DevOutputSchema, type DevOutput } from "./schema.js";
import { normalizeDev, validateDev } from "./validate.js";

function taskBrief(ctx: AgentContext): string {
  const wi = ctx.workItem;
  const arch = readUpstream(ctx, "cto");
  const design = readUpstream(ctx, "cdo");
  const prd = readUpstream(ctx, "cpo");
  const lines: string[] = [`Run goal: ${ctx.run.goal}`];

  if (wi) {
    const position = arch ? arch.workItems.findIndex((w) => w.id === wi.id) : -1;
    lines.push(
      `Implement work item '${wi.id}' ("${wi.title}", type ${wi.type}, complexity ${wi.complexity}, risk ${wi.risk})` +
        (position >= 0 && arch ? ` — item ${position + 1} of ${arch.workItems.length} in the CTO's queue.` : ".") +
        " Its full definition is in <work_item>.",
      `It has ${wi.acceptanceCriteria.length} acceptance criteria, numbered 1..${wi.acceptanceCriteria.length} in order. Produce exactly one acceptanceCriteriaCoverage entry per criterion, quoting it verbatim, each proven by named test cases whose criterionNumbers include it.`,
      `Set workItemId to '${wi.id}' and the branch to '${wi.type === "chore" ? "chore" : "feat"}/${wi.id}'.`,
    );
    if (wi.components.length) lines.push(`Touch (and tag files with) every work item component: ${wi.components.join(", ")}. Do not introduce components outside the architecture.`);
    if (wi.requirementIds.length) lines.push(`Trace to PRD requirements: ${wi.requirementIds.join(", ")}.`);
    if (wi.dependsOn.length) {
      lines.push(
        `This item builds on ${wi.dependsOn.join(", ")}. Assume their code exists as the architecture describes; import from it rather than re-implementing it, and record any interface you rely on in assumptions.`,
      );
    } else {
      lines.push("This item has no dependencies: it may scaffold any package/config it needs, but nothing beyond its own scope.");
    }
  } else {
    lines.push(
      "No <work_item> was supplied. Implement the first work item of the architecture's queue in <upstream_artifacts> (the CTO artifact); if there is none, implement the core data model the architecture implies, and record the missing work item in upstreamIssues.",
    );
  }

  lines.push(
    arch
      ? "Conform to the CTO architecture in <upstream_artifacts>: its stack, component boundaries, data model, API conventions and NFRs. Use its component ids."
      : "No CTO architecture is available; follow the <product> technical profile (preferred stack and constraints) and flag the gap in upstreamIssues.",
  );
  if (design && wi && (wi.type === "ui" || wi.type === "feature")) {
    lines.push("Implement the relevant screens/components from the CDO design exactly (states, empty/error/loading, accessibility) and list their ids in traceability.designRefIds.");
  }
  if (prd) lines.push("Honour the PRD's non-functional requirements (latency, privacy, compliance) for the requirements you implement.");
  lines.push(
    "Hard constraints from <product> (e.g. latency budgets, no client-side flicker, GDPR/CCPA) apply to this code; state how you meet them in performanceConsiderations and securityConsiderations.",
    "Deliver COMPLETE file contents for every created/modified file and every test — no placeholders, no elisions. Include the verification commands, migration + rollback (if schema changes), env vars (secrets without defaults), rollout plan, follow-ups and a Conventional Commits pull request.",
    "Assertions are expect/assert, a k6 check(), or a k6 thresholds block. Name each test case with the exact it()/test() title or check() label in that file.",
  );
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  const revisionLine = revisionBriefLine(ctx, "dev");
  if (revisionLine) lines.push(revisionLine);
  if (ctx.ceoFeedback.length) lines.push("The CEO rejected a previous PR for this stage: address every point in <ceo_feedback>.");
  if (ctx.previousAttempt) lines.push("Revise the change set in <previous_attempt>: fix every reviewer issue, keep the code that was already correct.");
  const blueprint = blueprintTaskLine("dev", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n");
}

function summarize(o: DevOutput) {
  const cases = o.tests.reduce((s, t) => s + t.cases.length, 0);
  return {
    title: o.pullRequest.title,
    summary:
      `${o.summary} ` +
      `The PR (${o.pullRequest.branch}) changes ${o.files.length} files plus ${o.tests.length} test files with ${cases} test cases covering ` +
      `${o.acceptanceCriteriaCoverage.length} acceptance criteria.`,
    highlights: [
      `Work item ${o.workItemId}: ${o.acceptanceCriteriaCoverage.length}/${o.acceptanceCriteriaCoverage.length} acceptance criteria mapped to tests`,
      `${o.files.filter((f) => f.action === "create").length} created, ${o.files.filter((f) => f.action === "modify").length} modified, ${o.files.filter((f) => f.action === "delete").length} deleted files`,
      `${o.tests.length} test files (${[...new Set(o.tests.map((t) => t.type))].join(", ")}), ${cases} cases`,
      o.migrations.length
        ? `${o.migrations.length} migration(s), ${o.migrations.every((m) => m.reversible) ? "all reversible" : "NOT all reversible"}`
        : "No database migrations",
      o.breakingChanges.length ? `${o.breakingChanges.length} breaking change(s)` : "No breaking changes",
      `${o.securityConsiderations.length} security mitigations; ${o.followUps.length} follow-ups recorded`,
    ],
  };
}

function insights(o: DevOutput): InsightCandidate[] {
  const tags = ["dev", o.workItemId];
  const out: InsightCandidate[] = [
    {
      kind: "fact",
      content: `Work item ${o.workItemId} was implemented as PR "${o.pullRequest.title}" on ${o.pullRequest.branch}, touching ${o.files.map((f) => f.path).slice(0, 6).join(", ")}${o.files.length > 6 ? ", …" : ""}.`,
      tags: [...tags, "codebase"],
    },
    { kind: "strategy", content: `Implementation approach for ${o.workItemId}: ${o.approach.chosen}`, tags: [...tags, "architecture"] },
  ];
  const testTypes = [...new Set(o.tests.map((t) => `${t.type} (${t.framework})`))];
  out.push({ kind: "fact", content: `Test setup used for ${o.workItemId}: ${testTypes.join(", ")}; run with: ${o.commands.filter((c) => c.purpose === "test").map((c) => c.command).join(" ; ")}.`, tags: [...tags, "testing"] });
  if (o.configuration.length) {
    out.push({
      kind: "fact",
      content: `Env vars introduced by ${o.workItemId}: ${o.configuration.map((e) => `${e.name}${e.secret ? " (secret)" : ""}${e.defaultValue !== null ? ` default ${e.defaultValue}` : ""}`).join(", ")}.`,
      tags: [...tags, "configuration"],
    });
  }
  if (o.dependencies.length) {
    out.push({ kind: "fact", content: `Dependencies added by ${o.workItemId}: ${o.dependencies.map((d) => `${d.name}@${d.versionRange} (${d.scope})`).join(", ")}.`, tags: [...tags, "dependencies"] });
  }
  const debt = o.followUps.filter((f) => f.priority === "p0" || f.priority === "p1");
  if (debt.length) {
    out.push({ kind: "insight", content: `Open high-priority follow-ups from ${o.workItemId}: ${debt.map((f) => `${f.title} (${f.priority})`).join("; ")}.`, tags: [...tags, "tech-debt"] });
  }
  for (const u of o.upstreamIssues.slice(0, 2)) {
    out.push({ kind: "insight", content: `Upstream ${u.role} issue at ${u.reference}: ${u.issue} Resolution: ${u.resolution}`, tags: [...tags, "upstream", u.role] });
  }
  return out.slice(0, 8);
}

export const agent: AgentDefinition<DevOutput> = {
  role: "dev",
  title: "Senior Software Engineer",
  description:
    "Implements one CTO work item at a time as a complete, tested, reviewable change set (full file contents, tests mapped to acceptance criteria, migrations with rollback, config, rollout) packaged as a Conventional Commits pull request for CEO approval.",
  artifactType: "code_change",
  dependsOn: ["analyst", "cpo", "cdo", "cto"],
  requires: ["cto"],
  approval: { type: "pull_request", required: true },
  schema: DevOutputSchema,
  schemaName: "code_change",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "correctness_against_acceptance_criteria",
        description:
          "Every acceptance criterion of the work item is fully implemented and the coverage table truthfully maps it to code and to test cases that actually exercise it. The code would compile and behave correctly as written: imports resolve, library APIs are used correctly, the ORM schema matches the SQL migration, edge cases are handled.",
        weight: 3,
        blocking: true,
      },
      {
        id: "test_quality",
        description:
          "Tests are complete, runnable and meaningful: right level of the pyramid (unit for pure logic, integration against a real engine for data access), happy path plus boundaries, negative, tenant-isolation, idempotency and concurrency cases where relevant; deterministic and isolated; assertions would fail on a regression of each criterion. Case names match the test titles. Test files live in tests[] (k6 check() and thresholds count as assertions) and that is the copy that gets written.",
        weight: 2.5,
        blocking: true,
      },
      {
        id: "security",
        description:
          "No secrets anywhere (secret env vars have no defaults); all external input validated at the boundary; parameterized queries only; every data access scoped by tenant/project and authorization assumptions explicit; no PII in logs or identifiers; threats and mitigations are specific to this code.",
        weight: 2,
        blocking: true,
      },
      {
        id: "completeness",
        description:
          "Every created/modified file has its entire final content with no placeholders, elisions or pseudo-code; referenced migrations, rollback files, configs and helper modules are all included; commands, env vars, rollout and follow-ups are filled in. Production files are files[]; test files are tests[]. A test present in tests[] is not missing.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "architecture_conformance",
        description:
          "The change stays within the work item's scope and the CTO architecture: uses the prescribed stack and component boundaries, correct component/requirement ids, no speculative abstractions or new services; deviations or upstream problems are called out in upstreamIssues, not silently made.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "code_quality_and_idioms",
        description:
          "Idiomatic strict TypeScript: clear names, small focused functions, explicit types on exports, typed domain errors with stable codes, no any or unsafe assertions on untrusted data, invariants enforced in both domain logic and database constraints, no duplication. A staff engineer would approve with at most nits.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "operability",
        description:
          "Configuration validated at startup with safe errors; timeouts on I/O; structured logs/metrics with stable names and non-sensitive fields on meaningful events; migrations safe for zero-downtime deploys with a tested rollback; rollout plan with flag/dark-launch, verification signals and a concrete rollback.",
        weight: 1,
        blocking: false,
      },
      {
        id: "pr_quality",
        description:
          "The pull request is ready to review: branch '<type>/<work-item-id>', Conventional Commits title and logical commits, body with Summary / Changes / Testing / Risks / Checklist that is accurate to the diff, honest risks, breaking changes and follow-ups, sensible reviewer roles and labels.",
        weight: 1,
        blocking: false,
      },
    ],
  },
  // Implementation relies on upstream artifacts and the model's engineering knowledge; live web evidence adds cost without value here.
  webResearch: () => null,
  memoryQuery: (ctx) => {
    const wi = ctx.workItem;
    const parts = [
      "implementation lessons code review mistakes tests",
      ctx.product.profile.technical?.preferredStack.join(" ") ?? "",
      wi ? `${wi.type} ${wi.title} ${wi.components.join(" ")}` : "data model schema migration",
    ];
    return parts.filter(Boolean).join(" | ");
  },
  taskBrief,
  normalize: normalizeDev,
  validate: validateDev,
  summarize,
  render: renderDev,
  insights,
  mock: devMock,
  actions: devActions,
};
