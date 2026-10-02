import { duplicateIds, uncitedUrls, unknownRefs, type Evidence } from "../common.js";
import type { AgentContext } from "../types.js";
import type { ResearchOutput } from "./schema.js";

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Collects every evidence item in the report, labelled with where it lives. */
export function allEvidence(o: ResearchOutput): Array<{ where: string; ev: Evidence }> {
  const out: Array<{ where: string; ev: Evidence }> = [];
  const add = (where: string, list: Evidence[]) => list.forEach((ev, i) => out.push({ where: `${where}.evidence[${i}]`, ev }));
  add("market.tam", o.market.tam.evidence);
  add("market.sam", o.market.sam.evidence);
  add("market.som", o.market.som.evidence);
  o.trends.forEach((t) => add(`trend ${t.id}`, t.evidence));
  o.competitors.forEach((c) => add(`competitor ${c.id}`, c.evidence));
  o.personas.forEach((p) => add(`persona ${p.id}`, p.evidence));
  o.painPoints.forEach((p) => add(`painPoint ${p.id}`, p.evidence));
  return out;
}

/** RICE scores are arithmetic on the other three inputs: computed, not trusted from the model. */
export function normalizeResearch(o: ResearchOutput): ResearchOutput {
  return {
    ...o,
    opportunities: o.opportunities.map((op) => {
      const { reach, impact, confidence, effort } = op.riceScore;
      const score = effort > 0 ? Math.round(((reach * impact * (confidence / 100)) / effort) * 100) / 100 : 0;
      return { ...op, riceScore: { ...op.riceScore, score } };
    }),
  };
}

