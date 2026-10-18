import { blueprintTaskLine } from "../blueprint.js";
import { topoSort } from "../common.js";
import { readUpstream, revisionBriefLine } from "../contracts.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { mockArchitecture } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderArchitecture } from "./render.js";
import { ArchitectureOutputSchema, type ArchitectureOutput } from "./schema.js";
import { normalizeArchitecture, validateArchitecture } from "./validate.js";

function taskBrief(ctx: AgentContext): string {
  const prd = readUpstream(ctx, "cpo");
  const design = readUpstream(ctx, "cdo");
  const tech = ctx.product.profile.technical;
  const lines: string[] = [
    `Design the production architecture and the ordered implementation plan for ${ctx.product.name}.`,
    `Run goal: ${ctx.run.goal}`,
  ];
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  const revisionLine = revisionBriefLine(ctx, "cto");
  if (revisionLine) lines.push(revisionLine);

  if (prd) {
    const musts = prd.requirements.filter((r) => r.priority === "must").map((r) => r.id);
    lines.push(
      `PRD (cpo, in <upstream_artifacts>): ${prd.requirements.length} requirements, ${musts.length} must-have (${musts.join(", ") || "none"}). ` +
        "Every must requirement must be implemented by at least one work item; reference requirement ids exactly and do not build 'wont' items. " +
        "Turn every PRD NFR and success metric that has a technical dimension into a qualityAttribute with a numeric target.",
    );
  } else {
    lines.push("No PRD is available through the contract. Derive drivers from <product> and record the gap in upstreamConcerns and openQuestions.");
  }
  if (design) {
    lines.push(
      `Design spec (cdo): ${design.screens.length} screens (${design.screens.map((s) => s.id).join(", ")}). ` +
        "Map every screen in designCoverage to the architecture components and APIs that serve it; design component ids from this spec are also valid there. Set designScreenIds on UI components. Risk relatedIds may cite PRD requirement and NFR ids.",
    );
  } else {
    lines.push("No design spec is available; leave designCoverage empty and derive UI needs from the PRD user stories.");
  }
  if (tech?.constraints.length) {
    lines.push(`Hard technical constraints from <product> to encode as constraints[] and drivers: ${tech.constraints.join(" | ")}.`);
  }
  if (ctx.product.profile.compliance.length) {
    lines.push(`Compliance regimes to map to concrete controls: ${ctx.product.profile.compliance.join(", ")}.`);
  }
  lines.push(
    `Budget: size launch cost against the monthly budget in <budget> (currently $${ctx.product.budget.monthlyBudgetUsd}/month) and show 10x cost; ` +
      "totals must equal the sum of line items.",
    `The Dev agent may implement only the first ${ctx.run.options.maxDevWorkItems} work item(s) in this run, so order the queue so the first items ` +
      "form a demonstrable foundation (data model -> core API -> hot path) and every dependsOn id appears earlier in the list.",
    "Use <research_evidence> for vendor limits/prices only when cited there; otherwise mark cost lines and ADR evidence as assumptions.",
  );
  if (ctx.previousAttempt) lines.push("A previous attempt was rejected: fix every issue in <previous_attempt> while keeping what was good.");
  if (ctx.ceoFeedback.length) lines.push("Address every point in <ceo_feedback> explicitly.");
  const blueprint = blueprintTaskLine("cto", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n\n");
}

export const agent: AgentDefinition<ArchitectureOutput> = {
  role: "cto",
  title: "Chief Technology Officer",
  description:
    "Turns the PRD and design into a production architecture (drivers, ADRs, components, data model, APIs, flows, security, " +
    "observability, capacity, reliability, cost, testing) and a dependency-ordered queue of PR-sized work items for the Dev agent.",
  artifactType: "architecture",
  dependsOn: ["analyst", "cpo", "cdo"],
  requires: ["cpo"],
  approval: { type: "architecture", required: true },
  schema: ArchitectureOutputSchema,
  schemaName: "architecture",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "requirements_traceability",
        description:
          "Every PRD must requirement is implemented by >= 1 work item and served by named components/APIs; every NFR and product constraint " +
          "appears as a quality attribute or constraint with a numeric target; every design screen maps to components and APIs; no invented ids; " +
          "conflicts with upstream are raised in upstreamConcerns rather than silently changed.",
        weight: 3,
        blocking: true,
      },
      {
        id: "security_and_privacy",
        description:
          "STRIDE threat model covers all six categories against specific components with concrete mitigations; authN/authZ and tenant isolation " +
          "are enforceable (e.g. RLS, scoped tokens); PII is minimised and pseudonymised early; retention/erasure and each listed compliance regime " +
          "map to controls; supply-chain and AI/LLM risks (prompt injection, generated code) have explicit controls; no auto-merge of generated code.",
        weight: 2.5,
        blocking: true,
      },
      {
        id: "work_breakdown_quality",
        description:
          "Work items are vertical, PR-sized (no xl), listed in valid dependency order with no cycles; each has precise implementation detail, " +
          "3-6 verifiable acceptance criteria with numbers, correct component and requirement ids, and a test strategy; the first items form an " +
          "end-to-end foundation a Dev agent can build without guessing.",
        weight: 2.5,
        blocking: true,
      },
      {
        id: "scalability_and_performance_evidence",
        description:
          "Capacity plan states numbered assumptions and derives launch and 10x load with explicit arithmetic; hot-path latency budgets are broken " +
          "down per step and sum within the constraint; the first bottleneck and its trigger threshold are identified; load tests verify the targets.",
        weight: 2,
        blocking: false,
      },
      {
        id: "operability",
        description:
          "SLOs with precise SLIs, numeric targets and error-budget policies; burn-rate alerts with thresholds, severity and runbooks for every SLO; " +
          "structured logs/traces/metrics; failure modes with automatic fallbacks (hot path fails open); RPO/RTO with a tested backup strategy; " +
          "environments, IaC and CI/CD with blocking gates and safe rollout/rollback.",
        weight: 2,
        blocking: false,
      },
      {
        id: "decision_quality",
        description:
          "ADRs cover every one-way door and contested choice, each with >= 2 genuinely viable alternatives (pros and cons), honest negative " +
          "consequences, reversibility and a measurable revisit trigger; tech choices name versions, licenses and rejected alternatives.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "data_model_rigor",
        description:
          "Entities have typed fields, nullability, constraints, PII flags, indexes tied to named queries, relationships with onDelete behaviour, " +
          "tenant scoping, retention and 10x row counts; single-writer ownership per entity; APIs have typed request/response fields, error codes, " +
          "idempotency and rate limits; event consumers are idempotent.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "simplicity_and_cost_discipline",
        description:
          "The simplest architecture that meets the drivers: few deployables, one language where possible, managed services, no speculative " +
          "infrastructure; cost line items per vendor at launch and 10x reconcile to totals, fit the budget, flag unverified prices as assumptions, " +
          "and include spend guardrails (especially LLM quotas); deliberate technical debt has payoff triggers.",
        weight: 1.5,
        blocking: false,
      },
    ],
  },
  webResearch: (ctx) => {
    const stack = ctx.product.profile.technical?.preferredStack.join(", ") || "modern TypeScript SaaS stack";
    return {
      query:
        `${ctx.product.profile.category ?? ctx.product.name} architecture: current limits, pricing and latency characteristics of ${stack}; ` +
        `edge KV/config propagation, queue pricing, managed Postgres pricing, GitHub App rate limits, LLM API pricing`,
      focus:
        "Official vendor documentation and pricing pages for platform limits, prices and SLAs that affect architecture choices and cost; " +
        "engineering write-ups on edge experimentation and sequential testing. Prefer primary sources dated within the last 12 months.",
    };
  },
  memoryQuery: (ctx) => {
    const tech = ctx.product.profile.technical;
    return [
      `architecture decisions for ${ctx.product.name}`,
      ctx.product.profile.category ?? "",
      tech?.preferredStack.join(" ") ?? "",
      tech?.constraints.join(" ") ?? "",
      "tech stack scalability security cost work breakdown lessons",
    ]
      .filter(Boolean)
      .join(" | ");
  },
  taskBrief,
  normalize: normalizeArchitecture,
  validate: validateArchitecture,
  summarize: (o) => {
    const must = o.qualityAttributes.filter((q) => q.priority === "critical").map((q) => `${q.metric}: ${q.target} ${q.unit}`);
    return {
      title: `Architecture: ${o.architectureStyle.style.replace(/_/g, " ")}, ${o.components.length} components, ${o.workItems.length} work items`,
      summary: o.executiveSummary,
      highlights: [
        `${o.decisions.length} ADRs; ${o.components.length} components; ${o.apis.length} APIs/events; ${o.dataModel.entities.length} entities`,
        `Cost: $${Math.round(o.costEstimate.totalMonthlyUsdLaunch)}/mo at launch, $${Math.round(o.costEstimate.totalMonthlyUsdAt10x)}/mo at 10x`,
        ...must.slice(0, 3).map((m) => `Critical driver — ${m}`),
        `First work items: ${topoSort(o.workItems).slice(0, 3).map((w) => w.id).join(" -> ")}`,
        `${o.security.threatModel.length} STRIDE threats; ${o.observability.slos.length} SLOs; ${o.risks.length} risks`,
      ],
    };
  },
  render: renderArchitecture,
  insights: (o) => {
    const out: InsightCandidate[] = [];
    out.push({
      kind: "strategy",
      content: `Architecture style: ${o.architectureStyle.style.replace(/_/g, " ")} with components ${o.components.map((c) => c.id).join(", ")}. ${o.architectureStyle.rationale}`.slice(0, 600),
      tags: ["architecture", "components"],
    });
    for (const d of o.decisions.filter((x) => x.status === "accepted" && x.reversibility === "one_way_door").slice(0, 2)) {
      out.push({ kind: "fact", content: `${d.id}: ${d.decision} Revisit when: ${d.revisitTrigger}`.slice(0, 500), tags: ["architecture", "adr"] });
    }
    const stack = o.techStack.map((t) => `${t.layer}=${t.choice}`).join("; ");
    out.push({ kind: "fact", content: `Tech stack: ${stack}`.slice(0, 600), tags: ["architecture", "tech-stack"] });
    const critical = o.qualityAttributes.filter((q) => q.priority === "critical");
    if (critical.length) {
      out.push({
        kind: "fact",
        content: `Critical quality targets: ${critical.map((q) => `${q.id} ${q.target} ${q.unit}`).join("; ")}`,
        tags: ["architecture", "nfr", "slo"],
      });
    }
    out.push({
      kind: "insight",
      content: `Infra cost estimate $${Math.round(o.costEstimate.totalMonthlyUsdLaunch)}/mo at launch and $${Math.round(o.costEstimate.totalMonthlyUsdAt10x)}/mo at 10x; largest line: ${[...o.costEstimate.lineItems].sort((a, b) => b.monthlyUsdAt10x - a.monthlyUsdAt10x)[0]?.item ?? "n/a"}.`,
      tags: ["architecture", "cost"],
    });
    for (const d of o.technicalDebt.slice(0, 2)) {
      out.push({ kind: "insight", content: `Deliberate tech debt ${d.id}: ${d.item}. Pay down when ${d.payoffTrigger}.`, tags: ["architecture", "tech-debt"] });
    }
    return out.slice(0, 8);
  },
  producesWorkItems: (o) => topoSort(o.workItems),
  mock: mockArchitecture,
};
