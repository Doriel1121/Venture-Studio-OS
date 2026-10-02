import { blueprintTaskLine } from "../blueprint.js";
import { readUpstream, revisionBriefLine } from "../contracts.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { mockPrd } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderPrd } from "./render.js";
import { PrdSchema, type PrdOutput } from "./schema.js";
import { normalizePrd, validatePrd } from "./validate.js";

export type { PrdOutput } from "./schema.js";

function taskBrief(ctx: AgentContext): string {
  const research = readUpstream(ctx, "researcher");
  const prior = ctx.upstream.cpo;
  const lines: string[] = [
    `Write the Product Requirements Document for ${ctx.product.name} for this run.`,
    `Run goal: ${ctx.run.goal}`,
  ];
  if (ctx.run.options.instructions) lines.push(`CEO instructions for this run (binding): ${ctx.run.options.instructions}`);
  const revisionLine = revisionBriefLine(ctx, "cpo");
  if (revisionLine) lines.push(revisionLine);

  if (research) {
    lines.push(
      `Research is available in <upstream_artifacts> (${research.personas.length} personas, ${research.painPoints.length} pain points, ${research.competitors.length} competitors).`,
      `Reuse its ids exactly — personas: ${research.personas.map((p) => p.id).join(", ") || "none"}; pain points: ${research.painPoints.map((p) => `${p.id} (severity ${p.severity})`).join(", ") || "none"}; competitors: ${research.competitors.map((c) => c.id).join(", ") || "none"}.`,
      "Every requirement must link the pain point ids it addresses; the highest-severity pain points must be addressed by must requirements or explicitly deferred in nonGoals with a reason.",
      "Set inputBasis.researchAvailable=true.",
    );
  } else {
    lines.push(
      "No research artifact is available. Work from <product> (personas, JTBD, profile hypotheses) and <research_evidence> if present.",
      "Set inputBasis.researchAvailable=false, use the product profile's persona ids, leave painPointIds empty, mark unsupported evidence as assumptions, cap RICE confidence at 0.5 and add assumptions that research must validate.",
    );
  }
  if (prior && prior.origin === "product") {
    lines.push(
      `An approved PRD (v${prior.version}) already exists in <upstream_artifacts>. Evolve it: keep existing ids stable, bump the version, and explain scope changes in prioritizationRationale.`,
    );
  }
  lines.push(
    "Honour every hard constraint in the product profile's technical and compliance sections as NFRs at the same or stricter thresholds.",
    "Define exactly one north_star metric, at least one guardrail and one counter metric; every metric must be fed by an analytics event you define.",
    "Cover every must requirement with a user story, at least 2 Given/When/Then criteria and a release phase. Compute RICE scores exactly.",
    "Use <metrics> for baselines where available; otherwise set baseline=null and state how it is established.",
    "Only cite URLs present in <research_evidence> or the research artifact.",
  );
  if (ctx.ceoFeedback.length) lines.push("Address every point in <ceo_feedback> explicitly.");
  if (ctx.previousAttempt) lines.push("Revise <previous_attempt>: fix every reviewer issue, keep ids and good content stable.");
  const blueprint = blueprintTaskLine("cpo", ctx.blueprint);
  if (blueprint) lines.push(blueprint);
  return lines.join("\n");
}

