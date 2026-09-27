import { Annotation } from "@langchain/langgraph";
import type { AgentRole, ProductBlueprint } from "@vsos/shared";
import type { DevWorkItem } from "../agents/common.js";
import type { CriticVerdict } from "../agents/critic.js";
import type { RunOptions } from "../agents/types.js";

export interface StageOutcome {
  role: AgentRole;
  workItemKey: string;
  artifactId: string;
  title: string;
  weightedScore: number;
  attempts: number;
}

export interface Decision {
  status: "approved" | "rejected";
  note: string | null;
}

const last = <T>(initial: () => T) => Annotation<T>({ reducer: (_prev, next) => next, default: initial });

/**
 * Graph state is intentionally small: large outputs live in Postgres (tasks/artifacts) and the
 * state holds ids. This keeps checkpoints cheap and the database the single source of truth.
 */
export const WorkflowState = Annotation.Root({
  runId: last<string>(() => ""),
  productId: last<string>(() => ""),
  goal: last<string>(() => ""),
  /** CEO-approved Product Blueprint, pinned when the run starts. Null for ventures without one. */
  blueprint: last<ProductBlueprint | null>(() => null),
  options: last<RunOptions>(() => ({ requireApprovals: true, maxAttemptsPerStage: 3, maxDevWorkItems: 3, instructions: null })),
  pipeline: last<AgentRole[]>(() => []),
  stageIndex: last<number>(() => 0),

  // Current stage
  taskId: last<string | null>(() => null),
  /** Act→review iterations in the current revision round (reset after a CEO rejection). */
  attempt: last<number>(() => 0),
  /** Revision round: incremented every time the CEO rejects the stage's output. */
  round: last<number>(() => 0),
  verdict: last<CriticVerdict | null>(() => null),
  approvalId: last<string | null>(() => null),
  decision: last<Decision | null>(() => null),
  recalledMemoryIds: last<string[]>(() => []),
  /** A real-world action of the current stage waiting for the CEO (see perform_actions). */
  actionApprovalId: last<string | null>(() => null),
  /** QA loop: how many times sandbox failures sent this stage back for a fix, and whether one is pending now. */
  qaRound: last<number>(() => 0),
  qaRework: last<boolean>(() => false),

  // Dev loop over the CTO's work items
  devQueue: last<DevWorkItem[]>(() => []),
  devIndex: last<number>(() => 0),

  completed: Annotation<StageOutcome[]>({ reducer: (prev, next) => [...prev, ...next], default: () => [] }),
});

export type WorkflowStateType = typeof WorkflowState.State;
export type WorkflowUpdate = typeof WorkflowState.Update;
