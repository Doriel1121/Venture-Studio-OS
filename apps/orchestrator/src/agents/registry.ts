import type { AgentRole, WorkflowGraph } from "@vsos/shared";
import { agent as researcher } from "./researcher/index.js";
import { agent as cpo } from "./cpo/index.js";
import { agent as cdo } from "./cdo/index.js";
import { agent as cto } from "./cto/index.js";
import { agent as dev } from "./dev/index.js";
import { agent as cmo } from "./cmo/index.js";
import { agent as devops } from "./devops/index.js";
import { agent as analyst } from "./analyst/index.js";
import { agent as sre } from "./sre/index.js";
import type { AnyAgentDefinition } from "./types.js";

export const AGENTS: Record<AgentRole, AnyAgentDefinition | undefined> = {
  researcher,
  cpo,
  cdo,
  cto,
  dev,
  cmo,
  devops,
  analyst,
  sre,
  critic: undefined, // the critic is not a pipeline stage; it reviews every stage
};

/** Stages that only run when a run asks for them explicitly (analyst: repository-revision reviews; sre: heal runs). */
export const ON_DEMAND_STAGES: readonly AgentRole[] = ["analyst", "sre"];

export function getAgent(role: AgentRole): AnyAgentDefinition {
  const def = AGENTS[role];
  if (!def) throw new Error(`No agent definition for role "${role}"`);
  return def;
}

/** Default stage order per workflow. A run may start part-way (e.g. from "cto") via its options. */
export const PIPELINES: Record<WorkflowGraph, AgentRole[]> = {
  build: ["analyst", "sre", "researcher", "cpo", "cdo", "cto", "dev", "devops"],
  growth: ["researcher", "cmo"],
  release: ["devops"],
};

export function resolvePipeline(graph: WorkflowGraph, stages?: AgentRole[] | null): AgentRole[] {
  const base = PIPELINES[graph];
  if (!stages || stages.length === 0) return base.filter((s) => !ON_DEMAND_STAGES.includes(s));
  const invalid = stages.filter((s) => !base.includes(s));
  if (invalid.length) throw new Error(`Stages not in the ${graph} pipeline: ${invalid.join(", ")}`);
  return base.filter((s) => stages.includes(s));
}
