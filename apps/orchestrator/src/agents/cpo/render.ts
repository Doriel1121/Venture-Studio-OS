import { md } from "../common.js";
import type { PrdOutput } from "./schema.js";

const list = (xs: string[]) => (xs.length ? xs.join(", ") : "—");
const PRIORITY_ORDER = { must: 0, should: 1, could: 2, wont: 3 } as const;

export function renderPrd(o: PrdOutput): string {
  const reqs = [...o.requirements].sort(
    (a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.rice.score - a.rice.score,
  );
  const p = o.positioning;
  const out: string[] = [];

  out.push(`# ${o.title}`, "", `**Version:** ${o.version} · **Status:** ${o.status}`, "");
  out.push("## Executive summary", "", o.executiveSummary, "");
  out.push(
    "### Input basis",
    "",
    `${o.inputBasis.summary} Research artifact available: **${o.inputBasis.researchAvailable ? "yes" : "no"}**.`,
    "",
    "**Limitations**",
    "",
    md.list(o.inputBasis.limitations),
    "",
  );

  out.push("## Problem", "", `> ${o.problem.statement}`, "");
  out.push(`**Who has it:** ${list(o.problem.affectedPersonaIds)} · **Pain points:** ${list(o.problem.painPointIds)}`, "");
  out.push(`**Cost of the problem:** ${o.problem.costOfProblem}`, "", `**Why now:** ${o.problem.whyNow}`, "");
  out.push("**Current alternatives**", "", md.list(o.problem.currentAlternatives), "");
  out.push(
    "### Evidence",
    "",
    md.table(
      ["Claim", "Source", "Confidence", "Type"],
      o.problem.evidence.map((e) => [e.claim, e.sourceUrl, e.confidence, e.isAssumption ? "assumption" : "evidence"]),
    ),
    "",
  );

  out.push("## Goals and non-goals", "", md.table(["Goal", "Description", "Metrics"], o.goals.map((g) => [g.id, g.description, list(g.metricIds)])), "");
  out.push(
    "### Out of scope",
    "",
    md.table(["Non-goal", "Description", "Rationale", "Revisit when"], o.nonGoals.map((n) => [n.id, n.description, n.rationale, n.revisitTrigger])),
    "",
  );

  out.push(
    "## Target personas and positioning",
    "",
    `**Target personas:** ${list(o.targetPersonaIds)}`,
    "",
    `**For** ${p.forTarget} **who** ${p.who}, **${p.productName}** is ${p.category} **that** ${p.that}. **Unlike** ${p.unlike}, **our product** ${p.ourProduct}.`,
    "",
    `Competitors referenced: ${list(p.competitorIds)}`,
    "",
  );

  out.push(
    "## Success metrics",
    "",
    md.table(
      ["Id", "Metric", "Type", "Baseline", "Target", "Direction", "Timeframe"],
      o.successMetrics.map((m) => [m.id, m.name, m.type, m.baseline === null ? "to establish" : `${m.baseline} ${m.unit}`, `${m.target} ${m.unit}`, m.direction, m.timeframe]),
    ),
    "",
  );
  for (const m of o.successMetrics) {
    out.push(`- **${m.id}** — ${m.definition} Formula: \`${m.formula}\`. Source: ${m.measurementSource}. Events: ${list(m.instrumentationEvents)}.`);
  }
  out.push("");

  out.push(
    "## Requirements",
    "",
    md.table(
      ["Id", "Title", "Priority", "Category", "RICE", "Pain points", "Depends on"],
      reqs.map((r) => [r.id, r.title, r.priority.toUpperCase(), r.category, r.rice.score, list(r.painPointIds), list(r.dependsOn)]),
    ),
    "",
  );
  for (const r of reqs) {
    out.push(`### ${r.id} — ${r.title} (${r.priority.toUpperCase()})`, "", r.description, "", `**Rationale:** ${r.rationale}`, "");
    out.push(
      `**RICE:** reach ${r.rice.reach} ${r.rice.reachUnit} × impact ${r.rice.impact} × confidence ${r.rice.confidence} ÷ effort ${r.rice.effortPersonWeeks} pw = **${r.rice.score}** · **Personas:** ${list(r.personaIds)} · **Metrics:** ${list(r.metricIds)}`,
      "",
      "**Acceptance criteria**",
      "",
      md.list(r.acceptanceCriteria.map((a) => `\`${a.id}\` **Given** ${a.given}, **when** ${a.when}, **then** ${a.then}.`)),
      "",
    );
  }

  out.push("## User stories", "");
  for (const s of o.userStories) {
    out.push(
      `### ${s.id} (${s.priority.toUpperCase()}, ${s.personaId})`,
      "",
      `As a ${s.asA}, I want ${s.iWant}, so that ${s.soThat}.`,
      "",
      `Requirements: ${list(s.requirementIds)}`,
      "",
      md.list(s.acceptanceCriteria),
      "",
    );
  }

  out.push("## User flows", "");
  for (const f of o.userFlows) {
    out.push(`### ${f.name} (\`${f.id}\`)`, "", `**Persona:** ${f.personaId} · **Trigger:** ${f.trigger} · **Requirements:** ${list(f.requirementIds)}`, "");
    out.push(md.table(["#", "Actor", "Action", "Outcome"], [...f.steps].sort((a, b) => a.order - b.order).map((s) => [s.order, s.actor, s.action, s.outcome])), "");
    out.push("**Edge cases**", "", md.table(["Condition", "Expected behaviour"], f.edgeCases.map((e) => [e.condition, e.expectedBehavior])), "");
    out.push(`**Success state:** ${f.successState}`, "");
  }

  out.push(
    "## Non-functional requirements",
    "",
    md.table(
      ["Id", "Category", "Requirement", "Threshold", "Verification", "Priority"],
      o.nonFunctionalRequirements.map((n) => [n.id, n.category, `${n.title}: ${n.requirement}`, n.threshold, n.measurement, n.priority]),
    ),
    "",
  );

  out.push(
    "## Analytics events",
    "",
    md.table(
      ["Event", "Trigger", "Properties", "Feeds metrics"],
      o.analyticsEvents.map((e) => [
        `\`${e.name}\``,
        e.trigger,
        e.properties.map((pr) => `${pr.name}:${pr.type}${pr.containsPii ? " (PII)" : ""}`).join(", "),
        list(e.metricIds),
      ]),
    ),
    "",
  );

  out.push("## Release plan", "");
  for (const ph of o.releasePhases) {
    out.push(
      `### ${ph.name} (\`${ph.id}\`) — ${ph.durationWeeks} weeks, target ${ph.targetDate ?? "not committed"}`,
      "",
      `**Goal:** ${ph.goal}`,
      "",
      `**Audience:** ${ph.audience} · **Requirements:** ${list(ph.requirementIds)} · **Gating NFRs:** ${list(ph.nfrIds)}`,
      "",
      "**Exit criteria**",
      "",
      md.list(ph.exitCriteria),
      "",
    );
  }

  const ph = o.pricingHypothesis;
  out.push(
    "## Pricing and packaging hypothesis",
    "",
    `**Model:** ${ph.model} · **Value metric:** ${ph.valueMetric} · **Confidence:** ${ph.confidence}`,
    "",
    md.table(
      ["Tier", "Price / month", "Personas", "Limits", "Includes"],
      ph.tiers.map((t) => [t.name, t.priceMonthlyUsd === null ? "custom" : `$${t.priceMonthlyUsd}`, list(t.targetPersonaIds), t.limits.join("; "), list(t.includedRequirementIds)]),
    ),
    "",
    `**Rationale:** ${ph.rationale}`,
    "",
    `**Validation plan:** ${ph.validationPlan}`,
    "",
  );

  out.push(
    "## Dependencies and integrations",
    "",
    md.table(["Id", "Name", "Type", "Requirements", "Risk", "Fallback"], o.dependencies.map((d) => [d.id, d.name, d.type, list(d.requirementIds), d.risk, d.fallback])),
    "",
    "## Risks",
    "",
    md.table(
      ["Id", "Category", "Risk", "Likelihood", "Impact", "Mitigation", "Early warning", "Owner"],
      o.risks.map((r) => [r.id, r.category, r.description, r.likelihood, r.impact, r.mitigation, r.earlyWarningSignal, r.ownerRole]),
    ),
    "",
    "## Assumptions",
    "",
    md.table(
      ["Id", "Assumption", "Risk if wrong", "Validation", "By", "Confidence"],
      o.assumptions.map((a) => [a.id, a.statement, a.riskIfWrong, a.validationMethod, a.validateBy, a.confidence]),
    ),
    "",
    "## Open questions",
    "",
    md.table(["Id", "Question", "Owner", "Blocking", "Needed by"], o.openQuestions.map((q) => [q.id, q.question, q.ownerRole, q.blocking ? "yes" : "no", q.neededBy])),
    "",
    "## Prioritization rationale",
    "",
    o.prioritizationRationale,
    "",
    "## Handoff",
    "",
    "**Design (CDO)**",
    "",
    md.list(o.handoff.forDesign),
    "",
    "**Engineering (CTO)**",
    "",
    md.list(o.handoff.forEngineering),
    "",
    "**Marketing (CMO)**",
    "",
    md.list(o.handoff.forMarketing),
    "",
  );

  return out.join("\n");
}
