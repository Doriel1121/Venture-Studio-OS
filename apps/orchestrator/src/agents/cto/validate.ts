import { duplicateIds, findCycle, uncitedUrls, unknownRefs } from "../common.js";
import { readUpstream } from "../contracts.js";
import type { AgentContext } from "../types.js";
import type { ArchitectureOutput } from "./schema.js";

const STRIDE = [
  "spoofing",
  "tampering",
  "repudiation",
  "information_disclosure",
  "denial_of_service",
  "elevation_of_privilege",
] as const;

/** Reference fields that point at components (by name: componentId, consumerComponentIds, …). relatedIds may list components, ADRs, work items, APIs, or upstream ids. */
const COMPONENT_REF = /component/i;

/**
 * A component and an API sharing an id (models like to call the "links API" component `api-links`) is a labelling
 * clash, not a design choice: every reference field names the kind it points at, so the component is renamed to a
 * `cmp-` id and all component references follow. Both entities and all links are kept.
 */
export function normalizeArchitecture(o: ArchitectureOutput): ArchitectureOutput {
  const apiIds = new Set(o.apis.map((a) => a.id));
  const taken = new Set<string>();
  const walkIds = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walkIds);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (k === "id" && typeof x === "string" ? taken.add(x) : walkIds(x));
  };
  walkIds(o);
  const rename = new Map<string, string>();
  for (const c of o.components) {
    if (!apiIds.has(c.id)) continue;
    let next = `cmp-${c.id.replace(/^api-/, "")}`;
    for (let n = 2; taken.has(next); n++) next = `cmp-${c.id.replace(/^api-/, "")}-${n}`;
    taken.add(next);
    rename.set(c.id, next);
  }
  // Cost totals are sums of the line items.
  const totals = {
    totalMonthlyUsdLaunch: Math.round(o.costEstimate.lineItems.reduce((s, l) => s + l.monthlyUsdLaunch, 0) * 100) / 100,
    totalMonthlyUsdAt10x: Math.round(o.costEstimate.lineItems.reduce((s, l) => s + l.monthlyUsdAt10x, 0) * 100) / 100,
  };
  o = { ...o, costEstimate: { ...o.costEstimate, ...totals } };
  if (!rename.size) return linkProvidedApis(o);
  const remap = (key: string, v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => remap(key, x));
    if (typeof v === "string") return (COMPONENT_REF.test(key) || key === "relatedIds") && rename.has(v) ? rename.get(v) : v;
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(k, x)]));
    return v;
  };
  const out = remap("", o) as ArchitectureOutput;
  out.components = out.components.map((c, i) => (rename.has(o.components[i]!.id) ? { ...c, id: rename.get(o.components[i]!.id)! } : c));
  return linkProvidedApis(out);
}

/** An API names its owner; that owner must list the API. A revision that returns only one of the two fields cannot keep them in sync. */
function linkProvidedApis(o: ArchitectureOutput): ArchitectureOutput {
  const missing = new Map<string, string[]>();
  for (const api of o.apis) {
    const owner = o.components.find((c) => c.id === api.componentId);
    if (!owner || owner.providesApiIds.includes(api.id)) continue;
    missing.set(owner.id, [...(missing.get(owner.id) ?? []), api.id]);
  }
  if (!missing.size) return o;
  return {
    ...o,
    components: o.components.map((c) => {
      const extra = missing.get(c.id);
      return extra ? { ...c, providesApiIds: [...c.providesApiIds, ...extra] } : c;
    }),
  };
}

