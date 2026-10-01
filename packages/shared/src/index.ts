// Domain vocabulary shared by the database, the orchestrator and the dashboard.
// The database enums are generated from these arrays, so they are the single source of truth.

export const AGENT_ROLES = ["researcher", "cpo", "cdo", "cto", "dev", "cmo", "critic", "devops", "analyst", "sre"] as const;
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

/** `action` = a real-world side effect (open a PR, deploy, charge…) awaiting the CEO. */
export const APPROVAL_TYPES = ["prd", "design", "architecture", "budget", "pull_request", "escalation", "action", "release", "other", "analysis"] as const;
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
  "release_plan",
  "revision_analysis",
  "incident_fix",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const LEDGER_ENTRY_TYPES = ["allocation", "spend", "refund", "adjustment"] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const BUDGET_CATEGORIES = ["llm", "content", "distribution", "infra", "other"] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];

/** build: research → code (→ release); growth: research → campaign; release: ship already-built work. */
export const WORKFLOW_GRAPHS = ["build", "growth", "release"] as const;
export type WorkflowGraph = (typeof WORKFLOW_GRAPHS)[number];

// ─── Action layer (Phase 5): integrations, guarded tools, autonomy, audit trails ──

/** External systems the studio can act on. Each is activated by credentials (see docs/INTEGRATIONS.md). */
export const INTEGRATIONS = ["github", "sandbox", "vercel", "neon", "stripe", "sentry", "posthog", "resend", "figma", "remotion"] as const;
export type IntegrationId = (typeof INTEGRATIONS)[number];

/**
 * How dangerous a tool is. Drives the default autonomy policy:
 *   read         – observes only (query analytics, read a repo)                 → automatic
 *   sandbox      – runs in isolation, no effect outside it (tests in Docker)    → automatic
 *   reversible   – real effect that can be undone (draft PR, preview deploy)    → earned trust
 *   irreversible – hard/impossible to undo (merge, prod deploy, charge, email)  → always ask
 *   forbidden    – never allowed (e.g. auto-posting to communities)             → never
 */
export const TOOL_RISKS = ["read", "sandbox", "reversible", "irreversible", "forbidden"] as const;
export type ToolRisk = (typeof TOOL_RISKS)[number];

export const TOOL_CATEGORIES = ["code", "deploy", "billing", "messaging", "content", "analytics", "design", "compute"] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

/**
 * never          – blocked
 * always_ask     – every call needs the CEO
 * earned_trust   – needs the CEO until N consecutive successful calls, then automatic (resets on any failure/bad outcome)
 * auto           – automatic (only honoured for read/sandbox tools or tools that explicitly allow it)
 */
export const AUTONOMY_MODES = ["never", "always_ask", "earned_trust", "auto"] as const;
export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

export const ACTION_STATUSES = [
  "proposed", // recorded, not yet decided
  "awaiting_approval",
  "approved",
  "denied", // blocked by policy, guard, kill switch or the CEO
  "executing",
  "succeeded",
  "failed",
  "rolled_back",
] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

/** Why an action was allowed or blocked — the heart of the audit trail. */
export const ACTION_DECISIONS = [
  "auto_policy", // policy allows automatic execution (read/sandbox)
  "auto_trust", // earned trust reached
  "ceo_approved",
  "gate_approved", // the CEO approved the artifact this action is derived from
  "ceo_rejected",
  "denied_policy",
  "denied_guard",
  "denied_kill_switch",
  "denied_role",
  "denied_rate_limit",
] as const;
export type ActionDecision = (typeof ACTION_DECISIONS)[number];

/** The CEO's (or an automated verifier's) judgement of an executed action; "bad" resets earned trust. */
export const ACTION_OUTCOMES = ["unknown", "good", "bad"] as const;
export type ActionOutcome = (typeof ACTION_OUTCOMES)[number];

export const CONNECTION_STATUSES = ["connected", "error", "disconnected"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const CHANGE_KINDS = ["code", "deploy", "config", "billing", "content", "legal", "data"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export const CHANGE_STATUSES = ["proposed", "applied", "merged", "reverted", "discarded"] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];

export const INCIDENT_SOURCES = ["sentry", "ci", "sandbox", "manual", "monitor"] as const;
export type IncidentSource = (typeof INCIDENT_SOURCES)[number];

export const INCIDENT_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const INCIDENT_STATUSES = ["open", "triaging", "fixing", "fix_proposed", "resolved", "ignored", "regressed"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** Binary outputs stored outside Postgres (UI recordings, screenshots, test reports). */
export const ASSET_KINDS = ["video", "image", "report", "log"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** Dimension of every memory embedding. Changing it requires a migration and re-embedding all memories. */
export const EMBEDDING_DIMENSIONS = 1536;

export * from "./product-profile.js";
export * from "./blueprint.js";
