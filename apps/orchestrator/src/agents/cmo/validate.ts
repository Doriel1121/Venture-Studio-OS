import { duplicateIds, uncitedUrls, unknownRefs } from "../common.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import type { Campaign } from "./schema.js";

const EPS = 0.01;
const round2 = (n: number) => Math.round(n * 100) / 100;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/** Case-insensitive banned-phrase scan; returns the phrases found. */
export function bannedPhrasesIn(text: string, banned: string[]): string[] {
  const t = text.toLowerCase();
  return banned.filter((p) => p.trim() && t.includes(p.trim().toLowerCase()));
}

export function citedUrls(o: Campaign): Array<string | null> {
  return [
    ...o.positioningAndMessaging.pillars.flatMap((p) => p.proofPoints.map((e) => e.sourceUrl)),
    ...o.positioningAndMessaging.competitorMessaging.map((c) => c.sourceUrl),
    ...o.channelStrategy.flatMap((c) => [...c.evidence.map((e) => e.sourceUrl), ...c.communities.map((m) => m.ruleSourceUrl)]),
  ];
}

/**
 * Budget totals are sums of the line items, the remaining budget comes from <budget>, the reserve is what is left,
 * and a channel's paid spend is the sum of its distribution lines: all derived, so computed rather than trusted.
 * Whether the plan fits the budget is still validated.
 */
export function normalizeCampaign(o: Campaign, ctx: AgentContext): Campaign {
  const b = o.budgetAllocation;
  const prod = round2(sum(b.lineItems.filter((l) => l.category === "content_production").map((l) => l.amountUsd)));
  const dist = round2(sum(b.lineItems.filter((l) => l.category === "distribution").map((l) => l.amountUsd)));
  const remaining = round2(ctx.product.budget.remainingUsd);
  const total = round2(prod + dist);
  return {
    ...o,
    channelStrategy: o.channelStrategy.map((c) => ({ ...c, paidSpendUsd: round2(sum(b.lineItems.filter((l) => l.category === "distribution" && l.channelId === c.id).map((l) => l.amountUsd))) })),
    budgetAllocation: { ...b, contentProductionTotalUsd: prod, distributionTotalUsd: dist, totalRequestedUsd: total, remainingBudgetUsdAtPlanning: remaining, unallocatedReserveUsd: round2(remaining - total) },
  };
}

