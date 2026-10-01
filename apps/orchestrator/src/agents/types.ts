import type { z } from "zod";
import type { AgentRole, ApprovalType, ArtifactType, MemoryKind, ProductBlueprint, ProductProfile, ProductStatus } from "@vsos/shared";
import type { RecalledMemory } from "../memory/memory-service.js";
import type { WebResearchResult } from "../llm/types.js";
import type { CodebaseSnapshot } from "../repo/github-snapshot.js";
import type { ProposedAction } from "../actions/types.js";
import type { BudgetStatus } from "../services/budget.js";
import type { CriticVerdict } from "./critic.js";
import type { DevWorkItem } from "./common.js";

export interface ProductSnapshot {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  status: ProductStatus;
  repoUrl: string | null;
  profile: ProductProfile;
  /** Sealed blueprint on the product, when the CEO approved one. */
  blueprint: ProductBlueprint | null;
  latestMetrics: {
    capturedAt: string;
    mrrUsd: number;
    activeUsers: number;
    signups: number;
    cacUsd: number | null;
    ltvUsd: number | null;
    churnRate: number | null;
    extra: Record<string, unknown>;
  } | null;
  /** Previous snapshot, so agents can reason about trends. */
  previousMetrics: ProductSnapshot["latestMetrics"];
  budget: BudgetStatus;
}

export interface UpstreamArtifact<T = unknown> {
  artifactId: string;
  role: AgentRole;
  type: ArtifactType;
  title: string;
  version: number;
  /** "run" = produced earlier in this run; "product" = latest approved artifact from a previous run. */
  origin: "run" | "product";
  output: T;
}

export interface RunOptions {
  /** Stop for CEO approval at stages that request it. False = auto-approve (e.g. trusted re-runs). */
  requireApprovals: boolean;
  maxAttemptsPerStage: number;
  maxDevWorkItems: number;
  /** CEO-supplied extra instructions, visible to every agent in the run. */
  instructions: string | null;
  costLimitUsd?: number;
}

export interface AgentContext {
  product: ProductSnapshot;
  /**
   * Blueprint pinned on the LangGraph root state for this run.
   * Falls back to the product row when a checkpoint predates the field.
   */
  blueprint: ProductBlueprint | null;
  run: { id: string; goal: string; options: RunOptions };
  upstream: Partial<Record<AgentRole, UpstreamArtifact>>;
  /** Only set for the Dev agent: the work item it must implement now. */
  workItem: DevWorkItem | null;
  memories: RecalledMemory[];
  /** CEO rejection notes for this role in this run, oldest first. */
  ceoFeedback: string[];
  /** The last rejected attempt and why, so the agent revises instead of starting over. */
  previousAttempt: { output: unknown; verdict: CriticVerdict } | null;
  /** Evidence gathered by live web research before the agent acts (if the agent requests it). */
  research: WebResearchResult | null;
  /** Live read of the product repository. Set for CTO and Dev when repoUrl is a GitHub repo. */
  codebase: CodebaseSnapshot | null;
  /** Every Dev change set of this run (one per work item), else the venture's latest ones. Read via readDevChanges(). */
  devChanges: UpstreamArtifact[];
  /** Real-world changes already made for this run (draft PRs, previews…) from the change log. */
  runChanges: Array<{ kind: string; title: string; status: string; refs: Record<string, unknown>; simulated: boolean }>;
  /** Set for the Product Analyst in revision reviews: the repository range under analysis. */
  revision?: RevisionContext | null;
  /** Set for the Incident Responder in heal runs: the production incident to fix. */
  incident?: IncidentContext | null;
  /** Set for the CDO when the venture links a Figma file: its existing tokens (read live, never simulated). */
  figma?: FigmaContext | null;
}

export interface FigmaContext {
  fileKey: string;
  fileName: string;
  source: "styles" | "variables";
  tokens: Array<{ name: string; type: string; value: string | number | boolean; mode: string }>;
  /** The CEO enabled pushing approved tokens back to Figma (Enterprise plan; each push is approved separately). */
  pushTokens: boolean;
}

/** A production incident as the Incident Responder sees it (evidence already scrubbed of secrets). */
export interface IncidentContext {
  id: string;
  title: string;
  severity: "low" | "medium" | "high" | "critical";
  source: string;
  status: string;
  culprit: string | null;
  evidence: string | null;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  externalUrl: string | null;
  /** Earlier heal attempts for this incident (a regression means the last fix did not hold). */
  previousAttempts: Array<{ runId: string; at: string; outcome: string; fixSummary: string | null }>;
}