export function validateArchitecture(o: ArchitectureOutput, ctx: AgentContext): string[] {
  const issues: string[] = [];
  const refs = (label: string, list: string[], known: Iterable<string>) => {
    const bad = unknownRefs(list, known);
    if (bad.length) issues.push(`${label} references unknown id(s): ${bad.join(", ")}`);
  };
  const dups = (label: string, items: Array<{ id: string }>) => {
    const d = duplicateIds(items);
    if (d.length) issues.push(`Duplicate ${label} ids: ${d.join(", ")}`);
  };

  // ─── Ids ────────────────────────────────────────────────────────────────
  // One id space across entity kinds; the message names the kinds that collide so a revision can fix the right one.
  const kinds: Array<[string, Array<{ id: string }>]> = [
    ["component", o.components],
    ["api", o.apis],
    ["work item", o.workItems],
    ["ADR", o.decisions],
    ["entity", o.dataModel.entities],
    ["event flow", o.eventFlows],
    ["external dependency", o.externalDependencies],
  ];
  const owners = new Map<string, string[]>();
  for (const [kind, items] of kinds) for (const { id } of items) owners.set(id, [...(owners.get(id) ?? []), kind]);
  for (const [id, by] of owners) {
    if (by.length > 1) issues.push(`Duplicate id ${id}, used by: ${by.join(", ")}. Ids are shared across components, APIs, work items, ADRs, entities, flows and dependencies: give each its own id with a kind prefix (e.g. cmp-, api-, wi-, adr-, ent-, flow-, dep-)`);
  }
  dups("quality attribute/constraint", [...o.qualityAttributes, ...o.constraints]);
  dups("tech stack", o.techStack);
  dups("threat", o.security.threatModel);
  dups("SLO/alert", [...o.observability.slos, ...o.observability.alerts]);
  dups("capacity assumption/estimate", [...o.capacityPlan.assumptions, ...o.capacityPlan.estimates]);
  dups("failure mode", o.reliability.failureModes);
  dups("cost line", o.costEstimate.lineItems);
  dups("load test", o.testingStrategy.loadTests);
  dups("risk/tech debt/open question", [...o.risks, ...o.technicalDebt, ...o.openQuestions]);

  const componentIds = new Set(o.components.map((c) => c.id));
  const externalIds = new Set(o.externalDependencies.map((e) => e.id));
  const apiById = new Map(o.apis.map((a) => [a.id, a]));
  const entityById = new Map(o.dataModel.entities.map((e) => [e.id, e]));
  const driverIds = new Set([...o.qualityAttributes.map((q) => q.id), ...o.constraints.map((c) => c.id)]);
  const sloIds = new Set(o.observability.slos.map((s) => s.id));
  const workItemIds = new Set(o.workItems.map((w) => w.id));
  const allIds = new Set<string>([
    ...componentIds,
    ...externalIds,
    ...apiById.keys(),
    ...entityById.keys(),
    ...workItemIds,
    ...o.decisions.map((d) => d.id),
    ...o.eventFlows.map((f) => f.id),
  ]);

  // ─── Upstream ───────────────────────────────────────────────────────────
  const prd = readUpstream(ctx, "cpo");
  const design = readUpstream(ctx, "cdo");
  const reqIds = prd ? new Set(prd.requirements.map((r) => r.id)) : null;
  const checkReqs = (label: string, ids: string[]) => {
    if (reqIds) refs(`${label} requirementIds`, ids, reqIds);
  };

  for (const q of o.qualityAttributes) {
    checkReqs(`Quality attribute ${q.id}`, q.requirementIds);
    if (!Number.isFinite(q.target)) issues.push(`Quality attribute ${q.id} target is not a finite number`);
  }
  if ((ctx.product.profile.technical?.constraints.length ?? 0) > 0 && o.constraints.length === 0) {
    issues.push("Product profile lists technical constraints but constraints[] is empty");
  }

  // ─── ADRs ───────────────────────────────────────────────────────────────
  for (const d of o.decisions) {
    refs(`ADR ${d.id} driverIds`, d.driverIds, driverIds);
    if (d.alternatives.length < 2) issues.push(`ADR ${d.id} must compare at least two alternatives`);
  }

  // ─── Components ─────────────────────────────────────────────────────────
  for (const c of o.components) {
    refs(`Component ${c.id} providesApiIds`, c.providesApiIds, apiById.keys());
    refs(`Component ${c.id} consumesApiIds`, c.consumesApiIds, apiById.keys());
    refs(`Component ${c.id} dependsOnComponentIds`, c.dependsOnComponentIds, [...componentIds, ...externalIds]);
    refs(`Component ${c.id} ownedEntityIds`, c.ownedEntityIds, entityById.keys());
    checkReqs(`Component ${c.id}`, c.requirementIds);
    if (design) refs(`Component ${c.id} designScreenIds`, c.designScreenIds, design.screens.map((s) => s.id));
    if (c.requirementIds.length === 0 && !c.enablingRationale?.trim()) {
      issues.push(`Component ${c.id} has no requirementIds and no enablingRationale`);
    }
    for (const apiId of c.providesApiIds) {
      const api = apiById.get(apiId);
      if (api && api.componentId !== c.id) issues.push(`Component ${c.id} lists ${apiId} as provided, but the API belongs to ${api.componentId}`);
    }
    for (const entId of c.ownedEntityIds) {
      const ent = entityById.get(entId);
      if (ent && ent.ownerComponentId !== c.id) issues.push(`Component ${c.id} claims entity ${entId}, but its owner is ${ent.ownerComponentId}`);
    }
  }
  for (const e of o.externalDependencies) refs(`External dependency ${e.id} componentIds`, e.componentIds, componentIds);

  // ─── Data model ─────────────────────────────────────────────────────────
  for (const e of o.dataModel.entities) {
    if (!componentIds.has(e.ownerComponentId)) issues.push(`Entity ${e.id} owner ${e.ownerComponentId} is not a component`);
    const fieldNames = new Set(e.fields.map((f) => f.name));
    if (fieldNames.size !== e.fields.length) issues.push(`Entity ${e.id} has duplicate field names`);
    for (const ix of e.indexes) refs(`Entity ${e.id} index ${ix.name} columns`, ix.columns, fieldNames);
    refs(`Entity ${e.id} relationships`, e.relationships.map((r) => r.toEntityId), entityById.keys());
    const hasPii = e.fields.some((f) => f.pii);
    if (hasPii && e.piiClassification === "none") issues.push(`Entity ${e.id} has PII fields but piiClassification is 'none'`);
  }

  // ─── APIs ───────────────────────────────────────────────────────────────
  for (const a of o.apis) {
    if (!componentIds.has(a.componentId)) issues.push(`API ${a.id} references unknown component ${a.componentId}`);
    const owner = o.components.find((c) => c.id === a.componentId);
    if (owner && !owner.providesApiIds.includes(a.id)) issues.push(`API ${a.id} is not listed in ${a.componentId}.providesApiIds`);
    refs(`API ${a.id} consumerComponentIds`, a.consumerComponentIds, componentIds);
    checkReqs(`API ${a.id}`, a.requirementIds);
    if (a.protocol === "event" && !["PUBLISH", "SUBSCRIBE"].includes(a.method)) {
      issues.push(`API ${a.id} is an event but method is ${a.method} (use PUBLISH/SUBSCRIBE)`);
    }
    if (a.protocol !== "event" && ["PUBLISH", "SUBSCRIBE"].includes(a.method)) {
      issues.push(`API ${a.id} uses ${a.method} but protocol is ${a.protocol}`);
    }
  }

  // ─── Flows ──────────────────────────────────────────────────────────────
  for (const f of o.eventFlows) {
    checkReqs(`Flow ${f.id}`, f.requirementIds);
    const nodes = [...componentIds, ...externalIds];
    refs(`Flow ${f.id} steps`, f.steps.flatMap((s) => [s.fromComponentId, s.toComponentId]), nodes);
    refs(`Flow ${f.id} step apiIds`, f.steps.map((s) => s.apiId).filter((x): x is string => !!x), apiById.keys());
    const orders = f.steps.map((s) => s.order);
    if (orders.some((n, i) => n !== i + 1)) issues.push(`Flow ${f.id} step orders must be 1..${f.steps.length} in sequence`);
    const syncSum = f.steps.filter((s) => s.synchronous).reduce((s, x) => s + x.latencyBudgetMs, 0);
    if (f.criticalPathLatencyBudgetMs > 0 && syncSum > f.criticalPathLatencyBudgetMs + 0.001) {
      issues.push(`Flow ${f.id} synchronous step budgets (${syncSum}ms) exceed criticalPathLatencyBudgetMs (${f.criticalPathLatencyBudgetMs}ms)`);
    }
  }

  // ─── Design coverage ────────────────────────────────────────────────────
  // A screen is served by architecture components and built from the CDO's components. Both id spaces are real.
  const designComponentIds = design?.components.map((c) => c.id) ?? [];
  for (const sc of o.designCoverage) {
    refs(`Design coverage ${sc.screenId} componentIds`, sc.componentIds, [...componentIds, ...designComponentIds]);
    refs(`Design coverage ${sc.screenId} apiIds`, sc.apiIds, apiById.keys());
  }
  if (design) {
    const screenIds = design.screens.map((s) => s.id);
    refs("designCoverage screenId", o.designCoverage.map((s) => s.screenId), screenIds);
    const covered = new Set(o.designCoverage.map((s) => s.screenId));
    const missing = screenIds.filter((s) => !covered.has(s));
    if (missing.length) issues.push(`Design screens not covered by designCoverage: ${missing.join(", ")}`);
  }

  // ─── Security ───────────────────────────────────────────────────────────
  for (const t of o.security.threatModel) {
    if (!componentIds.has(t.componentId)) issues.push(`Threat ${t.id} references unknown component ${t.componentId}`);
  }
  const strideCovered = new Set(o.security.threatModel.map((t) => t.stride));
  const strideMissing = STRIDE.filter((s) => !strideCovered.has(s));
  if (strideMissing.length) issues.push(`STRIDE threat model is missing: ${strideMissing.join(", ")}`);

  // ─── Observability ──────────────────────────────────────────────────────
  for (const m of o.observability.metrics) {
    if (!componentIds.has(m.componentId)) issues.push(`Metric ${m.name} references unknown component ${m.componentId}`);
  }
  for (const s of o.observability.slos) {
    if (!componentIds.has(s.componentId)) issues.push(`SLO ${s.id} references unknown component ${s.componentId}`);
    if (!Number.isFinite(s.target) || s.target <= 0) issues.push(`SLO ${s.id} target must be a positive number`);
    if (s.unit === "percent" && s.target > 100) issues.push(`SLO ${s.id} percent target exceeds 100`);
  }
  for (const a of o.observability.alerts) {
    if (!Number.isFinite(a.threshold)) issues.push(`Alert ${a.id} threshold is not a finite number`);
    if (a.sloId && !sloIds.has(a.sloId)) issues.push(`Alert ${a.id} references unknown SLO ${a.sloId}`);
  }
  const alertedSlos = new Set(o.observability.alerts.map((a) => a.sloId).filter(Boolean));
  const unalerted = [...sloIds].filter((s) => !alertedSlos.has(s));
  if (unalerted.length) issues.push(`SLOs without an alert: ${unalerted.join(", ")}`);

  // ─── Capacity & reliability ─────────────────────────────────────────────
  for (const b of o.capacityPlan.bottlenecks) {
    if (!componentIds.has(b.componentId)) issues.push(`Bottleneck references unknown component ${b.componentId}`);
  }
  for (const f of o.reliability.failureModes) {
    if (!componentIds.has(f.componentId)) issues.push(`Failure mode ${f.id} references unknown component ${f.componentId}`);
  }
  if (o.reliability.rtoMinutes <= 0 || o.reliability.rpoMinutes < 0) issues.push("RTO must be > 0 and RPO >= 0 minutes");

  // ─── Cost ───────────────────────────────────────────────────────────────
  const cost = o.costEstimate;
  for (const l of cost.lineItems) {
    if (l.monthlyUsdLaunch < 0 || l.monthlyUsdAt10x < 0) issues.push(`Cost line ${l.id} is negative`);
    refs(`Cost line ${l.id} componentIds`, l.componentIds, [...componentIds, ...externalIds]);
  }
  const sumLaunch = cost.lineItems.reduce((s, l) => s + l.monthlyUsdLaunch, 0);
  const sum10x = cost.lineItems.reduce((s, l) => s + l.monthlyUsdAt10x, 0);
  const off = (a: number, b: number) => Math.abs(a - b) > Math.max(1, 0.01 * b);
  if (off(cost.totalMonthlyUsdLaunch, sumLaunch)) {
    issues.push(`Cost totalMonthlyUsdLaunch (${cost.totalMonthlyUsdLaunch}) != sum of line items (${round(sumLaunch)})`);
  }
  if (off(cost.totalMonthlyUsdAt10x, sum10x)) {
    issues.push(`Cost totalMonthlyUsdAt10x (${cost.totalMonthlyUsdAt10x}) != sum of line items (${round(sum10x)})`);
  }
  if (cost.totalMonthlyUsdAt10x < cost.totalMonthlyUsdLaunch) issues.push("Cost at 10x is lower than cost at launch");

  // ─── Work items ─────────────────────────────────────────────────────────
  const seen = new Set<string>();
  for (const w of o.workItems) {
    refs(`Work item ${w.id} dependsOn`, w.dependsOn, workItemIds);
    const later = w.dependsOn.filter((d) => workItemIds.has(d) && !seen.has(d));
    if (later.length) issues.push(`Work item ${w.id} depends on ${later.join(", ")} which appear later (list items in dependency order)`);
    if (w.dependsOn.includes(w.id)) issues.push(`Work item ${w.id} depends on itself`);
    if (w.components.length === 0) issues.push(`Work item ${w.id} touches no components`);
    refs(`Work item ${w.id} components`, w.components, componentIds);
    checkReqs(`Work item ${w.id}`, w.requirementIds);
    if (w.complexity === "xl") issues.push(`Work item ${w.id} is xl; split it into PR-sized items`);
    seen.add(w.id);
  }
  const cycle = findCycle(o.workItems);
  if (cycle) issues.push(`Work item dependency cycle: ${cycle.join(" -> ")}`);

  if (prd) {
    const implemented = new Set(o.workItems.flatMap((w) => w.requirementIds));
    const uncovered = prd.requirements.filter((r) => r.priority === "must" && !implemented.has(r.id)).map((r) => r.id);
    if (uncovered.length) issues.push(`PRD must requirements not implemented by any work item: ${uncovered.join(", ")}`);
    const wontBuilt = prd.requirements.filter((r) => r.priority === "wont" && implemented.has(r.id)).map((r) => r.id);
    if (wontBuilt.length) issues.push(`Work items implement requirements the PRD marks 'wont': ${wontBuilt.join(", ")}`);
  }

  // ─── Other references ───────────────────────────────────────────────────
  // A risk is often about a requirement or a screen. Those ids live on the PRD and the design, not in this document.
  const upstreamIds = [
    ...(prd?.requirements.map((r) => r.id) ?? []),
    ...(prd?.nonFunctionalRequirements?.map((n) => n.id) ?? []),
    ...(design?.screens.map((s) => s.id) ?? []),
    ...designComponentIds,
  ];
  for (const r of o.risks) refs(`Risk ${r.id} relatedIds`, r.relatedIds, [...allIds, ...upstreamIds]);

  // ─── Anti-hallucination ─────────────────────────────────────────────────
  if (ctx.research) {
    const cited = o.decisions.flatMap((d) => d.evidence.map((e) => e.sourceUrl));
    const bad = uncitedUrls(cited, ctx.research.sources.map((s) => s.url));
    if (bad.length) issues.push(`Cited URLs not present in research evidence: ${bad.join(", ")}`);
  }
  for (const d of o.decisions) {
    for (const e of d.evidence) {
      if (!e.isAssumption && !e.sourceUrl) issues.push(`ADR ${d.id} has a non-assumption evidence item without a sourceUrl`);
    }
  }

  return issues;
}

const round = (n: number) => Math.round(n * 100) / 100;
