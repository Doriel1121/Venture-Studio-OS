import { duplicateIds, findCycle, uncitedUrls, unknownRefs } from "../common.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import type { PrdOutput } from "./schema.js";

const RICE_IMPACT_SCALE = [0.25, 0.5, 1, 2, 3];

/** Expected RICE score for the given inputs. */
export function riceScore(reach: number, impact: number, confidence: number, effortPersonWeeks: number): number {
  return effortPersonWeeks > 0 ? (reach * impact * confidence) / effortPersonWeeks : 0;
}

/** Collects every http(s) URL found anywhere inside an unknown value (used to allow research-artifact citations). */
function collectUrls(value: unknown, out: Set<string>, depth = 0): Set<string> {
  if (depth > 8 || value == null) return out;
  if (typeof value === "string") {
    if (/^https?:\/\//i.test(value)) out.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collectUrls(v, out, depth + 1);
  } else if (typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectUrls(v, out, depth + 1);
  }
  return out;
}

/** RICE scores are arithmetic on reach, impact, confidence and effort: computed (1 decimal), not trusted. */
export function normalizePrd(o: PrdOutput): PrdOutput {
  return {
    ...o,
    requirements: o.requirements.map((r) => ({ ...r, rice: { ...r.rice, score: Math.round(riceScore(r.rice.reach, r.rice.impact, r.rice.confidence, r.rice.effortPersonWeeks) * 10) / 10 } })),
  };
}

export function validatePrd(o: PrdOutput, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const research = readUpstream(ctx, "researcher");

  const reqIds = new Set(o.requirements.map((r) => r.id));
  const metricIds = new Set(o.successMetrics.map((m) => m.id));
  const phaseIds = new Set(o.releasePhases.map((p) => p.id));
  const nfrIds = new Set(o.nonFunctionalRequirements.map((n) => n.id));
  const eventNames = new Set(o.analyticsEvents.map((e) => e.name));
  const targetPersonas = new Set(o.targetPersonaIds);

  // ─── Duplicate ids ──────────────────────────────────────────────────────────
  const collections: Array<[string, Array<{ id: string }>]> = [
    ["requirement", o.requirements],
    ["user story", o.userStories],
    ["success metric", o.successMetrics],
    ["goal", o.goals],
    ["non-goal", o.nonGoals],
    ["user flow", o.userFlows],
    ["NFR", o.nonFunctionalRequirements],
    ["release phase", o.releasePhases],
    ["dependency", o.dependencies],
    ["risk", o.risks],
    ["assumption", o.assumptions],
    ["open question", o.openQuestions],
  ];
  for (const [label, items] of collections) {
    for (const d of duplicateIds(items)) issues.push(`Duplicate ${label} id "${d}"`);
  }
  const allIds = collections.flatMap(([, items]) => items.map((i) => i.id));
  const crossDup = duplicateIds(allIds.map((id) => ({ id }))).filter(
    (d) => !collections.some(([, items]) => duplicateIds(items).includes(d)),
  );
  for (const d of crossDup) issues.push(`Id "${d}" is used by more than one kind of entity`);
  for (const d of duplicateIds(o.analyticsEvents.map((e) => ({ id: e.name })))) issues.push(`Duplicate analytics event "${d}"`);
  const acIds = o.requirements.flatMap((r) => r.acceptanceCriteria.map((a) => ({ id: a.id })));
  for (const d of duplicateIds(acIds)) issues.push(`Duplicate acceptance criterion id "${d}"`);
  for (const d of duplicateIds(o.targetPersonaIds.map((id) => ({ id })))) issues.push(`targetPersonaIds lists "${d}" twice`);

  // ─── Upstream consistency (research) ────────────────────────────────────────
  if (ctx.upstream.researcher && !research) {
    issues.push("Research artifact is present but does not satisfy ResearchContract; PRD traceability cannot be verified");
  }
  if (!ctx.upstream.researcher && o.inputBasis.researchAvailable) {
    issues.push("inputBasis.researchAvailable is true but no research artifact was provided");
  }
  if (ctx.upstream.researcher && !o.inputBasis.researchAvailable) {
    issues.push("inputBasis.researchAvailable is false but a research artifact was provided");
  }
  if (research) {
    const personaIds = research.personas.map((p) => p.id);
    const painIds = research.painPoints.map((p) => p.id);
    const compIds = research.competitors.map((c) => c.id);
    for (const p of unknownRefs(o.targetPersonaIds, personaIds)) issues.push(`Target persona "${p}" is not a research persona`);
    for (const p of unknownRefs(o.problem.affectedPersonaIds, personaIds)) issues.push(`problem.affectedPersonaIds: unknown research persona "${p}"`);
    for (const p of unknownRefs(o.problem.painPointIds, painIds)) issues.push(`problem.painPointIds: unknown research pain point "${p}"`);
    for (const c of unknownRefs(o.positioning.competitorIds, compIds)) issues.push(`positioning.competitorIds: unknown research competitor "${c}"`);
    for (const r of o.requirements) {
      for (const p of unknownRefs(r.painPointIds, painIds)) issues.push(`Requirement "${r.id}" links unknown research pain point "${p}"`);
    }
    if (o.problem.painPointIds.length === 0) issues.push("problem.painPointIds is empty although research pain points exist");
    const linkedPain = new Set([...o.problem.painPointIds, ...o.requirements.flatMap((r) => r.painPointIds)]);
    const severe = research.painPoints.filter((p) => p.severity >= Math.max(...research.painPoints.map((x) => x.severity)) && !linkedPain.has(p.id));
    for (const p of severe) issues.push(`Highest-severity research pain point "${p.id}" is not addressed by the problem or any requirement`);
  }

  // ─── Personas ───────────────────────────────────────────────────────────────
  for (const p of unknownRefs(o.problem.affectedPersonaIds, targetPersonas)) issues.push(`problem.affectedPersonaIds "${p}" is not a target persona`);
  for (const r of o.requirements) {
    for (const p of unknownRefs(r.personaIds, targetPersonas)) issues.push(`Requirement "${r.id}" references non-target persona "${p}"`);
  }
  for (const s of o.userStories) {
    if (!targetPersonas.has(s.personaId)) issues.push(`User story "${s.id}" persona "${s.personaId}" is not in targetPersonaIds`);
  }
  for (const f of o.userFlows) {
    if (!targetPersonas.has(f.personaId)) issues.push(`User flow "${f.id}" persona "${f.personaId}" is not in targetPersonaIds`);
  }
  for (const t of o.pricingHypothesis.tiers) {
    for (const p of unknownRefs(t.targetPersonaIds, targetPersonas)) issues.push(`Pricing tier "${t.name}" references non-target persona "${p}"`);
    for (const r of unknownRefs(t.includedRequirementIds, reqIds)) issues.push(`Pricing tier "${t.name}" references unknown requirement "${r}"`);
  }

  // ─── Requirements ───────────────────────────────────────────────────────────
  const storyCovered = new Set(o.userStories.flatMap((s) => s.requirementIds));
  for (const r of o.requirements) {
    for (const d of unknownRefs(r.dependsOn, reqIds)) issues.push(`Requirement "${r.id}" depends on unknown requirement "${d}"`);
    if (r.dependsOn.includes(r.id)) issues.push(`Requirement "${r.id}" depends on itself`);
    for (const m of unknownRefs(r.metricIds, metricIds)) issues.push(`Requirement "${r.id}" references unknown metric "${m}"`);
    if (r.priority === "must") {
      if (!storyCovered.has(r.id)) issues.push(`Must requirement "${r.id}" is not covered by any user story`);
      if (r.acceptanceCriteria.length < 2) issues.push(`Must requirement "${r.id}" needs at least 2 acceptance criteria (has ${r.acceptanceCriteria.length})`);
    }
    if (r.priority !== "wont" && r.metricIds.length === 0) issues.push(`Requirement "${r.id}" is not linked to any success metric`);
    for (const ac of r.acceptanceCriteria) {
      if (!ac.given.trim() || !ac.when.trim() || !ac.then.trim()) issues.push(`Acceptance criterion "${ac.id}" of "${r.id}" has an empty Given/When/Then clause`);
    }
    const { reach, impact, confidence, effortPersonWeeks, score } = r.rice;
    if (!RICE_IMPACT_SCALE.includes(impact)) issues.push(`Requirement "${r.id}" RICE impact ${impact} is not on the 0.25/0.5/1/2/3 scale`);
    if (confidence < 0 || confidence > 1) issues.push(`Requirement "${r.id}" RICE confidence ${confidence} must be within 0-1`);
    if (reach < 0) issues.push(`Requirement "${r.id}" RICE reach must be >= 0`);
    if (effortPersonWeeks <= 0) issues.push(`Requirement "${r.id}" RICE effort must be > 0`);
    const expected = riceScore(reach, impact, confidence, effortPersonWeeks);
    const tolerance = Math.max(0.05 * expected, 0.1);
    if (Math.abs(score - expected) > tolerance) {
      issues.push(`Requirement "${r.id}" RICE score ${score} does not match reach*impact*confidence/effort = ${expected.toFixed(1)}`);
    }
  }
  const reachUnits = new Set(o.requirements.map((r) => r.rice.reachUnit.trim().toLowerCase()));
  if (reachUnits.size > 1) issues.push(`RICE reach uses ${reachUnits.size} different units; use one unit so scores are comparable`);
  const cycle = findCycle(o.requirements);
  if (cycle) issues.push(`Requirement dependency cycle: ${cycle.join(" -> ")}`);
  if (!o.requirements.some((r) => r.priority === "must")) issues.push("No requirement is marked 'must'");
  if (o.requirements.length >= 4 && o.requirements.every((r) => r.priority === "must")) {
    issues.push("Every requirement is 'must' — MoSCoW prioritisation is not being applied");
  }

  // ─── User stories & flows ───────────────────────────────────────────────────
  for (const s of o.userStories) {
    for (const r of unknownRefs(s.requirementIds, reqIds)) issues.push(`User story "${s.id}" references unknown requirement "${r}"`);
  }
  for (const f of o.userFlows) {
    for (const r of unknownRefs(f.requirementIds, reqIds)) issues.push(`User flow "${f.id}" references unknown requirement "${r}"`);
    const orders = f.steps.map((s) => s.order);
    const sorted = [...orders].sort((a, b) => a - b);
    if (new Set(orders).size !== orders.length || sorted.some((v, i) => v !== i + 1)) {
      issues.push(`User flow "${f.id}" step order must be 1..${orders.length} without gaps or duplicates`);
    }
  }

  // ─── Metrics, goals, analytics ──────────────────────────────────────────────
  const types = o.successMetrics.map((m) => m.type);
  const northStars = types.filter((t) => t === "north_star").length;
  if (northStars !== 1) issues.push(`Expected exactly 1 north_star metric, found ${northStars}`);
  if (!types.includes("guardrail")) issues.push("No guardrail metric defined");
  for (const m of o.successMetrics) {
    if (!Number.isFinite(m.target)) issues.push(`Metric "${m.id}" target is not a finite number`);
    if (m.baseline !== null && m.baseline === m.target && (m.direction === "increase" || m.direction === "decrease")) {
      issues.push(`Metric "${m.id}" target equals its baseline although direction is "${m.direction}"`);
    }
    if (m.baseline !== null && m.direction === "increase" && m.target < m.baseline) issues.push(`Metric "${m.id}" should increase but target < baseline`);
    if (m.baseline !== null && m.direction === "decrease" && m.target > m.baseline) issues.push(`Metric "${m.id}" should decrease but target > baseline`);
    if (/%|percent/i.test(m.unit) && (m.target < 0 || m.target > 100)) issues.push(`Metric "${m.id}" percentage target ${m.target} is outside 0-100`);
    for (const e of unknownRefs(m.instrumentationEvents, eventNames)) issues.push(`Metric "${m.id}" is fed by undefined analytics event "${e}"`);
  }
  for (const g of o.goals) {
    for (const m of unknownRefs(g.metricIds, metricIds)) issues.push(`Goal "${g.id}" references unknown metric "${m}"`);
  }
  for (const e of o.analyticsEvents) {
    for (const m of unknownRefs(e.metricIds, metricIds)) issues.push(`Analytics event "${e.name}" feeds unknown metric "${m}"`);
    if (!/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(e.name)) issues.push(`Analytics event "${e.name}" should be snake_case object_action`);
  }
  const fedMetrics = new Set(o.analyticsEvents.flatMap((e) => e.metricIds));
  for (const m of o.successMetrics) {
    if (!fedMetrics.has(m.id)) issues.push(`Metric "${m.id}" is not fed by any analytics event`);
  }

  // ─── NFRs ───────────────────────────────────────────────────────────────────
  for (const n of o.nonFunctionalRequirements) {
    for (const r of unknownRefs(n.relatedRequirementIds, reqIds)) issues.push(`NFR "${n.id}" references unknown requirement "${r}"`);
  }
  const nfrCats = new Set(o.nonFunctionalRequirements.map((n) => n.category));
  for (const c of ["performance", "security", "privacy", "accessibility"] as const) {
    if (!nfrCats.has(c)) issues.push(`No non-functional requirement covers "${c}"`);
  }

  // ─── Release plan ───────────────────────────────────────────────────────────
  const phased = new Map<string, string[]>();
  for (const p of o.releasePhases) {
    for (const r of unknownRefs(p.requirementIds, reqIds)) issues.push(`Release phase "${p.id}" references unknown requirement "${r}"`);
    for (const n of unknownRefs(p.nfrIds, nfrIds)) issues.push(`Release phase "${p.id}" references unknown NFR "${n}"`);
    for (const r of p.requirementIds) phased.set(r, [...(phased.get(r) ?? []), p.id]);
    if (p.targetDate !== null && Number.isNaN(Date.parse(p.targetDate))) issues.push(`Release phase "${p.id}" targetDate "${p.targetDate}" is not an ISO date`);
  }
  for (const [r, phases] of phased) {
    if (phases.length > 1) issues.push(`Requirement "${r}" is first-delivered in multiple phases: ${phases.join(", ")}`);
  }
  for (const r of o.requirements) {
    if (r.priority === "must" && !phased.has(r.id)) issues.push(`Must requirement "${r.id}" is not scheduled in any release phase`);
    if (r.priority === "wont" && phased.has(r.id)) issues.push(`Won't requirement "${r.id}" is scheduled in a release phase`);
  }
  const phaseIndex = new Map<string, number>();
  o.releasePhases.forEach((p, i) => p.requirementIds.forEach((r) => phaseIndex.set(r, i)));
  for (const r of o.requirements) {
    const mine = phaseIndex.get(r.id);
    if (mine === undefined) continue;
    for (const d of r.dependsOn) {
      const dep = phaseIndex.get(d);
      if (dep !== undefined && dep > mine) issues.push(`Requirement "${r.id}" ships before its dependency "${d}"`);
    }
  }
  const dates = o.releasePhases.map((p) => p.targetDate).filter((d): d is string => d !== null && !Number.isNaN(Date.parse(d)));
  if (dates.some((d, i) => i > 0 && Date.parse(d) < Date.parse(dates[i - 1] ?? d))) issues.push("Release phase target dates are not in chronological order");

  // ─── Dependencies, assumptions, questions ───────────────────────────────────
  for (const d of o.dependencies) {
    for (const r of unknownRefs(d.requirementIds, reqIds)) issues.push(`Dependency "${d.id}" references unknown requirement "${r}"`);
  }
  for (const a of o.assumptions) {
    if (!phaseIds.has(a.validateBy) && Number.isNaN(Date.parse(a.validateBy))) {
      issues.push(`Assumption "${a.id}" validateBy "${a.validateBy}" is neither a release phase id nor an ISO date`);
    }
  }
  for (const q of o.openQuestions) {
    if (q.neededBy !== null && !phaseIds.has(q.neededBy) && Number.isNaN(Date.parse(q.neededBy))) {
      issues.push(`Open question "${q.id}" neededBy "${q.neededBy}" is neither a release phase id nor an ISO date`);
    }
  }

  // ─── Evidence / anti-hallucination ──────────────────────────────────────────
  for (const e of o.problem.evidence) {
    if (e.sourceUrl && e.isAssumption) issues.push(`Evidence "${e.claim.slice(0, 60)}" cites a URL but is marked as an assumption`);
    if (!e.sourceUrl && !e.isAssumption) issues.push(`Evidence "${e.claim.slice(0, 60)}" has no source and must be marked isAssumption=true`);
  }
  if (ctx.research) {
    const allowed = [...ctx.research.sources.map((s) => s.url), ...collectUrls(ctx.upstream.researcher?.output, new Set())];
    for (const u of uncitedUrls(o.problem.evidence.map((e) => e.sourceUrl), allowed)) {
      issues.push(`Cited URL not found in research evidence: ${u}`);
    }
  }

  return issues;
}