export const agent: AgentDefinition<PrdOutput> = {
  role: "cpo",
  title: "Chief Product Officer",
  description:
    "Turns research into a decision-ready PRD: evidence-backed problem, goals and non-goals, positioning, metric hierarchy, MoSCoW + RICE-prioritised requirements with Given/When/Then criteria, stories, flows, NFRs, analytics plan, phased release, pricing hypothesis, risks and assumptions.",
  artifactType: "prd",
  dependsOn: ["analyst", "researcher"],
  requires: [],
  approval: { type: "prd", required: true },
  schema: PrdSchema,
  schemaName: "product_requirements_document",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "problem_clarity_and_evidence",
        description:
          "Solution-free problem statement in the user's terms, linked to research pain point ids and personas, backed by cited evidence (only provided URLs) or clearly labelled assumptions, with a quantified cost of the status quo and a credible why-now.",
        weight: 1.5,
        blocking: true,
      },
      {
        id: "requirement_testability",
        description:
          "Every requirement is a user-facing capability with Given/When/Then acceptance criteria that use concrete thresholds and observable outcomes (no adjectives), cover failure and edge cases, and could be converted into tests without interpretation. Must requirements have at least 2 criteria.",
        weight: 1.5,
        blocking: true,
      },
      {
        id: "measurable_success",
        description:
          "Metric hierarchy with one north star reflecting customer value, driver metrics, guardrails and a counter metric; each has a precise definition, formula, baseline or baseline plan, numeric target, unit, timeframe, source and instrumentation events that exist in the analytics plan.",
        weight: 1.25,
        blocking: false,
      },
      {
        id: "scope_discipline",
        description:
          "Honest MoSCoW (not everything is must; musts are genuinely required for viability), explicit non-goals with rationale and revisit triggers, and a small, complete first release phased to de-risk the riskiest assumptions first.",
        weight: 1,
        blocking: false,
      },
      {
        id: "traceability",
        description:
          "Unbroken chain research pain point -> requirement -> user story/flow -> release phase -> metric/event, using upstream ids verbatim; no dangling or invented ids; disagreements with research are called out, not silently overridden.",
        weight: 1.25,
        blocking: true,
      },
      {
        id: "nfr_completeness",
        description:
          "NFRs cover performance SLOs with percentiles and load, availability/fail-open, security (least privilege, secrets), privacy/compliance (GDPR/CCPA, PII minimisation, retention), accessibility (WCAG 2.2 AA) and scalability numbers, each with a measurable threshold and verification method, and honour every hard constraint from the product profile.",
        weight: 1,
        blocking: false,
      },
      {
        id: "prioritization_rigor",
        description:
          "RICE inputs are plausible, in one reach unit, confidence reflects evidence strength, scores are computed correctly, and the prioritisation rationale explains how RICE, dependencies, differentiation and risk produced the scope and phase order, including deliberate deviations.",
        weight: 0.75,
        blocking: false,
      },
      {
        id: "consumability_for_cto_and_cdo",
        description:
          "The CDO can design directly from the flows and edge cases and the CTO can architect from the constraints, integrations, dependencies and data needs without clarifying questions; risks, assumptions and open questions have owners and deadlines; pricing hypothesis is actionable and labelled with its confidence.",
        weight: 1,
        blocking: false,
      },
    ],
  },
  webResearch: (ctx) => {
    const p = ctx.product;
    const competitors = p.profile.knownCompetitors.map((c) => c.name).slice(0, 5).join(", ");
    if (!ctx.upstream.researcher) {
      return {
        query: `${p.name} ${p.profile.category ?? "SaaS"}: user pain points, must-have features and pricing of ${competitors || "leading competitors"}`,
        focus:
          "No research artifact exists. Find evidence of target-user pain points, table-stakes features buyers expect, and competitor pricing/packaging (value metrics, tier prices, limits) to ground PRD requirements and the pricing hypothesis.",
      };
    }
    return {
      query: `${p.profile.category ?? p.name} pricing, packaging and table-stakes features: ${competitors || "leading competitors"}`,
      focus:
        "Competitor pricing pages (value metric, tier prices, free-tier limits), table-stakes capabilities buyers expect in the category, and published performance/compliance expectations, to inform MoSCoW, NFR thresholds and the pricing hypothesis.",
    };
  },
  memoryQuery: (ctx) =>
    `PRD requirements prioritization success metrics pricing for ${ctx.product.name} (${ctx.product.profile.category ?? "SaaS"}); lessons on acceptance criteria, scope, non-goals and metrics`,
  taskBrief,
  normalize: normalizePrd,
  validate: validatePrd,
  summarize: (o) => {
    const count = (p: string) => o.requirements.filter((r) => r.priority === p).length;
    const ns = o.successMetrics.find((m) => m.type === "north_star");
    return {
      title: `${o.title} (v${o.version})`,
      summary:
        `${o.problem.statement} ` +
        `The PRD defines ${o.requirements.length} requirements (${count("must")} must, ${count("should")} should, ${count("could")} could, ${count("wont")} won't) across ${o.releasePhases.length} release phases for ${o.targetPersonaIds.join(", ")}. ` +
        (ns ? `North star: ${ns.name}, target ${ns.target} ${ns.unit} (${ns.timeframe}).` : ""),
      highlights: [
        ...o.releasePhases.map((p) => `${p.name}: ${p.requirementIds.join(", ") || "hardening only"}${p.targetDate ? ` by ${p.targetDate}` : ""}`),
        ...o.successMetrics.filter((m) => m.type === "guardrail").map((m) => `Guardrail: ${m.name} ${m.direction.replace("_", " ")} ${m.target} ${m.unit}`),
        `Pricing hypothesis: ${o.pricingHypothesis.model} (confidence ${o.pricingHypothesis.confidence})`,
        `${o.risks.filter((r) => r.impact === "high").length} high-impact risks, ${o.openQuestions.filter((q) => q.blocking).length} blocking open questions`,
      ],
    };
  },
  render: renderPrd,
  insights: (o) => {
    const ns = o.successMetrics.find((m) => m.type === "north_star");
    const musts = o.requirements.filter((r) => r.priority === "must");
    const out: InsightCandidate[] = [];
    if (ns) {
      out.push({
        kind: "strategy",
        content: `North-star metric: ${ns.name} — ${ns.definition} Target ${ns.target} ${ns.unit} (${ns.timeframe}).`,
        tags: ["prd", "metrics", "north-star"],
      });
    }
    out.push({
      kind: "strategy",
      content: `MVP must-have scope: ${musts.map((r) => `${r.id} (${r.title})`).join("; ")}.`,
      tags: ["prd", "scope", "mvp"],
    });
    if (o.nonGoals.length) {
      out.push({
        kind: "strategy",
        content: `Explicit non-goals for the current release: ${o.nonGoals.map((n) => n.description.replace(/\.$/, "")).join("; ")}.`,
        tags: ["prd", "scope", "non-goals"],
      });
    }
    out.push({
      kind: "insight",
      content: `Positioning: for ${o.positioning.forTarget} who ${o.positioning.who}; unlike ${o.positioning.unlike}, ${o.positioning.productName} ${o.positioning.ourProduct}.`,
      tags: ["prd", "positioning"],
    });
    const hardNfrs = o.nonFunctionalRequirements.filter((n) => n.priority === "must" && (n.category === "performance" || n.category === "availability"));
    if (hardNfrs.length) {
      out.push({
        kind: "fact",
        content: `Hard product constraints: ${hardNfrs.map((n) => `${n.title}: ${n.threshold}`).join("; ")}.`,
        tags: ["prd", "nfr", "constraints"],
      });
    }
    out.push({
      kind: "insight",
      content: `Pricing hypothesis (${o.pricingHypothesis.confidence} confidence): ${o.pricingHypothesis.model}; value metric ${o.pricingHypothesis.valueMetric.split(" — ")[0]}; tiers ${o.pricingHypothesis.tiers.map((t) => `${t.name} ${t.priceMonthlyUsd === null ? "custom" : `$${t.priceMonthlyUsd}`}`).join(", ")}.`,
      tags: ["prd", "pricing", "hypothesis"],
    });
    const riskiest = o.assumptions.filter((a) => a.confidence === "low").slice(0, 2);
    if (riskiest.length) {
      out.push({
        kind: "insight",
        content: `Riskiest unvalidated assumptions: ${riskiest.map((a) => `${a.statement} (validate by ${a.validateBy} via ${a.validationMethod})`).join("; ")}.`,
        tags: ["prd", "assumptions", "risk"],
      });
    }
    return out.slice(0, 8);
  },
  mock: mockPrd,
};
