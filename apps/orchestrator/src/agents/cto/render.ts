import { md, topoSort } from "../common.js";
import type { ArchitectureOutput } from "./schema.js";

const join = (xs: string[]) => (xs.length ? xs.join(", ") : "—");
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function renderArchitecture(o: ArchitectureOutput): string {
  const s: string[] = [];
  s.push("# Architecture", "", o.executiveSummary, "");

  s.push("## Architecture style", "", `**${o.architectureStyle.style.replace(/_/g, " ")}** — ${o.architectureStyle.rationale}`, "");
  s.push("```mermaid", o.architectureStyle.contextDiagram, "```", "");

  s.push("## Architectural drivers", "");
  s.push(
    md.table(
      ["Id", "Attribute", "Priority", "Target", "Metric", "Measured by", "Requirements"],
      o.qualityAttributes.map((q) => [q.id, q.attribute, q.priority, `${q.target} ${q.unit}`, q.metric, q.measurement, join(q.requirementIds)]),
    ),
    "",
  );
  s.push("### Scenarios", "", md.list(o.qualityAttributes.map((q) => `**${q.id}**: ${q.scenario}`)), "");
  s.push("### Constraints", "", md.table(["Id", "Constraint", "Source", "Implication"], o.constraints.map((c) => [c.id, c.constraint, c.source, c.architecturalImplication])), "");

  s.push("## Tech stack", "");
  s.push(
    md.table(
      ["Layer", "Choice", "Version policy", "Rationale", "Alternatives", "License", "Managed"],
      o.techStack.map((t) => [t.layer, t.choice, t.versionPolicy, t.rationale, t.alternativesConsidered.join("; "), t.license, t.managedService ? "yes" : "no"]),
    ),
    "",
  );

  s.push("## Architecture decision records", "");
  for (const d of o.decisions) {
    s.push(`### ${d.id}: ${d.title}`, "", `*Status:* ${d.status} · *Reversibility:* ${d.reversibility.replace(/_/g, " ")} · *Confidence:* ${d.confidence} · *Drivers:* ${join(d.driverIds)}`, "");
    s.push(`**Context.** ${d.context}`, "", `**Decision.** ${d.decision}`, "");
    s.push(md.table(["Option", "Pros", "Cons", "Outcome"], d.alternatives.map((a) => [a.option, a.pros.join("; "), a.cons.join("; "), a.whyNotChosen])), "");
    s.push("**Consequences (+)**", "", md.list(d.consequencesPositive), "", "**Consequences (−)**", "", md.list(d.consequencesNegative), "");
    s.push(`**Revisit when:** ${d.revisitTrigger}`, "");
    if (d.evidence.length) {
      s.push(md.list(d.evidence.map((e) => `${e.claim} (${e.sourceUrl ?? "assumption"}, ${e.confidence} confidence)`)), "");
    }
  }

  s.push("## Components", "");
  s.push(
    md.table(
      ["Id", "Name", "Type", "Tech", "Stateful", "Requirements", "Screens"],
      o.components.map((c) => [c.id, c.name, c.type, c.tech, c.statefulness, join(c.requirementIds), join(c.designScreenIds)]),
    ),
    "",
  );
  for (const c of o.components) {
    s.push(`### ${c.name} (\`${c.id}\`)`, "", c.responsibility, "");
    s.push(
      md.list([
        `**Owns:** ${join(c.ownedEntityIds)}`,
        `**Provides:** ${join(c.providesApiIds)}`,
        `**Consumes:** ${join(c.consumesApiIds)}`,
        `**Depends on:** ${join(c.dependsOnComponentIds)}`,
        `**Scaling:** ${c.scalingStrategy}`,
        ...(c.enablingRationale ? [`**Enabling rationale:** ${c.enablingRationale}`] : []),
      ]),
      "",
    );
  }
  s.push("### External dependencies", "", md.table(["Id", "Name", "Purpose", "Used by", "If down", "Fallback"], o.externalDependencies.map((e) => [e.id, e.name, e.purpose, join(e.componentIds), e.failureImpact, e.fallback])), "");

  s.push("## Data model", "", `**Multi-tenancy:** ${o.dataModel.multiTenancy}`, "", `**Migrations:** ${o.dataModel.migrationStrategy}`, "");
  for (const e of o.dataModel.entities) {
    s.push(`### \`${e.name}\` (${e.id})`, "", e.description, "");
    s.push(md.list([
      `**Owner:** ${e.ownerComponentId} · **Storage:** ${e.storage} · **Tenant scoped:** ${e.tenantScoped ? "yes" : "no"} · **PII:** ${e.piiClassification}`,
      `**Retention:** ${e.retention}`,
      `**Rows at 10x:** ${e.estimatedRowsAt10x.toLocaleString("en-US")}`,
    ]), "");
    s.push(md.table(["Field", "Type", "Null", "Constraints", "PII"], e.fields.map((f) => [f.name, f.type, f.nullable ? "yes" : "no", f.constraints, f.pii ? "yes" : ""])), "");
    if (e.indexes.length) s.push(md.table(["Index", "Columns", "Unique", "Purpose"], e.indexes.map((i) => [i.name, i.columns.join(", "), i.unique ? "yes" : "no", i.purpose])), "");
    if (e.relationships.length) s.push(md.table(["To", "Kind", "Via", "On delete"], e.relationships.map((r) => [r.toEntityId, r.kind, r.via, r.onDelete])), "");
  }

  s.push("## APIs and events", "");
  s.push(
    md.table(
      ["Id", "Component", "Protocol", "Endpoint", "Auth", "p99 budget", "Rate limit", "Requirements"],
      o.apis.map((a) => [a.id, a.componentId, a.protocol, `${a.method} ${a.path}`, a.auth, `${a.latencyBudgetMs}ms`, a.rateLimit, join(a.requirementIds)]),
    ),
    "",
  );
  for (const a of o.apis) {
    s.push(`### \`${a.method} ${a.path}\` (${a.id})`, "", a.summary, "");
    s.push(`**Idempotency:** ${a.idempotency} · **Consumers:** ${join(a.consumerComponentIds)}`, "");
    if (a.request.length) s.push("**Request**", "", md.table(["Field", "Type", "Required", "Description"], a.request.map((f) => [f.name, f.type, f.required ? "yes" : "no", f.description])), "");
    if (a.response.length) s.push("**Response**", "", md.table(["Field", "Type", "Required", "Description"], a.response.map((f) => [f.name, f.type, f.required ? "yes" : "no", f.description])), "");
    if (a.errors.length) s.push("**Errors**", "", md.list(a.errors.map((e) => `\`${e.code}\` — ${e.when}`)), "");
  }

  s.push("## Critical flows", "");
  for (const f of o.eventFlows) {
    s.push(`### ${f.name} (${f.id})`, "", `*Trigger:* ${f.trigger} · *Critical-path budget:* ${f.criticalPathLatencyBudgetMs}ms · *Requirements:* ${join(f.requirementIds)}`, "");
    s.push(
      md.table(
        ["#", "From", "To", "Action", "API", "Sync", "Budget", "On failure"],
        f.steps.map((x) => [x.order, x.fromComponentId, x.toComponentId, x.action, x.apiId, x.synchronous ? "sync" : "async", `${x.latencyBudgetMs}ms`, x.failureHandling]),
      ),
      "",
      "```mermaid",
      f.sequenceDiagram,
      "```",
      "",
    );
  }

  if (o.designCoverage.length) {
    s.push("## Design coverage", "", md.table(["Screen", "Components", "APIs", "Notes"], o.designCoverage.map((d) => [d.screenId, join(d.componentIds), join(d.apiIds), d.notes])), "");
  }

  const inf = o.infrastructure;
  s.push("## Infrastructure", "", inf.hostingSummary, "", `**Regions:** ${inf.regions.join("; ")}`, "");
  s.push(md.table(["Environment", "Purpose", "Hosting", "Data policy", "Promotion"], inf.environments.map((e) => [e.name, e.purpose, e.hosting, e.dataPolicy, e.promotion])), "");
  s.push(`**IaC:** ${inf.iac.tool} — ${inf.iac.scope}. State: ${inf.iac.stateManagement}`, "");
  s.push("### CI/CD pipeline", "", md.table(["#", "Stage", "Tooling", "Gate", "Blocking"], inf.cicdStages.map((c) => [c.order, c.name, c.tooling, c.gate, c.blocking ? "yes" : "no"])), "");
  s.push(`**Secrets:** ${inf.secretsManagement}`, "", `**Networking:** ${inf.networking}`, "");

  const sec = o.security;
  s.push("## Security and privacy", "", md.list([`**Authentication:** ${sec.authentication}`, `**Authorization:** ${sec.authorization}`, `**Tenant isolation:** ${sec.tenantIsolation}`]), "");
  s.push("### STRIDE threat model", "", md.table(["Id", "STRIDE", "Component", "Threat", "L", "I", "Mitigation", "Residual"], sec.threatModel.map((t) => [t.id, t.stride, t.componentId, t.threat, t.likelihood, t.impact, t.mitigation, t.residualRisk])), "");
  const dp = sec.dataProtection;
  s.push("### Data protection", "", md.list([
    `**In transit:** ${dp.encryptionInTransit}`,
    `**At rest:** ${dp.encryptionAtRest}`,
    `**PII handling:** ${dp.piiHandling}`,
    `**Residency:** ${dp.dataResidency}`,
    `**Retention & erasure:** ${dp.retentionAndDeletion}`,
  ]), "", "**Compliance controls**", "", md.list(dp.complianceControls), "");
  s.push("### Supply chain", "", md.list(sec.supplyChain), "", "### AI safety", "", md.list(sec.aiSafety), "");

  const ob = o.observability;
  s.push("## Observability", "", `**Logging:** ${ob.logging}`, "", `**Tracing:** ${ob.tracing}`, "");
  s.push("### SLOs", "", md.table(["Id", "Name", "Component", "SLI", "Target", "Window", "Error budget policy"], ob.slos.map((x) => [x.id, x.name, x.componentId, x.sli, `${x.target} ${x.unit}`, x.window, x.errorBudgetPolicy])), "");
  s.push("### Alerts", "", md.table(["Id", "Severity", "Condition", "Threshold", "SLO", "Runbook"], ob.alerts.map((a) => [a.id, a.severity, a.condition, `${a.threshold} ${a.unit}`, a.sloId, a.runbook])), "");
  s.push("### Key metrics", "", md.table(["Metric", "Type", "Component", "Purpose"], ob.metrics.map((m) => [m.name, m.type, m.componentId, m.purpose])), "");
  s.push("### Dashboards", "", md.list(ob.dashboards), "");

  const cp = o.capacityPlan;
  s.push("## Capacity and performance", "", "### Assumptions", "", md.table(["Id", "Assumption", "Value", "Confidence"], cp.assumptions.map((a) => [a.id, a.assumption, `${a.value.toLocaleString("en-US")} ${a.unit}`, a.confidence])), "");
  s.push("### Estimates", "", md.table(["Id", "Metric", "Launch", "10x", "Derivation"], cp.estimates.map((e) => [e.id, e.metric, `${e.atLaunch.toLocaleString("en-US")} ${e.unit}`, `${e.at10x.toLocaleString("en-US")} ${e.unit}`, e.derivation])), "");
  s.push("### Bottlenecks", "", md.table(["Component", "Limit", "Trigger", "Mitigation"], cp.bottlenecks.map((b) => [b.componentId, b.limit, b.triggerThreshold, b.mitigation])), "");
  s.push("### Performance budgets", "", md.table(["Path", "Budget", "Breakdown"], cp.performanceBudgets.map((p) => [p.path, `${p.budgetMs}ms`, p.breakdown])), "");

  const rel = o.reliability;
  s.push("## Reliability", "", `**RPO:** ${rel.rpoMinutes} min · **RTO:** ${rel.rtoMinutes} min`, "", `**Backups:** ${rel.backupStrategy}`, "");
  s.push(md.table(["Id", "Component", "Failure", "Detection", "Fallback", "User-visible effect"], rel.failureModes.map((f) => [f.id, f.componentId, f.failure, f.detection, f.fallback, f.userVisibleEffect])), "");
  s.push("**Degradation principles**", "", md.list(rel.degradationPrinciples), "");

  const c = o.costEstimate;
  s.push("## Cost estimate", "");
  s.push(
    md.table(
      ["Id", "Category", "Item", "Vendor", "Launch /mo", "10x /mo", "Basis", "Assumption"],
      [
        ...c.lineItems.map((l) => [l.id, l.category, l.item, l.vendor, usd(l.monthlyUsdLaunch), usd(l.monthlyUsdAt10x), l.pricingBasis, l.isAssumption ? "yes" : "verified"]),
        ["**Total**", "", "", "", `**${usd(c.totalMonthlyUsdLaunch)}**`, `**${usd(c.totalMonthlyUsdAt10x)}**`, "", ""],
      ],
    ),
    "",
    `**Unit economics:** ${c.unitEconomics}`,
    "",
    "**Guardrails**",
    "",
    md.list(c.guardrails),
    "",
  );

  const t = o.testingStrategy;
  s.push("## Testing strategy", "", md.table(["Layer", "Scope", "Tooling", "Target", "Runs in"], t.layers.map((l) => [l.layer, l.scope, l.tooling, l.target, l.runsIn])), "");
  s.push("### Load tests", "", md.table(["Id", "Scenario", "Target", "Tool"], t.loadTests.map((l) => [l.id, l.scenario, l.target, l.tool])), "");
  s.push("### Statistical correctness", "", md.list(t.statisticalCorrectness), "", `**Release strategy:** ${t.releaseStrategy}`, "");

  s.push("## Work plan", "");
  const ordered = topoSort(o.workItems);
  s.push(md.table(["#", "Id", "Title", "Type", "Size", "Risk", "Depends on", "Requirements"], ordered.map((w, i) => [i + 1, w.id, w.title, w.type, w.complexity, w.risk, join(w.dependsOn), join(w.requirementIds)])), "");
  for (const w of ordered) {
    s.push(`### ${w.id}: ${w.title}`, "", w.description, "", `*Components:* ${join(w.components)}`, "", "**Acceptance criteria**", "", md.list(w.acceptanceCriteria), "", `**Tests:** ${w.testStrategy}`, "");
  }

  s.push("## Risks", "", md.table(["Id", "Category", "Risk", "L", "I", "Mitigation", "Related"], [...o.risks].sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact).map((r) => [r.id, r.category, r.risk, r.likelihood, r.impact, r.mitigation, join(r.relatedIds)])), "");
  s.push("## Technical debt (deliberate)", "", md.table(["Id", "Item", "Reason", "Pay down when", "Effort"], o.technicalDebt.map((d) => [d.id, d.item, d.reason, d.payoffTrigger, d.estimatedEffort])), "");
  s.push("## Concerns with upstream artifacts", "", md.table(["Artifact", "Ref", "Concern", "Proposal"], o.upstreamConcerns.map((u) => [u.artifact, u.refId, u.concern, u.proposal])), "");
  s.push("## Open questions", "", md.table(["Id", "Question", "Owner", "Impact", "Default assumption"], o.openQuestions.map((q) => [q.id, q.question, q.owner, q.impact, q.defaultAssumption])), "");

  return s.join("\n");
}
