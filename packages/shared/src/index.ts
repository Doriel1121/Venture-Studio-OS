// Domain vocabulary shared by the database, the orchestrator and the dashboard.
// The database enums are generated from these arrays, so they are the single source of truth.

export const AGENT_ROLES = ["researcher", "cpo", "cdo", "cto", "dev", "cmo", "critic"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const PRODUCT_STATUSES = ["idea", "validating", "building", "launched", "scaling", "paused", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const RUN_STATUSES = ["queued", "running", "paused", "completed", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const TASK_STATUSES = [
  "queued",
  "running",
  "in_review", // being evaluated by the critic
  "awaiting_approval", // paused on a CEO approval
  "completed",
  "rejected",
  "failed",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const APPROVAL_TYPES = ["prd", "design", "architecture", "budget", "pull_request", "escalation", "other"] as const;
export type ApprovalType = (typeof APPROVAL_TYPES)[number];

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/**
 * studio  – the OS and its agents learning about their own work (cross-venture self-improvement).
 * product – insights about one specific product and its users.
 */
export const MEMORY_SCOPES = ["studio", "product"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MEMORY_KINDS = ["lesson", "mistake", "strategy", "insight", "fact"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const ARTIFACT_TYPES = [
  "research_report",
  "prd",
  "design_spec",
  "architecture",
  "code_change",
  "pull_request",
  "campaign",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const LEDGER_ENTRY_TYPES = ["allocation", "spend", "refund", "adjustment"] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const BUDGET_CATEGORIES = ["llm", "content", "distribution", "infra", "other"] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];

export const WORKFLOW_GRAPHS = ["build", "growth"] as const;
export type WorkflowGraph = (typeof WORKFLOW_GRAPHS)[number];

/** Dimension of every memory embedding. Changing it requires a migration and re-embedding all memories. */
export const EMBEDDING_DIMENSIONS = 1536;

export * from "./product-profile.js";