export function validateCampaign(o: Campaign, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const research = readUpstream(ctx, "researcher");
  const prd = readUpstream(ctx, "cpo");

  const dup = (label: string, items: Array<{ id: string }>) => {
    const d = duplicateIds(items);
    if (d.length) issues.push(`Duplicate ${label} ids: ${d.join(", ")}`);
  };
  const refs = (label: string, got: string[], known: Iterable<string>) => {
    const u = unknownRefs(got, known);
    if (u.length) issues.push(`${label} references unknown ids: ${u.join(", ")}`);
  };

  const pm = o.positioningAndMessaging;
  const communities = o.channelStrategy.flatMap((c) => c.communities);
  dup("funnel stage", o.growthModel.stages);
  dup("pillar", pm.pillars);
  dup("objection", pm.objectionHandling);
  dup("channel", o.channelStrategy);
  dup("community", communities);
  dup("content item", o.contentPlan);
  dup("sample copy", o.sampleCopy);
  dup("budget line item", o.budgetAllocation.lineItems);
  dup("experiment", o.experiments);
  dup("KPI", o.kpis);
  dup("feedback loop", o.feedbackLoop);
  dup("risk", o.risks);
  dup("assumption", o.assumptions);
  const dupWeeks = duplicateIds(o.calendar.map((w) => ({ id: String(w.week) })));
  if (dupWeeks.length) issues.push(`Duplicate calendar weeks: ${dupWeeks.join(", ")}`);

  // ─── Known id sets ─────────────────────────────────────────────────────────
  const personaIds = research ? research.personas.map((p) => p.id) : ctx.product.profile.personas.map((p) => p.id);
  const channelIds = new Set(o.channelStrategy.map((c) => c.id));
  const pillarIds = new Set(pm.pillars.map((p) => p.id));
  const contentIds = new Set(o.contentPlan.map((c) => c.id));
  const experimentIds = new Set(o.experiments.map((e) => e.id));
  const lineItemIds = new Set(o.budgetAllocation.lineItems.map((l) => l.id));
  const stageIds = new Set(o.growthModel.stages.map((s) => s.id));
  const communitiesByChannel = new Map(o.channelStrategy.map((c) => [c.id, new Set(c.communities.map((m) => m.id))]));

  // ─── Growth model ──────────────────────────────────────────────────────────
  if (!stageIds.has(o.growthModel.bottleneckStageId)) issues.push(`growthModel.bottleneckStageId '${o.growthModel.bottleneckStageId}' is not a funnel stage id`);
  const lastStage = o.growthModel.stages[o.growthModel.stages.length - 1];
  o.growthModel.stages.forEach((s) => {
    if (s !== lastStage && s.conversionToNextStage === null) issues.push(`Funnel stage '${s.id}' has no conversion assumption to the next stage`);
  });

  // ─── Personas, pain points, requirements, competitors ─────────────────────
  const personaRefs = [
    ...pm.personaValueProps.map((v) => v.personaId),
    ...pm.objectionHandling.map((x) => x.personaId),
    ...o.channelStrategy.flatMap((c) => c.personaIds),
    ...o.contentPlan.map((c) => c.personaId),
    ...o.sampleCopy.map((c) => c.personaId),
  ];
  refs("Persona reference", personaRefs, personaIds);
  const uncoveredPersonas = personaIds.filter((p) => !pm.personaValueProps.some((v) => v.personaId === p));
  if (uncoveredPersonas.length) issues.push(`Personas without a value proposition: ${uncoveredPersonas.join(", ")}`);
  const uncontentedPersonas = personaIds.filter((p) => !o.contentPlan.some((c) => c.personaId === p));
  if (uncontentedPersonas.length) issues.push(`Personas with no planned content: ${uncontentedPersonas.join(", ")}`);

  if (research) {
    const painRefs = [
      ...pm.pillars.flatMap((p) => p.painPointIds),
      ...pm.personaValueProps.flatMap((v) => v.painPointIds),
      ...o.contentPlan.flatMap((c) => c.painPointIds),
    ];
    refs("Pain point reference", painRefs, research.painPoints.map((p) => p.id));
    refs(
      "competitorMessaging",
      pm.competitorMessaging.map((c) => c.competitorId).filter((x): x is string => x !== null),
      research.competitors.map((c) => c.id),
    );
  }
  if (prd) refs("Pillar requirementIds", pm.pillars.flatMap((p) => p.requirementIds), prd.requirements.map((r) => r.id));

  // ─── Positioning internal refs ─────────────────────────────────────────────
  refs("personaValueProps.pillarIds", pm.personaValueProps.flatMap((v) => v.pillarIds), pillarIds);
  refs(
    "objectionHandling.proofPillarId",
    pm.objectionHandling.map((x) => x.proofPillarId).filter((x): x is string => x !== null),
    pillarIds,
  );
  pm.pillars.forEach((p) => {
    if (p.proofPoints.length === 0) issues.push(`Pillar '${p.id}' has no proof points`);
  });

  // ─── Channels & community rules ────────────────────────────────────────────
  o.channelStrategy.forEach((c) => {
    if (c.kind === "community" && c.communities.length === 0) issues.push(`Community channel '${c.id}' lists no communities (and therefore no self-promotion rules)`);
    c.communities.forEach((m) => {
      if (!m.selfPromotionRules.trim()) issues.push(`Community '${m.id}' on '${c.id}' does not document its self-promotion rules`);
      if (!m.complianceApproach.trim()) issues.push(`Community '${m.id}' on '${c.id}' does not say how we comply`);
    });
    if (c.cacEstimateUsd !== null && c.expectedMonthlySignups === 0 && c.paidSpendUsd > 0) {
      issues.push(`Channel '${c.id}' has paid spend but expects 0 signups`);
    }
    const channelDist = round2(sum(o.budgetAllocation.lineItems.filter((l) => l.category === "distribution" && l.channelId === c.id).map((l) => l.amountUsd)));
    if (Math.abs(channelDist - c.paidSpendUsd) > EPS) {
      issues.push(`Channel '${c.id}' paidSpendUsd ${c.paidSpendUsd} ≠ its distribution line items ${channelDist}`);
    }
  });
  const p0Unserved = o.channelStrategy.filter((c) => c.priority === "p0" && !o.contentPlan.some((i) => i.channelId === c.id));
  if (p0Unserved.length) issues.push(`P0 channels with no content items: ${p0Unserved.map((c) => c.id).join(", ")}`);

  // ─── Content plan ──────────────────────────────────────────────────────────
  const horizon = o.situation.planningHorizonWeeks;
  o.contentPlan.forEach((i) => {
    if (!channelIds.has(i.channelId)) issues.push(`Content item '${i.id}' references unknown channel '${i.channelId}'`);
    else if (i.communityId !== null && !communitiesByChannel.get(i.channelId)?.has(i.communityId)) {
      issues.push(`Content item '${i.id}' references community '${i.communityId}' not listed on channel '${i.channelId}'`);
    }
    if (!pillarIds.has(i.pillarId)) issues.push(`Content item '${i.id}' references unknown pillar '${i.pillarId}'`);
    if (i.experimentId !== null && !experimentIds.has(i.experimentId)) issues.push(`Content item '${i.id}' references unknown experiment '${i.experimentId}'`);
    if (i.repurposedFromId !== null && !contentIds.has(i.repurposedFromId)) issues.push(`Content item '${i.id}' is repurposed from unknown item '${i.repurposedFromId}'`);
    if (i.budgetLineItemId !== null) {
      const li = o.budgetAllocation.lineItems.find((l) => l.id === i.budgetLineItemId);
      if (!li) issues.push(`Content item '${i.id}' references unknown budget line item '${i.budgetLineItemId}'`);
      else if (li.category !== "content_production") issues.push(`Content item '${i.id}' is funded by non-production line item '${li.id}'`);
    } else if (i.productionCostUsd > 0) {
      issues.push(`Content item '${i.id}' costs $${i.productionCostUsd} but has no funding budget line item`);
    }
    if (i.publishWeek > horizon) issues.push(`Content item '${i.id}' publishes in week ${i.publishWeek}, beyond the ${horizon}-week horizon`);
  });
  o.budgetAllocation.lineItems.forEach((l) => {
    const funded = round2(sum(o.contentPlan.filter((i) => i.budgetLineItemId === l.id).map((i) => i.productionCostUsd)));
    if (funded - l.amountUsd > EPS) issues.push(`Content items funded by '${l.id}' cost $${funded}, more than its $${l.amountUsd}`);
  });

  // ─── Sample copy ───────────────────────────────────────────────────────────
  o.sampleCopy.forEach((c) => {
    if (!channelIds.has(c.channelId)) issues.push(`Sample copy '${c.id}' references unknown channel '${c.channelId}'`);
    else if (c.communityId !== null && !communitiesByChannel.get(c.channelId)?.has(c.communityId)) {
      issues.push(`Sample copy '${c.id}' references community '${c.communityId}' not listed on channel '${c.channelId}'`);
    }
    if (c.contentItemId !== null && !contentIds.has(c.contentItemId)) issues.push(`Sample copy '${c.id}' references unknown content item '${c.contentItemId}'`);
    if (!c.disclosure.trim()) issues.push(`Sample copy '${c.id}' has no affiliation disclosure`);
    c.placeholders.forEach((p) => {
      if (!c.body.includes(p) && !(c.title ?? "").includes(p)) issues.push(`Sample copy '${c.id}' lists placeholder '${p}' that does not appear in the text`);
    });
  });

  // ─── Brand: banned phrases ─────────────────────────────────────────────────
  const banned = ctx.product.profile.brand?.bannedPhrases ?? [];
  if (banned.length) {
    const texts: Array<[string, string]> = [
      ...o.sampleCopy.map((c): [string, string] => [`sampleCopy '${c.id}'`, `${c.title ?? ""}\n${c.body}\n${c.disclosure}`]),
      ...o.contentPlan.map((i): [string, string] => [`content item '${i.id}' title/hook`, `${i.title}\n${i.hook}`]),
      ...pm.pillars.map((p): [string, string] => [`pillar '${p.id}' message`, p.message]),
      ...pm.personaValueProps.map((v): [string, string] => [`value prop '${v.personaId}'`, `${v.headline}\n${v.valueProp}`]),
      ["positioningStatement", pm.positioningStatement],
    ];
    texts.forEach(([where, text]) => {
      const found = bannedPhrasesIn(text, banned);
      if (found.length) issues.push(`Banned brand phrase(s) in ${where}: ${found.join(", ")}`);
    });
  }

  // ─── Budget ────────────────────────────────────────────────────────────────
  const b = o.budgetAllocation;
  const prod = round2(sum(b.lineItems.filter((l) => l.category === "content_production").map((l) => l.amountUsd)));
  const dist = round2(sum(b.lineItems.filter((l) => l.category === "distribution").map((l) => l.amountUsd)));
  if (Math.abs(prod - b.contentProductionTotalUsd) > EPS) issues.push(`contentProductionTotalUsd ${b.contentProductionTotalUsd} ≠ sum of production line items ${prod}`);
  if (Math.abs(dist - b.distributionTotalUsd) > EPS) issues.push(`distributionTotalUsd ${b.distributionTotalUsd} ≠ sum of distribution line items ${dist}`);
  if (Math.abs(prod + dist - b.totalRequestedUsd) > EPS) issues.push(`totalRequestedUsd ${b.totalRequestedUsd} ≠ line items total ${round2(prod + dist)}`);
  const remaining = ctx.product.budget.remainingUsd;
  if (b.totalRequestedUsd - remaining > EPS) issues.push(`totalRequestedUsd $${b.totalRequestedUsd} exceeds remaining monthly budget $${remaining}`);
  if (Math.abs(b.remainingBudgetUsdAtPlanning - remaining) > EPS) issues.push(`remainingBudgetUsdAtPlanning $${b.remainingBudgetUsdAtPlanning} does not match <budget> remaining $${remaining}`);
  if (Math.abs(b.remainingBudgetUsdAtPlanning - b.totalRequestedUsd - b.unallocatedReserveUsd) > EPS) {
    issues.push(`unallocatedReserveUsd ${b.unallocatedReserveUsd} ≠ remaining ${b.remainingBudgetUsdAtPlanning} − requested ${b.totalRequestedUsd}`);
  }
  refs("Budget line item channelId", b.lineItems.map((l) => l.channelId).filter((x): x is string => x !== null), channelIds);
  const expBudget = round2(sum(o.experiments.map((e) => e.budgetUsd)));
  if (expBudget - b.totalRequestedUsd > EPS) issues.push(`Experiments cost $${expBudget}, more than the total requested budget $${b.totalRequestedUsd}`);

  // ─── Experiments ───────────────────────────────────────────────────────────
  o.experiments.forEach((e) => {
    if (!channelIds.has(e.channelId)) issues.push(`Experiment '${e.id}' references unknown channel '${e.channelId}'`);
    refs(`Experiment '${e.id}' contentItemIds`, e.contentItemIds, contentIds);
    if (!e.killCriterion.trim()) issues.push(`Experiment '${e.id}' has no kill criterion`);
    if (!e.successCriterion.trim()) issues.push(`Experiment '${e.id}' has no success criterion`);
    if (e.baseline !== null && e.baseline === e.target) issues.push(`Experiment '${e.id}' target equals its baseline`);
    if (!Number.isFinite(e.target)) issues.push(`Experiment '${e.id}' target is not a finite number`);
  });

  // ─── KPIs ──────────────────────────────────────────────────────────────────
  o.kpis.forEach((k) => {
    if (!Number.isFinite(k.target)) issues.push(`KPI '${k.id}' target is not numeric`);
    if (!k.formula.trim()) issues.push(`KPI '${k.id}' has no formula`);
    if (k.channelId !== null && !channelIds.has(k.channelId)) issues.push(`KPI '${k.id}' references unknown channel '${k.channelId}'`);
  });
  const isLtvCac = (k: { id: string; name: string }) => /ltv\s*[:/-]\s*cac|ltv-to-cac/i.test(`${k.id} ${k.name}`);
  const ltvCac = o.kpis.find(isLtvCac);
  const find = (re: RegExp) => o.kpis.find((k) => !isLtvCac(k) && re.test(`${k.id} ${k.name}`));
  if (!ltvCac) issues.push("KPIs must include LTV:CAC");
  else if (!Number.isFinite(ltvCac.target) || ltvCac.target <= 0) issues.push(`LTV:CAC target must be a positive number (got ${ltvCac.target})`);
  if (!find(/\bcac\b/i)) issues.push("KPIs must include CAC");
  if (!find(/\bltv\b/i)) issues.push("KPIs must include LTV");
  if (!find(/activation/i)) issues.push("KPIs must include an activation KPI");
  if (!o.kpis.some((k) => k.channelId !== null)) issues.push("KPIs must include at least one per-channel ROI/cost KPI (channelId set)");

  // ─── Measurement, calendar, risks, feedback ────────────────────────────────
  refs("trackingEvents.funnelStageId", o.measurementPlan.trackingEvents.map((t) => t.funnelStageId), stageIds);
  refs("Risk channelIds", o.risks.flatMap((r) => r.channelIds), channelIds);
  refs("Calendar contentItemIds", o.calendar.flatMap((w) => w.contentItemIds), contentIds);
  refs("Calendar experimentIds", o.calendar.flatMap((w) => w.experimentIds), experimentIds);
  const weeks = new Set(o.calendar.map((w) => w.week));
  for (let w = 1; w <= horizon; w++) if (!weeks.has(w)) issues.push(`Calendar is missing week ${w}`);
  o.calendar.forEach((w) => {
    if (w.week > horizon) issues.push(`Calendar week ${w.week} is beyond the ${horizon}-week horizon`);
  });
  o.contentPlan.forEach((i) => {
    const wk = o.calendar.find((w) => w.week === i.publishWeek);
    if (wk && !wk.contentItemIds.includes(i.id)) issues.push(`Content item '${i.id}' (week ${i.publishWeek}) is missing from that calendar week`);
  });
  const categories = new Set(o.risks.map((r) => r.category));
  if (!categories.has("platform_tos")) issues.push("Risks must cover platform ToS / community rules");
  if (!categories.has("disclosure_ftc")) issues.push("Risks must cover disclosure (FTC endorsement guidance)");

  // ─── Anti-hallucination ────────────────────────────────────────────────────
  if (ctx.research) {
    const bad = uncitedUrls(citedUrls(o), ctx.research.sources.map((s) => s.url));
    if (bad.length) issues.push(`Cited URLs not present in research sources: ${bad.join(", ")}`);
  }
  const evidence = [...pm.pillars.flatMap((p) => p.proofPoints), ...o.channelStrategy.flatMap((c) => c.evidence)];
  evidence.forEach((e) => {
    if (!e.isAssumption && !e.sourceUrl) issues.push(`Evidence "${e.claim.slice(0, 60)}" is not an assumption but has no sourceUrl`);
  });

  return issues;
}
