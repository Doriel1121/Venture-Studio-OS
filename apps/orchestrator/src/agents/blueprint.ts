import type { AgentRole, ProductBlueprint } from "@vsos/shared";

/**
 * Per-role instruction appended to the task brief when a run carries an approved blueprint.
 * The shared <blueprint> block in the context already states the rule; this line tells the
 * role exactly which of its outputs must stay inside those fields.
 */
const DIRECTIVES: Record<AgentRole, string> = {
  researcher:
    "Research only the approved problem, solution, and audience in <blueprint>. Do not introduce a different product, market, or business model. Treat technicalConstraints as given.",
  cpo:
    "The PRD must restate <blueprint> as scope, not as a hypothesis. coreProblem is the only problem, solution is the only product, targetAudience is the only audience, and businessModel is the only commercial model. Requirements implement that solution and nothing beyond it. Encode technicalConstraints as NFRs at the same or stricter thresholds. Put anything outside the blueprint in nonGoals.",
  cdo:
    "Design only the approved solution for the approved audience in <blueprint>. Do not add screens, flows, or brand surfaces for a different problem, persona, or business model. Respect technicalConstraints in interaction and performance notes.",
  cto:
    "Architect and decompose only the approved solution in <blueprint>. Encode technicalConstraints as hard constraints and drivers. Do not add systems, work items, or infrastructure the blueprint does not require.",
  dev:
    "Implement only the approved solution. Do not add features, dependencies, or surfaces outside <blueprint>. Meet technicalConstraints or stricter, and say how in performanceConsiderations and securityConsiderations.",
  devops:
    "Ship only the approved solution in <blueprint>. Do not expand the release, the test plan, or the rollout beyond that scope and its technicalConstraints.",
  cmo:
    "Campaign messaging may describe only the approved problem, solution, audience, and business model in <blueprint>. Do not market a different product, segment, or commercial model. Claims must stay inside technicalConstraints.",
  analyst:
    "Judge the repository changes against <blueprint>: report scope that escapes it as tension or conflict in blueprintAlignment. Never propose capabilities as if the blueprint changed.",
  sre:
    "Fix only the defect behind the incident, inside the approved solution in <blueprint>. Do not add features or change scope while healing; meet technicalConstraints or stricter.",
  critic:
    "Fail the artifact when it widens, replaces, or contradicts any field in <blueprint>. Scope escape is a blocking issue.",
};

export function blueprintTaskLine(role: AgentRole, blueprint: ProductBlueprint | null | undefined): string | null {
  if (!blueprint) return null;
  return `The approved Product Blueprint in <blueprint> is immutable. ${DIRECTIVES[role]}`;
}
