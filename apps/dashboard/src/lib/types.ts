import type {
  AgentRole,
  ApprovalStatus,
  ApprovalType,
  ArtifactType,
  MemoryKind,
  MemoryScope,
  ProductBlueprint,
  ProductProfile,
  ProductStatus,
  RunStatus,
  TaskStatus,
  WorkflowGraph,
} from "@vsos/shared";

export type { AgentRole, ApprovalStatus, ApprovalType, ArtifactType, MemoryKind, MemoryScope, ProductBlueprint, ProductProfile, ProductStatus, RunStatus, TaskStatus, WorkflowGraph };

/** DTOs returned by the orchestrator API (dates arrive as ISO strings). */

export interface Health {
  status: "ok" | "degraded";
  postgres: { ok: boolean; pgvector?: string };
  redis: { ok: boolean };
  llmMode: "mock" | "live";
}

export interface BudgetStatus {
  periodStart: string;
  monthlyBudgetUsd: number;
  allocatedUsd: number;
  spentUsd: number;
  remainingUsd: number;
  spentByCategory: Record<string, number>;
}

export interface MetricsSnapshot {
  capturedAt: string;
  mrrUsd: number;
  activeUsers: number;
  signups: number;
  cacUsd: number | null;
  ltvUsd: number | null;
  churnRate: number | null;
}

export interface ProductSummary {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  status: ProductStatus;
  metrics: MetricsSnapshot | null;
  budget: BudgetStatus;
  activeRuns: number;
  pendingApprovals: number;
}

export interface Run {
  id: string;
  productId: string;
  graph: WorkflowGraph;
  threadId: string;
  status: RunStatus;
  currentNode: string | null;
  goal: string;
  input: { pipeline: AgentRole[]; options: { requireApprovals: boolean; maxAttemptsPerStage: number; maxDevWorkItems: number; instructions: string | null }; costLimitUsd?: number };
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CriticVerdict {
  attempt: number;
  round?: number;
  /** True when this review is a failed sandbox check (QA loop), not a critic verdict. */
  qa?: boolean;
  source: "validation" | "critic";
  weightedScore: number;
  passed: boolean;
  criteria: Array<{ criterionId: string; score: number; rationale: string }>;
  blockingIssues: string[];
  requiredChanges: string[];
  strengths: string[];
  lessonsForAgent: string[];
  validationIssues: string[];
  summary: string;
}

export interface Task {
  id: string;
  productId: string;
  runId: string | null;
  agentRole: AgentRole;
  workItemKey: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  requiresApproval: boolean;
  attempts: number;
  maxAttempts: number;
  reviews: CriticVerdict[];
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface Approval {
  id: string;
  productId: string;
  productName?: string;
  runId: string | null;
  taskId: string | null;
  type: ApprovalType;
  status: ApprovalStatus;
  requestedBy: AgentRole;
  title: string;
  summary: string | null;
  amountUsd: number | null;
  createdAt: string;
  decidedAt: string | null;
  decisionNote?: string | null;
  payload?: {
    highlights?: string[];
    markdown?: string;
    escalation?: boolean;
    scope?: string;
    reason?: string;
    workItem?: { id: string; title: string } | null;
    review?: { weightedScore: number; passed: boolean; summary: string; blockingIssues: string[]; requiredChanges: string[]; strengths: string[] };
    /** Present on `type === "action"`: the real-world action awaiting the CEO. */
    action?: { invocationId: string; toolId: string; integration: string; risk: string; riskFactors: string[]; policyReason: string; executionMode: "mock" | "live" };
  };
}

export interface ArtifactMeta {
  id: string;
  taskId?: string | null;
  type: ArtifactType;
  title: string;
  version: number;
  createdAt?: string;
  metadata: { summaryTitle?: string; summary?: string; highlights?: string[]; weightedScore?: number | null; attempts?: number; revisionRounds?: number; runId?: string };
}

export interface Artifact extends ArtifactMeta {
  productId: string;
  content: string | null;
  data: Record<string, unknown> | null;
}

export interface RunDetail extends Run {
  spentUsd: number;
  tasks: Task[];
  approvals: Approval[];
  artifacts: ArtifactMeta[];
}

export interface ProductDetail {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  status: ProductStatus;
  repoUrl: string | null;
  profile: ProductProfile;
  blueprint: ProductBlueprint | null;
  latestMetrics: MetricsSnapshot | null;
  previousMetrics: MetricsSnapshot | null;
  budget: BudgetStatus;
  runs: Run[];
  artifacts: ArtifactMeta[];
}

export interface AgentInfo {
  role: AgentRole;
  title: string;
  description: string;
  artifactType: ArtifactType;
  dependsOn: AgentRole[];
  approval: { type: ApprovalType; required: boolean } | null;
  usesWebResearch: boolean;
  model: { provider: string; model: string; effort: string; maxOutputTokens: number };
  rubric: { passThreshold: number; criteria: Array<{ id: string; description: string; weight: number; blocking: boolean }> };
}

export interface AgentStats {
  role: AgentRole;
  tasks: number;
  completed: number;
  active: number;
  firstPassRate: number | null;
  avgAttempts: number | null;
  avgScore: number | null;
  costMonthUsd: number;
  callsMonth: number;
  lastActiveAt: string | null;
}

export interface Memory {
  id: string;
  scope: MemoryScope;
  productId?: string | null;
  agentRole: AgentRole | null;
  kind: MemoryKind;
  content: string;
  tags: string[];
  outcomeScore: number;
  usageCount: number;
  createdAt: string;
  similarity?: number;
  score?: number;
}

export interface AgentEvent {
  id: number;
  productId: string | null;
  runId: string | null;
  taskId: string | null;
  agentRole: AgentRole | null;
  type: string;
  message: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface Overview {
  totals: { products: number; activeRuns: number; pendingApprovals: number; spendMonthUsd: number; budgetMonthUsd: number; mrrUsd: number };
  runsByStatus: Partial<Record<RunStatus, number>>;
  spendDaily: Array<{ date: string; usd: number; calls: number }>;
  recentRuns: Array<Pick<Run, "id" | "productId" | "graph" | "goal" | "status" | "currentNode" | "createdAt" | "updatedAt"> & { productName: string }>;
  working: Array<{ agentRole: AgentRole; status: TaskStatus; title: string; runId: string | null }>;
  llmMode: "mock" | "live";
}

export interface SpendPoint {
  date: string;
  byRole: Partial<Record<AgentRole, number>>;
  total: number;
}

export interface UsageRow {
  agentRole: AgentRole | null;
  provider: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}
