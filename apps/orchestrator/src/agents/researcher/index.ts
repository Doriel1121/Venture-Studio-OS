import { blueprintTaskLine } from "../blueprint.js";
import type { AgentDefinition, InsightCandidate } from "../types.js";
import { mockResearch } from "./mock.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { renderResearch } from "./render.js";
import { ResearchOutputSchema, type ResearchOutput } from "./schema.js";
import { normalizeResearch, validateResearch } from "./validate.js";

export const agent: AgentDefinition<ResearchOutput> = {
  role: "researcher",
  title: "Market & UX Researcher",
  description:
    "Validates the market with live web evidence: sizes TAM/SAM/SOM, tears down competitors and pricing, defines evidence-backed personas, pain points and jobs to be done, and recommends go / pivot / no-go with a validation plan.",
  artifactType: "research_report",
  dependsOn: [],
  requires: [],
  approval: null,
  schema: ResearchOutputSchema,
  schemaName: "research_report",
  systemPrompt: SYSTEM_PROMPT,

  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "evidence_integrity",
        description:
          "Every non-assumption evidence item cites a URL from the provided research sources with a faithful quote; no invented statistics, quotes, customer names or URLs; estimates and inferences are explicitly marked as assumptions with non-high confidence; confidence levels match evidence strength.",
        weight: 3,
        blocking: true,
      },
      {
        id: "pain_point_depth",
        description:
          "Pain points are written in the user's terms with the causal mechanism, the current workaround and its cost; severity and frequency are scored separately and discriminate (not all 5s); each links to the right personas and at least one evidence item; ordered by severity × frequency.",
        weight: 2,
        blocking: true,
      },
      {
        id: "competitive_rigor",
        description:
          "All known competitors plus credible entrants are analysed with segment, architecture, pricing model and observed price points (null when not public), user-sourced weaknesses, honest trade-offs vs us and a justified threat level; the landscape names table stakes and real whitespace.",
        weight: 2,
        blocking: false,
      },
      {
        id: "persona_precision",
        description:
          "Personas reuse profile ids, have concrete firmographics and tech-stack signals, JTBD in When/I want/so I can form, buying triggers, objections, named channels and a willingness-to-pay range with rationale anchored in competitor pricing.",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "market_sizing_method",
        description:
          "TAM/SAM/SOM each give low/point/high, a reproducible calculation string, method, and every non-evidenced input listed as an assumption; TAM ≥ SAM ≥ SOM; SOM is credible for a small PLG team (low single-digit % of SAM).",
        weight: 1.5,
        blocking: false,
      },
      {
        id: "actionability_for_cpo",
        description:
          "A CPO could write a prioritised PRD without clarifying questions: opportunities trace to pain point and persona ids with correct RICE arithmetic, the recommendation names one beachhead, an ordered MVP focus and explicit out-of-scope items.",
        weight: 2,
        blocking: true,
      },
      {
        id: "risk_and_uncertainty_honesty",
        description:
          "Includes at least one business-killing risk with an early-warning signal; unanswered research questions, limitations and open questions are stated plainly; the validation plan has falsifiable hypotheses with numeric success thresholds, riskiest first, within budget; profile hypotheses are confirmed/refined/contradicted rather than echoed.",
        weight: 1.5,
        blocking: false,
      },
    ],
  },

  webResearch: (ctx) => {
    const p = ctx.product.profile;
    const competitors = p.knownCompetitors.map((c) => c.name).join(", ");
    const communities = (p.gtm?.communities ?? []).join(", ");
    const markets = p.targetMarkets.join(", ");
    return {
      query:
        `${ctx.product.name} — ${p.category ?? ctx.product.tagline ?? "SaaS product"}. ${p.valueProposition ?? ctx.product.description ?? ""} ` +
        `Research: (1) competitors ${competitors || "in this category"} and credible new entrants — positioning, current public pricing pages and plan price points, architecture (client-side vs server/edge); ` +
        `(2) real user complaints and pain points about these tools on Reddit (${communities || "relevant subreddits"}), Hacker News, X and G2/Capterra reviews — e.g. ${p.personas.flatMap((x) => x.painPoints).slice(0, 4).join("; ")}; ` +
        `(3) market size signals and analyst estimates for the category in ${markets || "target markets"}; ` +
        `(4) trends relevant to: ${p.differentiators.join("; ")}. Run goal: ${ctx.run.goal}.` +
        (ctx.run.options.instructions ? ` CEO instructions: ${ctx.run.options.instructions}` : "") +
        (ctx.blueprint
          ? ` Stay strictly inside the approved blueprint. Problem: ${ctx.blueprint.coreProblem} Solution: ${ctx.blueprint.solution} Audience: ${ctx.blueprint.targetAudience} Model: ${ctx.blueprint.businessModel} Constraints: ${ctx.blueprint.technicalConstraints}.`
          : ""),
      focus:
        "Prefer primary, recent (last 24 months) sources: vendor pricing pages, user reviews and community threads with verbatim quotes. " +
        "Capture exact figures (prices, market sizes, counts) with their source. Distinguish user complaints from vendor marketing.",
    };
  },

  memoryQuery: (ctx) =>
    `${ctx.product.name} market research: competitors, pricing, personas, pain points, market size, ${ctx.product.profile.category ?? ctx.product.tagline ?? ""}`,

  taskBrief: (ctx) => {
    const lines = [
      `Produce the market & UX research report for ${ctx.product.name}. Run goal: ${ctx.run.goal}.`,
      ctx.run.options.instructions ? `CEO instructions for this run (binding): ${ctx.run.options.instructions}` : null,
      ctx.research
        ? `Base every sourced claim on <research_evidence> (${ctx.research.sources.length} sources). Cite only those URLs; everything else is an assumption.`
        : "No live research evidence is available for this run: mark all market, competitor and pain claims as assumptions with at most medium confidence, state this in methodology.limitations, and weight the validation plan accordingly.",
      "Test every 'Hypothesis:' in <product> and report the outcome in profileCorrections. Reuse the persona ids and competitor names from <product>; cover every known competitor.",
      "Keep the validation plan's total cost within the remaining amount in <budget>.",
      ctx.upstream.researcher
        ? "A previous approved research report exists in <upstream_artifacts>: update it with the new evidence, keep stable ids, and note what changed."
        : null,
      ctx.previousAttempt ? "Revise <previous_attempt>: fix every reviewer issue while keeping ids and content that were already good." : null,
      ctx.ceoFeedback.length ? "Address every point in <ceo_feedback> explicitly." : null,
      blueprintTaskLine("researcher", ctx.blueprint),
    ];
    return lines.filter(Boolean).join("\n");
  },

  normalize: normalizeResearch,
  validate: validateResearch,

  summarize: (o) => {
    const top = [...o.painPoints].sort((a, b) => b.severity * b.frequency - a.severity * a.frequency)[0];
    const topOpp = [...o.opportunities].sort((a, b) => b.riceScore.score - a.riceScore.score)[0];
    const topThreat = [...o.competitors].sort((a, b) => b.threatLevel - a.threatLevel)[0];
    return {
      title: `Research report — ${o.recommendation.decision.replace(/_/g, " ")}`,
      summary: o.executiveSummary,
      highlights: [
        top ? `Top pain: ${top.title} (severity ${top.severity}, frequency ${top.frequency})` : null,
        topOpp ? `Top opportunity: ${topOpp.title} (RICE ${topOpp.riceScore.score})` : null,
        topThreat ? `Biggest competitive threat: ${topThreat.name} (${topThreat.threatLevel}/5)` : null,
        `SAM ${o.market.sam.value.toLocaleString("en-US")} ${o.market.sam.unit.replace(/_/g, " ")} (${o.market.sam.confidence} confidence)`,
        `Beachhead: ${o.recommendation.beachheadSegment}`,
      ].filter((h): h is string => h !== null),
    };
  },

  render: renderResearch,

  insights: (o) => {
    const out: InsightCandidate[] = [];
    const pains = [...o.painPoints].sort((a, b) => b.severity * b.frequency - a.severity * a.frequency).slice(0, 2);
    for (const p of pains) {
      out.push({ kind: "insight", content: `Pain "${p.title}" scored severity ${p.severity}/frequency ${p.frequency} (${p.confidence} confidence). Workaround: ${p.currentWorkaround}`, tags: ["research", "pain-point", p.id] });
    }
    const threats = o.competitors.filter((c) => c.threatLevel >= 4);
    if (threats.length) {
      out.push({ kind: "fact", content: `Highest-threat competitors: ${threats.map((c) => `${c.name} (${c.threatLevel}/5, ${c.pricingModel.replace(/_/g, " ")})`).join("; ")}.`, tags: ["research", "competitors"] });
    }
    if (o.competitiveLandscape.whitespace.length) {
      out.push({ kind: "strategy", content: `Competitive whitespace: ${o.competitiveLandscape.whitespace.join("; ")}.`, tags: ["research", "positioning"] });
    }
    out.push({ kind: "strategy", content: `Beachhead segment: ${o.recommendation.beachheadSegment}. Decision: ${o.recommendation.decision.replace(/_/g, " ")}.`, tags: ["research", "beachhead", "recommendation"] });
    const { sam, som } = o.market;
    out.push({ kind: "fact", content: `Market sizing (${sam.confidence} confidence): SAM ${sam.calculation}; SOM ${som.calculation}.`, tags: ["research", "market-size"] });
    const riskiest = o.validationPlan.find((h) => h.riskiestAssumption);
    if (riskiest) {
      out.push({ kind: "insight", content: `Riskiest assumption to validate: ${riskiest.hypothesis} Pass if ${riskiest.successThreshold}.`, tags: ["research", "validation", riskiest.id] });
    }
    return out.slice(0, 8);
  },

  mock: mockResearch,
};
