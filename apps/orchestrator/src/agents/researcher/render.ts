import { md, type Evidence } from "../common.js";
import type { ResearchOutput } from "./schema.js";

const usd = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}k` : `$${n}`;
const fmtValue = (v: number, unit: ResearchOutput["market"]["tam"]["unit"]) =>
  unit === "usd_per_year" ? `${usd(v)}/yr` : `${v.toLocaleString("en-US")} ${unit}`;
const label = (s: string) => s.replace(/_/g, " ");

function evidenceLines(list: Evidence[]): string {
  return md.list(
    list.map((e) =>
      e.isAssumption
        ? `_Assumption (${e.confidence})_: ${e.claim}`
        : `${e.claim} — [source](${e.sourceUrl ?? ""})${e.quote ? ` > "${e.quote}"` : ""} _(${e.confidence})_`,
    ),
  );
}

export function renderResearch(o: ResearchOutput): string {
  const personaName = new Map(o.personas.map((p) => [p.id, p.name]));
  const painTitle = new Map(o.painPoints.map((p) => [p.id, p.title]));
  const names = (ids: string[], m: Map<string, string>) => ids.map((i) => m.get(i) ?? i).join(", ");
  const { tam, sam, som } = o.market;
  const out: string[] = [];

  out.push(`# Market & UX Research Report`, "", `**Recommendation: ${label(o.recommendation.decision).toUpperCase()}** (confidence: ${o.recommendation.confidence})`, "");
  out.push(`## Executive summary`, "", o.executiveSummary, "", `### Key findings`, "", md.list(o.keyFindings), "");

  out.push(`## Research questions`, "", md.table(["Id", "Question", "Answer", "Status", "Confidence"], o.researchQuestions.map((q) => [q.id, q.question, q.answer, label(q.status), q.confidence])), "");

  out.push(`## Methodology`, "", o.methodology.approach, "", `Sources cited: **${o.methodology.sourcesConsulted}**`, "");
  out.push(md.table(["Source type", "Count", "Notes"], o.methodology.sourceTypes.map((s) => [label(s.type), s.count, s.notes])), "");
  out.push(`**Limitations**`, "", md.list(o.methodology.limitations), "");

  out.push(`## Market`, "", `**Category:** ${o.market.categoryDefinition}`, "", `**Adjacent categories:** ${o.market.adjacentCategories.join(", ") || "—"}`, "");
  out.push(`**Maturity:** ${o.market.marketMaturity} · **Buying dynamics:** ${o.market.buyingDynamics}`, "");
  out.push(
    md.table(
      ["Layer", "Estimate", "Range", "Method", "Confidence", "Calculation"],
      ([["TAM", tam], ["SAM", sam], ["SOM", som]] as const).map(([n, e]) => [n, fmtValue(e.value, e.unit), `${fmtValue(e.low, e.unit)} – ${fmtValue(e.high, e.unit)}`, label(e.method), e.confidence, e.calculation]),
    ),
    "",
  );
  for (const [n, e] of [["TAM", tam], ["SAM", sam], ["SOM", som]] as const) {
    out.push(`**${n} assumptions**`, "", md.list(e.assumptions), "", `**${n} evidence**`, "", evidenceLines(e.evidence), "");
  }

  out.push(`## Trends`, "", md.table(["Id", "Trend", "Direction", "Horizon", "Implication", "Confidence"], o.trends.map((t) => [t.id, t.title, t.direction, label(t.timeHorizon), t.implication, t.confidence])), "");

  out.push(`## Competitors`, "");
  out.push(
    md.table(
      ["Competitor", "Segment", "Architecture", "Pricing model", "Threat (1-5)"],
      o.competitors.map((c) => [c.url ? `[${c.name}](${c.url})` : c.name, label(c.segment), label(c.architecture), label(c.pricingModel), c.threatLevel]),
    ),
    "",
  );
  for (const c of o.competitors) {
    out.push(`### ${c.name} (\`${c.id}\`)`, "", `${c.positioning} **Target:** ${c.targetCustomer}`, "");
    out.push(md.table(["Plan", "USD / month", "Billing basis", "Notes"], c.pricePoints.map((p) => [p.plan, p.priceUsdPerMonth === null ? "not public" : `$${p.priceUsdPerMonth}`, p.billingBasis, p.notes])), "");
    out.push(`- **Key features:** ${c.keyFeatures.join("; ")}`, `- **Strengths:** ${c.strengths.join("; ")}`, `- **Weaknesses:** ${c.weaknesses.join("; ")}`, `- **Vs us:** ${c.differentiationVsUs}`, "");
    out.push(`Evidence:`, "", evidenceLines(c.evidence), "");
  }

  const l = o.competitiveLandscape;
  out.push(`## Competitive landscape`, "", l.summary, "", `Positioning map — x: ${l.positioningAxes.xAxis}; y: ${l.positioningAxes.yAxis}`, "");
  out.push(md.table(["Player", "x", "y"], l.positioningAxes.placements.map((p) => [p.competitorId, p.x, p.y])), "");
  out.push(`**Whitespace**`, "", md.list(l.whitespace), "", `**Table stakes**`, "", md.list(l.tableStakes), "");

  out.push(`## Personas`, "");
  for (const p of o.personas) {
    const f = p.firmographics;
    out.push(`### ${p.name} (\`${p.id}\`) — ${[p.isBuyer ? "buyer" : null, p.isUser ? "user" : null].filter(Boolean).join(" & ")}`, "", `${p.role}. ${f.companySize}; ${f.industries.join(", ")}; ${f.regions.join(", ")}. Stack: ${f.techStack.join(", ")}.`, "");
    out.push(
      md.table(
        ["Aspect", "Detail"],
        [
          ["Goals", p.goals.join("; ")],
          ["Pains", p.pains.join("; ")],
          ["Jobs to be done", p.jobsToBeDone.join("; ")],
          ["Buying triggers", p.buyingTriggers.join("; ")],
          ["Objections", p.objections.join("; ")],
          ["Channels", p.channels.join(", ")],
          ["Willingness to pay", `${p.willingnessToPay.signal}${p.willingnessToPay.rangeUsdPerMonth ? ` (${p.willingnessToPay.rangeUsdPerMonth})` : ""} — ${p.willingnessToPay.rationale}`],
        ],
      ),
      "",
      `Evidence:`,
      "",
      evidenceLines(p.evidence),
      "",
    );
  }

  out.push(`## Pain points`, "");
  out.push(md.table(["Id", "Pain", "Personas", "Severity", "Frequency", "S×F", "Confidence"], o.painPoints.map((p) => [p.id, p.title, names(p.personaIds, personaName), p.severity, p.frequency, p.severity * p.frequency, p.confidence])), "");
  for (const p of o.painPoints) {
    out.push(`### ${p.title} (\`${p.id}\`)`, "", p.description, "", `**Current workaround:** ${p.currentWorkaround}`, "");
    if (p.quantifiedImpact) out.push(`**Quantified impact:** ${p.quantifiedImpact}`, "");
    out.push(`Evidence:`, "", evidenceLines(p.evidence), "");
  }

  out.push(
    `## Jobs to be done`,
    "",
    md.table(
      ["Id", "Persona", "Job", "Importance", "Satisfaction", "Opportunity gap", "Blocked by"],
      o.jobsToBeDone.map((j) => [j.id, personaName.get(j.personaId) ?? j.personaId, `${j.situation}, ${j.motivation}, ${j.outcome}`, j.importance, j.satisfaction, j.importance + Math.max(0, j.importance - j.satisfaction), names(j.painPointIds, painTitle)]),
    ),
    "",
  );

  out.push(
    `## Opportunities`,
    "",
    md.table(
      ["Id", "Opportunity", "Pain points", "Impact", "Effort", "RICE", "Confidence"],
      o.opportunities.map((op) => [op.id, op.title, op.painPointIds.join(", "), op.estimatedImpact, op.effortSignal, op.riceScore.score, op.confidence]),
    ),
    "",
  );
  for (const op of o.opportunities) {
    const r = op.riceScore;
    out.push(`- **${op.title}** — ${op.rationale} _Gap:_ ${op.competitorGap} _(R ${r.reach}, I ${r.impact}, C ${r.confidence}%, E ${r.effort} pm)_`);
  }
  out.push("");

  out.push(`## Risks`, "", md.table(["Id", "Category", "Risk", "L", "I", "Mitigation", "Early warning"], o.risks.map((r) => [r.id, label(r.category), r.risk, r.likelihood, r.impact, r.mitigation, r.earlyWarningSignal])), "");

  out.push(
    `## Validation plan`,
    "",
    md.table(
      ["Id", "Hypothesis", "Riskiest", "Method", "Sample", "Success threshold", "Cost", "Days"],
      o.validationPlan.map((h) => [h.id, h.hypothesis, h.riskiestAssumption ? "yes" : "no", label(h.method), h.sampleSize, h.successThreshold, `$${h.costUsd}`, h.durationDays]),
    ),
    "",
    `Total validation cost: **$${o.validationPlan.reduce((s, h) => s + h.costUsd, 0)}**`,
    "",
  );

  out.push(`## Product profile check`, "", md.table(["Field", "Current belief", "Finding", "Status"], o.profileCorrections.map((c) => [c.field, c.currentBelief, c.finding, c.status])), "");

  const rec = o.recommendation;
  out.push(`## Recommendation: ${label(rec.decision)}`, "", rec.rationale, "", `**Beachhead:** ${rec.beachheadSegment}`, "");
  out.push(`**Conditions**`, "", md.list(rec.conditions), "", `**MVP focus (priority order)**`, "", md.list(rec.mvpFocus.map((m, i) => `${i + 1}. ${m}`)), "");
  out.push(`**Explicitly out of scope**`, "", md.list(rec.explicitlyOutOfScope), "");

  out.push(`## Open questions`, "", md.list(o.openQuestions), "");
  return out.join("\n");
}
