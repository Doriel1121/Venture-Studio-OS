import { md } from "../common.js";
import type { Evidence } from "../common.js";
import type { Campaign } from "./schema.js";

const usd = (n: number | null) => (n === null ? "—" : `$${n.toFixed(2)}`);
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 1000) / 10}%`);
const cite = (e: Evidence) =>
  `${e.claim}${e.sourceUrl ? ` ([source](${e.sourceUrl}))` : " _(assumption)_"} — confidence ${e.confidence}`;

export function renderCampaign(o: Campaign): string {
  const pm = o.positioningAndMessaging;
  const b = o.budgetAllocation;
  const channelName = new Map(o.channelStrategy.map((c) => [c.id, c.channel]));
  const out: string[] = [];

  out.push(`# ${o.campaignName}`, "", o.executiveSummary, "");

  out.push("## Budget request", "");
  out.push(
    md.table(
      ["Remaining budget", "Content production", "Distribution (gated)", "Total requested", "Reserve left"],
      [[usd(b.remainingBudgetUsdAtPlanning), usd(b.contentProductionTotalUsd), usd(b.distributionTotalUsd), `**${usd(b.totalRequestedUsd)}**`, usd(b.unallocatedReserveUsd)]],
    ),
    "",
    `**Spending policy:** ${b.spendingPolicy}`,
    "",
    md.table(
      ["Line item", "Category", "Vendor", "Channel", "Amount", "Release condition", "Expected outcome"],
      b.lineItems.map((l) => [`${l.id}: ${l.description}`, l.category, l.vendorOrTool, l.channelId, usd(l.amountUsd), l.releaseCondition, l.expectedOutcome]),
    ),
    "",
  );

  out.push("## Situation", "");
  out.push(
    `- **Stage:** ${o.situation.productStage} · **Horizon:** ${o.situation.planningHorizonWeeks} weeks`,
    `- **Metrics:** ${o.situation.metricsReadout}`,
    `- **Budget:** ${o.situation.budgetReadout}`,
    `- **Upstream inputs:** ${o.situation.upstreamInputsUsed.join("; ") || "none"}`,
    "",
    "**Constraints honored**",
    "",
    md.list(o.situation.constraintsHonored),
    "",
  );

  const g = o.growthModel;
  out.push("## Growth model", "", `**North star:** ${g.northStarMetric}`, "", g.northStarLinkage, "", `**Bottleneck:** \`${g.bottleneckStageId}\``, "");
  out.push(
    md.table(
      ["Stage", "Metric", "Definition", "Current", "Target", "→ next", "Basis"],
      g.stages.map((s) => [
        `${s.stage} (${s.id})`,
        s.metricName,
        s.definition,
        s.currentValue === null ? "not measured" : `${s.currentValue} ${s.unit}`,
        `${s.targetValue.toLocaleString("en-US")} ${s.unit}`,
        pct(s.conversionToNextStage),
        `${s.isAssumption ? "Assumption" : "Evidence"} (${s.confidence}): ${s.conversionBasis}`,
      ]),
    ),
    "",
    `**Arithmetic:** ${g.modelArithmetic}`,
    "",
  );

  out.push("## Positioning & messaging", "", `> ${pm.positioningStatement}`, "", `**Primary alternative:** ${pm.primaryAlternative}`, "");
  for (const p of pm.pillars) {
    out.push(
      `### ${p.name} (\`${p.id}\`)`,
      "",
      p.message,
      "",
      `- Differentiator: ${p.differentiator}`,
      `- Pain points: ${p.painPointIds.join(", ") || "—"} · Requirements: ${p.requirementIds.join(", ") || "—"}`,
      "",
      "**Proof points**",
      "",
      md.list(p.proofPoints.map(cite)),
      "",
      "**Claims to avoid**",
      "",
      md.list(p.claimsToAvoid),
      "",
    );
  }
  out.push(
    "### Value propositions by persona",
    "",
    md.table(
      ["Persona", "Headline", "Value proposition", "Pillars", "CTA", "Watering holes"],
      pm.personaValueProps.map((v) => [v.personaId, v.headline, v.valueProp, v.pillarIds.join(", "), v.primaryCta, v.wateringHoles.join(", ")]),
    ),
    "",
    "### Objection handling",
    "",
    md.table(["Persona", "Objection", "Response", "Proof"], pm.objectionHandling.map((x) => [x.personaId, x.objection, x.response, x.proofPillarId])),
    "",
    "### Competitor messaging",
    "",
    md.table(
      ["Competitor", "Their message", "Our counter-position", "Source"],
      pm.competitorMessaging.map((c) => [c.competitorName, c.theirMessage, c.ourCounterPosition, c.sourceUrl ?? "general knowledge"]),
    ),
    "",
  );

  out.push("## Channel strategy", "");
  out.push(
    md.table(
      ["Channel", "Priority", "Personas", "Reach/mo", "Signups/mo", "Paid", "Cash CAC", "Owner", "Cadence"],
      o.channelStrategy.map((c) => [
        `${c.channel} (${c.id})`,
        c.priority,
        c.personaIds.join(", "),
        c.expectedMonthlyReach.toLocaleString("en-US"),
        c.expectedMonthlySignups,
        usd(c.paidSpendUsd),
        usd(c.cacEstimateUsd),
        c.ownerRole,
        c.cadence,
      ]),
    ),
    "",
  );
  for (const c of o.channelStrategy) {
    out.push(`### ${c.channel} — ${c.id}`, "", `**Why:** ${c.rationale}`, "", `**Tactic:** ${c.tactic}`, "", `**CAC assumptions:** ${c.cacAssumptions}`, "");
    if (c.communities.length) {
      out.push(
        md.table(
          ["Community", "Audience fit", "Self-promotion rules", "How we comply"],
          c.communities.map((m) => [
            m.name,
            m.audienceFit,
            `${m.selfPromotionRules}${m.ruleSourceUrl ? ` ([rules](${m.ruleSourceUrl}))` : ""}`,
            `${m.complianceApproach}${m.rulesVerifiedBeforePosting ? " · rules re-checked before every post" : ""}`,
          ]),
        ),
        "",
      );
    }
    if (c.evidence.length) out.push(md.list(c.evidence.map(cite)), "");
  }

  out.push("## Content plan", "");
  out.push(
    md.table(
      ["Wk", "Item", "Format", "Channel", "Persona", "Pillar", "Hook", "Production", "Cost", "Success metric"],
      [...o.contentPlan]
        .sort((a, z) => a.publishWeek - z.publishWeek)
        .map((i) => [
          i.publishWeek,
          `${i.title} (${i.id})`,
          i.format,
          `${channelName.get(i.channelId) ?? i.channelId}${i.communityId ? ` / ${i.communityId}` : ""}`,
          i.personaId,
          i.pillarId,
          i.hook,
          i.productionMethod,
          usd(i.productionCostUsd),
          i.successMetric,
        ]),
    ),
    "",
  );

  out.push("## Sample copy", "");
  for (const s of o.sampleCopy) {
    out.push(
      `### ${s.id} — ${channelName.get(s.channelId) ?? s.channelId}${s.communityId ? ` (${s.communityId})` : ""}`,
      "",
      ...(s.title ? [`**${s.title}**`, ""] : []),
      "```text",
      s.body,
      "```",
      "",
      `- **Disclosure:** ${s.disclosure}`,
      `- **Placeholders to fill from real data:** ${s.placeholders.join(", ") || "none"}`,
      `- **Voice:** ${s.brandVoiceCheck}`,
      "",
      "**Compliance notes**",
      "",
      md.list(s.complianceNotes),
      "",
    );
  }

  out.push("## Experiments", "");
  out.push(
    md.table(
      ["Id", "Hypothesis", "Channel", "Metric", "Baseline → target", "Sample / duration", "Cost", "Success", "Kill"],
      o.experiments.map((e) => [
        e.id,
        e.hypothesis,
        e.channelId,
        e.metric,
        `${e.baseline ?? "unmeasured"} → ${e.target} ${e.unit}`,
        `${e.minimumSample} ${e.sampleUnit} / ${e.durationDays}d`,
        usd(e.budgetUsd),
        e.successCriterion,
        e.killCriterion,
      ]),
    ),
    "",
  );

  out.push("## KPIs", "");
  out.push(
    md.table(
      ["KPI", "Formula", "Scope", "Current", "Target", "Source", "Cadence"],
      o.kpis.map((k) => [
        `${k.name} (${k.id})`,
        k.formula,
        k.channelId ?? "blended",
        k.current,
        `${k.direction === "at_most" ? "≤" : "≥"} ${k.target} ${k.unit}`,
        k.dataSource,
        k.reviewCadence,
      ]),
    ),
    "",
  );

  const mp = o.measurementPlan;
  out.push(
    "## Measurement plan",
    "",
    md.table(
      ["UTM parameter", "Rule"],
      [
        ["utm_source", mp.utm.source],
        ["utm_medium", mp.utm.medium],
        ["utm_campaign", mp.utm.campaign],
        ["utm_content", mp.utm.content],
      ],
    ),
    "",
    `Example: \`${mp.utm.example}\``,
    "",
    `**Attribution:** ${mp.attributionModel} — ${mp.attributionRationale}`,
    "",
    md.table(["Event", "Trigger", "Properties", "Funnel stage"], mp.trackingEvents.map((t) => [t.name, t.trigger, t.properties.join(", "), t.funnelStageId])),
    "",
    `**Reporting:** ${mp.reportingCadence}`,
    "",
    md.list(mp.reports),
    "",
    `**Privacy:** ${mp.privacyNotes}`,
    "",
  );

  out.push(
    "## Feedback loop",
    "",
    md.table(
      ["Trigger", "Learning captured", "Kind", "Written to", "Informs", "Owner"],
      o.feedbackLoop.map((f) => [f.trigger, f.learningCaptured, f.memoryKind, f.writtenTo, f.decisionItInforms, f.owner]),
    ),
    "",
  );

  out.push(
    "## Risks & compliance",
    "",
    md.table(
      ["Risk", "Category", "Likelihood", "Impact", "Mitigation", "Channels"],
      o.risks.map((r) => [`${r.description} (${r.id})`, r.category, r.likelihood, r.impact, r.mitigation, r.channelIds.join(", ") || "—"]),
    ),
    "",
  );

  out.push(
    "## Calendar",
    "",
    md.table(
      ["Week", "Theme", "Content", "Experiments", "Milestones"],
      [...o.calendar].sort((a, z) => a.week - z.week).map((w) => [w.week, w.theme, w.contentItemIds.join(", "), w.experimentIds.join(", "), w.milestones.join("; ")]),
    ),
    "",
  );

  out.push(
    "## Assumptions",
    "",
    md.table(["Id", "Assumption", "Confidence", "How we validate"], o.assumptions.map((a) => [a.id, a.statement, a.confidence, a.howToValidate])),
    "",
    "## Open questions for the CEO",
    "",
    md.list(o.openQuestionsForCeo),
    "",
  );

  return out.join("\n");
}