export function validateResearch(o: ResearchOutput, ctx: AgentContext): string[] {
  const issues: string[] = [];

  // ── ids: uniqueness and format ────────────────────────────────────────────
  const groups: Array<[string, Array<{ id: string }>]> = [
    ["researchQuestions", o.researchQuestions],
    ["trends", o.trends],
    ["competitors", o.competitors],
    ["personas", o.personas],
    ["painPoints", o.painPoints],
    ["jobsToBeDone", o.jobsToBeDone],
    ["opportunities", o.opportunities],
    ["risks", o.risks],
    ["validationPlan", o.validationPlan],
  ];
  const allIds: Array<{ id: string }> = [];
  for (const [name, items] of groups) {
    const dup = duplicateIds(items);
    if (dup.length) issues.push(`Duplicate ${name} ids: ${dup.join(", ")}`);
    const bad = items.filter((i) => !KEBAB.test(i.id)).map((i) => i.id);
    if (bad.length) issues.push(`${name} ids are not kebab-case: ${bad.join(", ")}`);
    allIds.push(...items);
  }
  const crossDup = duplicateIds(allIds).filter((d) => !groups.some(([, items]) => duplicateIds(items).includes(d)));
  if (crossDup.length) issues.push(`Ids reused across different entity types: ${crossDup.join(", ")}`);

  const personaIds = new Set(o.personas.map((p) => p.id));
  const painIds = new Set(o.painPoints.map((p) => p.id));
  const competitorIds = new Set(o.competitors.map((c) => c.id));

  // ── coverage minimums ─────────────────────────────────────────────────────
  if (o.competitors.length < 3) issues.push(`At least 3 competitors required (found ${o.competitors.length})`);
  const profileCompetitors = ctx.product.profile.knownCompetitors.map((c) => c.name.toLowerCase());
  const coveredNames = new Set(o.competitors.map((c) => c.name.toLowerCase()));
  const missingCompetitors = profileCompetitors.filter((n) => !coveredNames.has(n));
  if (missingCompetitors.length) issues.push(`Known competitors from the product profile not analysed: ${missingCompetitors.join(", ")}`);
  const profilePersonas = ctx.product.profile.personas.map((p) => p.id);
  const missingPersonas = profilePersonas.filter((id) => !personaIds.has(id));
  if (missingPersonas.length) issues.push(`Product-profile personas missing (reuse their ids or explain in profileCorrections): ${missingPersonas.join(", ")}`);
  for (const p of o.personas) {
    if (!o.painPoints.some((pp) => pp.personaIds.includes(p.id))) issues.push(`Persona ${p.id} is not affected by any pain point`);
  }

  // ── pain points ───────────────────────────────────────────────────────────
  for (const p of o.painPoints) {
    if (!Number.isInteger(p.severity) || p.severity < 1 || p.severity > 5) issues.push(`Pain point ${p.id}: severity ${p.severity} outside 1-5`);
    if (!Number.isInteger(p.frequency) || p.frequency < 1 || p.frequency > 5) issues.push(`Pain point ${p.id}: frequency ${p.frequency} outside 1-5`);
    const unk = unknownRefs(p.personaIds, personaIds);
    if (unk.length) issues.push(`Pain point ${p.id} references unknown personas: ${unk.join(", ")}`);
    if (p.evidence.length === 0) issues.push(`Pain point ${p.id} has no evidence`);
  }
  const allSeverity5 = o.painPoints.length >= 3 && o.painPoints.every((p) => p.severity === 5);
  if (allSeverity5) issues.push("Every pain point has severity 5 — severity is not discriminating");

  // ── other 1-5 scales ──────────────────────────────────────────────────────
  for (const c of o.competitors) if (c.threatLevel < 1 || c.threatLevel > 5) issues.push(`Competitor ${c.id}: threatLevel outside 1-5`);
  for (const r of o.risks) {
    if (r.likelihood < 1 || r.likelihood > 5 || r.impact < 1 || r.impact > 5) issues.push(`Risk ${r.id}: likelihood/impact outside 1-5`);
  }

  // ── JTBD / opportunities / validation references ──────────────────────────
  for (const j of o.jobsToBeDone) {
    if (!personaIds.has(j.personaId)) issues.push(`Job ${j.id} references unknown persona ${j.personaId}`);
    const unk = unknownRefs(j.painPointIds, painIds);
    if (unk.length) issues.push(`Job ${j.id} references unknown pain points: ${unk.join(", ")}`);
  }
  for (const op of o.opportunities) {
    const unkPain = unknownRefs(op.painPointIds, painIds);
    if (unkPain.length) issues.push(`Opportunity ${op.id} references unknown pain points: ${unkPain.join(", ")}`);
    const unkPersona = unknownRefs(op.personaIds, personaIds);
    if (unkPersona.length) issues.push(`Opportunity ${op.id} references unknown personas: ${unkPersona.join(", ")}`);
    const { reach, impact, confidence, effort, score } = op.riceScore;
    const expected = (reach * impact * (confidence / 100)) / effort;
    if (Math.abs(expected - score) > Math.max(0.5, expected * 0.05)) {
      issues.push(`Opportunity ${op.id}: RICE score ${score} does not match R×I×C/E = ${expected.toFixed(2)}`);
    }
    if (reach > 100) issues.push(`Opportunity ${op.id}: RICE reach must be a percentage 0-100`);
  }
  const knownForHypotheses = new Set<string>([...painIds, ...personaIds, ...o.jobsToBeDone.map((j) => j.id), ...o.opportunities.map((x) => x.id), ...competitorIds, ...o.trends.map((t) => t.id), ...o.risks.map((r) => r.id), "market-tam", "market-sam", "market-som"]);
  for (const h of o.validationPlan) {
    const unk = unknownRefs(h.linkedIds, knownForHypotheses);
    if (unk.length) issues.push(`Hypothesis ${h.id} links unknown ids: ${unk.join(", ")}`);
    if (!/\d/.test(h.successThreshold)) issues.push(`Hypothesis ${h.id}: success threshold has no number`);
  }
  if (!o.validationPlan.some((h) => h.riskiestAssumption)) issues.push("Validation plan does not flag any riskiest assumption");
  const planCost = o.validationPlan.reduce((s, h) => s + h.costUsd, 0);
  if (planCost > ctx.product.budget.remainingUsd) {
    issues.push(`Validation plan costs $${planCost} but only $${ctx.product.budget.remainingUsd} of budget remains`);
  }

  // ── positioning map ───────────────────────────────────────────────────────
  const placements = o.competitiveLandscape.positioningAxes.placements.map((p) => p.competitorId);
  const unkPlaced = unknownRefs(placements, [...competitorIds, "us"]);
  if (unkPlaced.length) issues.push(`Positioning map places unknown competitors: ${unkPlaced.join(", ")}`);
  if (!placements.includes("us")) issues.push("Positioning map does not place 'us'");

  // ── market sizing sanity ──────────────────────────────────────────────────
  const { tam, sam, som } = o.market;
  for (const [name, e] of [["TAM", tam], ["SAM", sam], ["SOM", som]] as const) {
    if (!(e.low <= e.value && e.value <= e.high)) issues.push(`${name}: expected low ≤ value ≤ high (got ${e.low} / ${e.value} / ${e.high})`);
  }
  if (tam.unit === sam.unit && tam.value < sam.value) issues.push(`TAM (${tam.value}) is smaller than SAM (${sam.value})`);
  if (sam.unit === som.unit && sam.value < som.value) issues.push(`SAM (${sam.value}) is smaller than SOM (${som.value})`);
  if (tam.unit === som.unit && tam.value < som.value) issues.push(`TAM (${tam.value}) is smaller than SOM (${som.value})`);
  if (sam.unit === som.unit && sam.value > 0 && som.value / sam.value > 0.25) {
    issues.push(`SOM is ${Math.round((som.value / sam.value) * 100)}% of SAM — implausible for a new entrant`);
  }

  // ── evidence integrity (anti-hallucination) ───────────────────────────────
  const evidence = allEvidence(o);
  for (const { where, ev } of evidence) {
    if (!ev.isAssumption && !ev.sourceUrl) issues.push(`${where}: non-assumption evidence without sourceUrl`);
    if (ev.isAssumption && ev.sourceUrl) issues.push(`${where}: evidence marked as assumption but cites ${ev.sourceUrl}`);
    if (ev.isAssumption && ev.confidence === "high") issues.push(`${where}: assumptions cannot have high confidence`);
  }
  if (ctx.research) {
    const bad = uncitedUrls(
      evidence.filter((e) => !e.ev.isAssumption).map((e) => e.ev.sourceUrl),
      ctx.research.sources.map((s) => s.url),
    );
    if (bad.length) issues.push(`Evidence cites URLs not present in the research sources: ${bad.join(", ")}`);
    const cited = new Set(evidence.map((e) => e.ev.sourceUrl).filter((u): u is string => !!u));
    if (o.methodology.sourcesConsulted > ctx.research.sources.length) {
      issues.push(`methodology.sourcesConsulted (${o.methodology.sourcesConsulted}) exceeds the ${ctx.research.sources.length} research sources provided`);
    }
    if (ctx.research.sources.length > 0 && cited.size === 0) issues.push("Research evidence was provided but no evidence item cites a source");
  }

  return issues;
}
