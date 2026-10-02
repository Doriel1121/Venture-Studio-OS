import { blueprintTaskLine } from "../blueprint.js";
import type { AgentContext, AgentDefinition, InsightCandidate } from "../types.js";
import { CampaignSchema, type Campaign } from "./schema.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { normalizeCampaign, validateCampaign } from "./validate.js";
import { renderCampaign } from "./render.js";
import { mockCampaign } from "./mock.js";

const round2 = (n: number) => Math.round(n * 100) / 100;

function taskBrief(ctx: AgentContext): string {
  const p = ctx.product;
  const brand = p.profile.brand;
  const research = !!ctx.upstream.researcher;
  const prd = !!ctx.upstream.cpo;
  const m = p.latestMetrics;
  const preRevenue = !m || (m.mrrUsd === 0 && m.signups === 0);
  const lines = [
    `Produce the growth campaign plan for ${p.name} for this run's goal: "${ctx.run.goal}".`,
    ctx.run.options.instructions ? `CEO instructions for this run (binding): ${ctx.run.options.instructions}` : null,
    "",
    "Inputs to use:",
    research
      ? "- Research is in <upstream_artifacts>: reuse its persona, pain point and competitor ids exactly; do not invent personas."
      : "- No research artifact is available: use the personas in <product> and label audience claims as assumptions.",
    prd
      ? "- The PRD is in <upstream_artifacts>: tie every messaging pillar to the requirement ids that make its claim true; never market features the PRD marks 'wont'."
      : "- No PRD is available: leave pillar requirementIds empty and do not promise specific features beyond <product> differentiators.",
    `- <metrics>: ${preRevenue ? "the product is pre-revenue with no funnel data — set currentValue/baseline to null or 0 as measured, never invent history, and focus on awareness → signup → design partners." : "use current MRR, signups, CAC and LTV as baselines and compare with the previous snapshot."}`,
    `- <budget>: remaining monthly budget is $${p.budget.remainingUsd.toFixed(2)}. totalRequestedUsd must not exceed it; keep an explicit reserve and gate paid distribution behind organic results.`,
    ctx.research
      ? "- <research_evidence>: use it for community rules, where the ICP is active, competitor messaging and formats that perform. Cite only its URLs."
      : "- No live research evidence: every community rule is 'to verify' with ruleSourceUrl null, and all proof points are assumptions.",
    "- <memories>: apply the studio's organic-first strategy and any recorded channel results or moderation incidents.",
    "",
    "Hard rules:",
    `- Brand voice: ${brand?.voice ?? "not specified"}. Tone rules: ${brand?.toneRules.join("; ") || "none"}.`,
    brand?.bannedPhrases.length ? `- Never use these phrases anywhere (case-insensitive): ${brand.bannedPhrases.map((b) => `"${b}"`).join(", ")}.` : null,
    "- Every sample copy discloses affiliation; every community lists its self-promotion rules and how we comply.",
    "- Budget line items must sum exactly to the stated totals; every paid content item is funded by a content_production line item.",
    "- Every experiment has a kill criterion; KPIs include CAC, LTV, LTV:CAC (numeric target), activation and per-channel cost/ROI.",
    "- The calendar covers every week of the horizon and lists every content item in its publish week.",
    ctx.ceoFeedback.length ? "- Address every point in <ceo_feedback>." : null,
    ctx.previousAttempt ? "- Revise <previous_attempt>: fix every issue the reviewer raised, keep what worked, keep stable ids." : null,
    blueprintTaskLine("cmo", ctx.blueprint),
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}

function insights(o: Campaign): InsightCandidate[] {
  const p0 = o.channelStrategy.filter((c) => c.priority === "p0");
  const topPillar = o.positioningAndMessaging.pillars[0];
  const communities = o.channelStrategy.flatMap((c) => c.communities);
  const out: InsightCandidate[] = [
    {
      kind: "strategy",
      content: `Growth plan "${o.campaignName}" bets on ${p0.map((c) => c.channel).join(", ")} as P0 channels; bottleneck stage ${o.growthModel.bottleneckStageId}. ${o.budgetAllocation.spendingPolicy.split(". ")[0]}.`,
      tags: ["growth", "channels", "strategy"],
    },
    {
      kind: "fact",
      content: `Requested $${o.budgetAllocation.totalRequestedUsd.toFixed(2)} of $${o.budgetAllocation.remainingBudgetUsdAtPlanning.toFixed(2)} remaining ($${o.budgetAllocation.contentProductionTotalUsd.toFixed(2)} production, $${o.budgetAllocation.distributionTotalUsd.toFixed(2)} gated distribution).`,
      tags: ["budget", "growth"],
    },
    {
      kind: "insight",
      content: `Positioning: ${o.positioningAndMessaging.positioningStatement}`,
      tags: ["positioning", "messaging"],
    },
  ];
  if (topPillar) {
    out.push({
      kind: "insight",
      content: `Lead messaging pillar "${topPillar.name}": ${topPillar.message} Claims to avoid until proven: ${topPillar.claimsToAvoid.join("; ") || "none"}.`,
      tags: ["messaging", "brand"],
    });
  }
  if (communities.length) {
    out.push({
      kind: "fact",
      content: `Community rules in play: ${communities.map((c) => `${c.name} — ${c.complianceApproach}`).join(" | ")}`.slice(0, 900),
      tags: ["community", "compliance"],
    });
  }
  const assumptions = o.assumptions.filter((a) => a.confidence === "low");
  if (assumptions.length) {
    out.push({
      kind: "insight",
      content: `Low-confidence growth assumptions to validate: ${assumptions.map((a) => `${a.statement} (${a.howToValidate})`).join("; ")}`.slice(0, 900),
      tags: ["assumptions", "experiments"],
    });
  }
  return out.slice(0, 8);
}

export const agent: AgentDefinition<Campaign> = {
  role: "cmo",
  title: "Chief Marketing Officer",
  description:
    "Plans organic-first growth: funnel model, positioning and messaging, community-compliant channel strategy, AI-assisted content plan with ready-to-post copy, gated budget request, experiments with kill criteria, KPIs, measurement and learning loop.",
  artifactType: "campaign",
  dependsOn: ["researcher", "cpo"],
  requires: [],
  approval: { type: "budget", required: true },
  schema: CampaignSchema,
  schemaName: "growth_campaign",
  systemPrompt: SYSTEM_PROMPT,
  rubric: {
    passThreshold: 7.5,
    criteria: [
      {
        id: "budget_discipline",
        description:
          "Total request is within the remaining budget with an explicit reserve; line items reconcile exactly to totals, each has pricing basis, rationale, expected outcome and a release condition; paid distribution is gated behind organic proof; spend is proportionate to the product stage.",
        weight: 1.5,
        blocking: true,
      },
      {
        id: "authenticity_and_compliance",
        description:
          "No spam, astroturfing, vote manipulation or undisclosed affiliation; every community documents its self-promotion rules (evidenced or 'to verify') and a concrete compliance approach; every sample copy discloses affiliation; FTC, GDPR/CCPA, CAN-SPAM and platform ToS risks are covered with mitigations; no unmeasured numbers presented as facts.",
        weight: 1.5,
        blocking: true,
      },
      {
        id: "icp_channel_fit",
        description:
          "Channels and communities are where the research personas demonstrably spend attention; few channels with clear priorities rather than sprawl; each has a specific tactic, cadence, owner and reach/signup/CAC estimates with explicit assumptions; persona ids match research.",
        weight: 1.25,
        blocking: false,
      },
      {
        id: "measurability",
        description:
          "Funnel stages have instrumentable definitions and chained arithmetic; every experiment has hypothesis, metric, baseline (or null), target, minimum sample, duration, success and kill criteria; KPIs include CAC, LTV, LTV:CAC, activation and per-channel ROI with formulas and data sources; UTM convention and tracking events map to funnel stages.",
        weight: 1.25,
        blocking: true,
      },
      {
        id: "message_quality_and_brand_voice",
        description:
          "Positioning statement and pillars are specific, differentiated and tied to research pain points and PRD requirements; proof points are evidenced or labelled; copy is useful on its own, in the brand voice and tone rules, with zero banned phrases; objections are answered honestly.",
        weight: 1.0,
        blocking: false,
      },
      {
        id: "content_production_efficiency",
        description:
          "A hub-and-spoke plan where one or two substantial assets are repurposed across channels; AI tools (LLM, avatar, generative video) are used where they fit and never to fake footage or results; production costs are low, funded by line items and justified.",
        weight: 1.0,
        blocking: false,
      },
      {
        id: "learning_loop",
        description:
          "Specific triggers write results back as insight/fact/strategy memories with an owner and the decision each informs; calendar contains decision milestones; assumptions list how and when each is validated.",
        weight: 0.75,
        blocking: false,
      },
      {
        id: "evidence_integrity",
        description:
          "Every cited URL comes from the provided research evidence; community rules, audience claims and competitor messaging are sourced or explicitly marked as assumptions/'to verify'; current metrics match <metrics> exactly; nothing invented.",
        weight: 1.0,
        blocking: false,
      },
    ],
  },
  webResearch: (ctx) => {
    const prof = ctx.product.profile;
    const communities = prof.gtm?.communities ?? [];
    const competitors = prof.knownCompetitors.map((c) => c.name);
    const personas = prof.personas.map((p) => p.role);
    return {
      query:
        `${ctx.product.name} (${prof.category ?? "SaaS"}) go-to-market: where ${personas.join(" and ") || "the target users"} discuss this problem right now; ` +
        `self-promotion rules for ${communities.join(", ") || "relevant developer and growth communities"}; ` +
        `current messaging and campaigns of ${competitors.join(", ") || "competitors"}; content formats that perform in these communities`,
      focus:
        "Collect citable evidence on: (1) live conversations in the last 90 days about the product's problem (threads, posts, quotes); " +
        "(2) where the ICP hangs out beyond the known list (subreddits, Discords, newsletters, creators); " +
        "(3) each target community's self-promotion, link and disclosure rules (sidebars, wiki, guidelines pages); " +
        "(4) competitors' current positioning headlines and recent campaigns; " +
        "(5) which formats (data write-ups, tutorials, threads, short video) earn engagement there; " +
        "(6) current list prices for AI content tools (avatar/generative video) and minimum paid-boost budgets. Prefer primary sources; quote exactly.",
    };
  },
  memoryQuery: (ctx) =>
    `${ctx.product.name} growth marketing campaign: organic-first strategy, channel results, community rules and moderation incidents, ` +
    `CAC, messaging that worked, ${(ctx.product.profile.gtm?.communities ?? []).join(" ")}`,
  taskBrief,
  normalize: normalizeCampaign,
  validate: validateCampaign,
  summarize: (o) => ({
    title: o.campaignName,
    summary:
      `${o.channelStrategy.length}-channel, ${o.situation.planningHorizonWeeks}-week growth plan requesting $${o.budgetAllocation.totalRequestedUsd.toFixed(2)} ` +
      `($${o.budgetAllocation.contentProductionTotalUsd.toFixed(2)} content, $${o.budgetAllocation.distributionTotalUsd.toFixed(2)} gated distribution) of $${o.budgetAllocation.remainingBudgetUsdAtPlanning.toFixed(2)} remaining. ` +
      `Targets ${o.growthModel.stages.map((s) => `${s.targetValue.toLocaleString("en-US")} ${s.unit}`).join(" → ")}. ` +
      `${o.experiments.length} experiments with kill criteria and ${o.contentPlan.length} content items.`,
    highlights: [
      `P0 channels: ${o.channelStrategy.filter((c) => c.priority === "p0").map((c) => c.channel).join(", ") || "none"}`,
      `Reserve left untouched: $${o.budgetAllocation.unallocatedReserveUsd.toFixed(2)}`,
      `Messaging pillars: ${o.positioningAndMessaging.pillars.map((p) => p.name).join("; ")}`,
      `${o.sampleCopy.length} ready-to-post copies, all with affiliation disclosure`,
      ...o.openQuestionsForCeo.slice(0, 2).map((q) => `CEO decision: ${q}`),
    ],
  }),
  render: renderCampaign,
  insights,
  requestedBudgetUsd: (o) => round2(o.budgetAllocation.lineItems.reduce((s, l) => s + l.amountUsd, 0)),
  mock: mockCampaign,
};