/** A repository range the studio did not author, as the Product Analyst sees it. */
export interface RevisionContext {
  branch: string;
  fromSha: string | null;
  toSha: string;
  commits: Array<{ sha: string; message: string }>;
  files: Array<{ path: string; status: string; additions: number; deletions: number; patch: string | null }>;
  /** Patches were cut to fit the prompt budget (paths and counts are still complete). */
  truncated: boolean;
  /** Approved decisions on this venture, with whether the repository has already moved past them. */
  approvals: Array<{ type: string; title: string; stale: boolean }>;
}

export interface Criterion {
  id: string;
  /** What "10/10" looks like — precise enough for an independent reviewer to score consistently. */
  description: string;
  weight: number;
  /** A score below 5 on a blocking criterion fails the review regardless of the weighted total. */
  blocking: boolean;
}

export interface Rubric {
  /** Weighted average (0-10) required to pass. */
  passThreshold: number;
  criteria: Criterion[];
}

export interface ArtifactSummary {
  title: string;
  /** 2-4 sentence executive summary shown in the approval inbox. */
  summary: string;
  highlights: string[];
}

export interface InsightCandidate {
  kind: MemoryKind;
  content: string;
  tags: string[];
}

/**
 * A production agent. Everything that makes an agent good lives here: its expertise (system prompt),
 * its output contract (schema), how it is judged (rubric + deterministic validation),
 * and how its work becomes organizational knowledge (insights).
 */
export interface AgentDefinition<TOutput = unknown> {
  role: AgentRole;
  title: string;
  description: string;
  artifactType: ArtifactType;
  /** Roles whose artifacts this agent needs. Resolved from the run first, then from the product's approved history. */
  dependsOn: AgentRole[];
  /** Upstream roles that are mandatory; the stage fails fast if they are missing. */
  requires: AgentRole[];
  approval: { type: ApprovalType; required: boolean } | null;
  schema: z.ZodType<TOutput>;
  schemaName: string;
  /** Stable expert instructions (cached by providers). Must not contain per-task data. */
  systemPrompt: string;
  rubric: Rubric;
  /** Optional live evidence gathering before acting. Return null to skip. */
  webResearch?: (ctx: AgentContext) => { query: string; focus: string } | null;
  /** Text used to retrieve relevant memories. */
  memoryQuery: (ctx: AgentContext) => string;
  /** The volatile, task-specific instruction appended after the shared context. */
  taskBrief: (ctx: AgentContext) => string;
  /**
   * Recomputes values that are derived facts, not decisions (e.g. a contrast ratio from two hex colors), right after
   * the model answers and before review. Models cannot reliably do the arithmetic; the code can. Never changes a choice.
   */
  normalize?: (output: TOutput, ctx: AgentContext) => TOutput;
  /** Deterministic checks (referential integrity, completeness, safety). Returns human-readable issues. */
  validate: (output: TOutput, ctx: AgentContext) => string[];
  summarize: (output: TOutput) => ArtifactSummary;
  /** Full human-readable artifact (markdown). */
  render: (output: TOutput) => string;
  /** Product-scoped knowledge worth remembering from this output. */
  insights: (output: TOutput) => InsightCandidate[];
  /** For budget approvals: amount the output asks the CEO to authorize. */
  requestedBudgetUsd?: (output: TOutput) => number | null;
  /** CTO only: the ordered implementation queue handed to the Dev agent. */
  producesWorkItems?: (output: TOutput) => DevWorkItem[];
  /**
   * Real-world follow-ups derived DETERMINISTICALLY from the accepted output (never generated by a model at call
   * time). Every proposal goes through the ActionGateway: guards, policy, CEO approval, audit trail.
   * `gateApprovalId` is the CEO approval of this artifact, when there was one.
   */
  actions?: (output: TOutput, ctx: AgentContext, meta: { gateApprovalId: string | null }) => ProposedAction[];
  /**
   * Deterministic edit to the product profile derived from the accepted output. Applied only after the CEO approved
   * this exact artifact, and recorded in the change log with the previous values for rollback.
   */
  profilePatch?: (output: TOutput, profile: ProductProfile) => { patch: Partial<ProductProfile>; summary: string } | null;
  /** Realistic, schema-valid example used by the mock provider (tests and offline mode). */
  mock: (ctx: AgentContext) => TOutput;
}

export type AnyAgentDefinition = AgentDefinition<any>;
