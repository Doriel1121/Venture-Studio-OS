import { Brain, Code2, Compass, GitCompareArrows, LifeBuoy, Megaphone, Palette, Rocket, ScanSearch, ShieldCheck, type LucideIcon } from "lucide-react";
import type { AgentRole } from "./types";

/**
 * Visual identity of each agent. Colors are the validated dark categorical palette in fixed order
 * (researcher → devops); an agent keeps its color everywhere in the product.
 */
export const AGENT_META: Record<AgentRole, { color: string; icon: LucideIcon; order: number; initials: string }> = {
  researcher: { color: "var(--agent-researcher)", icon: ScanSearch, order: 0, initials: "RS" },
  cpo: { color: "var(--agent-cpo)", icon: Compass, order: 1, initials: "PO" },
  cdo: { color: "var(--agent-cdo)", icon: Palette, order: 2, initials: "DO" },
  cto: { color: "var(--agent-cto)", icon: Brain, order: 3, initials: "TO" },
  dev: { color: "var(--agent-dev)", icon: Code2, order: 4, initials: "DV" },
  devops: { color: "var(--agent-devops)", icon: Rocket, order: 5, initials: "OP" },
  cmo: { color: "var(--agent-cmo)", icon: Megaphone, order: 6, initials: "MO" },
  critic: { color: "var(--agent-critic)", icon: ShieldCheck, order: 7, initials: "CR" },
  // Runs on demand, first, when the repository changes outside the studio.
  analyst: { color: "var(--agent-analyst)", icon: GitCompareArrows, order: -1, initials: "PA" },
  // Runs on demand when a production incident is healed.
  sre: { color: "var(--agent-sre)", icon: LifeBuoy, order: 5.5, initials: "IR" },
};

/** Every producing agent, in pipeline order (build: researcher → devops; growth adds the CMO). */
export const PIPELINE_ROLES: AgentRole[] = ["researcher", "cpo", "cdo", "cto", "dev", "devops", "cmo"];
/** On-demand stages (not part of a default mission). */
export const ON_DEMAND_ROLES: AgentRole[] = ["analyst", "sre"];
export const ALL_ROLES: AgentRole[] = [...ON_DEMAND_ROLES, ...PIPELINE_ROLES, "critic"];

/** Default stage order of each workflow graph. */
export const GRAPH_PIPELINES = {
  build: ["researcher", "cpo", "cdo", "cto", "dev", "devops"],
  growth: ["researcher", "cmo"],
  release: ["devops"],
} as const satisfies Record<string, readonly AgentRole[]>;

/** "cpo:await_approval" → { role: "cpo", step: "await_approval" } */
export function parseNode(node: string | null): { role: AgentRole | null; step: string | null } {
  if (!node) return { role: null, step: null };
  const [role, step] = node.split(":");
  return { role: (role as AgentRole) ?? null, step: step ?? null };
}
