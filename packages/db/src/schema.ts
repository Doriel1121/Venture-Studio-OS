import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  AGENT_ROLES,
  APPROVAL_STATUSES,
  APPROVAL_TYPES,
  ARTIFACT_TYPES,
  BUDGET_CATEGORIES,
  EMBEDDING_DIMENSIONS,
  LEDGER_ENTRY_TYPES,
  MEMORY_KINDS,
  MEMORY_SCOPES,
  PRODUCT_STATUSES,
  RUN_STATUSES,
  TASK_STATUSES,
  WORKFLOW_GRAPHS,
  ACTION_DECISIONS,
  ACTION_OUTCOMES,
  ACTION_STATUSES,
  AUTONOMY_MODES,
  CHANGE_KINDS,
  CHANGE_STATUSES,
  CONNECTION_STATUSES,
  INCIDENT_SEVERITIES,
  INCIDENT_SOURCES,
  INCIDENT_STATUSES,
  TOOL_CATEGORIES,
  TOOL_RISKS,
  ASSET_KINDS,
  type ProductBlueprint,
  type ProductProfile,
} from "@vsos/shared";

// ─── Enums ──────────────────────────────────────────────────────────────────

export const agentRole = pgEnum("agent_role", AGENT_ROLES);
export const productStatus = pgEnum("product_status", PRODUCT_STATUSES);
export const runStatus = pgEnum("run_status", RUN_STATUSES);
export const taskStatus = pgEnum("task_status", TASK_STATUSES);
export const approvalType = pgEnum("approval_type", APPROVAL_TYPES);
export const approvalStatus = pgEnum("approval_status", APPROVAL_STATUSES);
export const memoryScope = pgEnum("memory_scope", MEMORY_SCOPES);
export const memoryKind = pgEnum("memory_kind", MEMORY_KINDS);
export const artifactType = pgEnum("artifact_type", ARTIFACT_TYPES);
export const ledgerEntryType = pgEnum("ledger_entry_type", LEDGER_ENTRY_TYPES);
export const budgetCategory = pgEnum("budget_category", BUDGET_CATEGORIES);
export const workflowGraph = pgEnum("workflow_graph", WORKFLOW_GRAPHS);
export const toolRisk = pgEnum("tool_risk", TOOL_RISKS);
export const toolCategory = pgEnum("tool_category", TOOL_CATEGORIES);
export const autonomyMode = pgEnum("autonomy_mode", AUTONOMY_MODES);
export const actionStatus = pgEnum("action_status", ACTION_STATUSES);
export const actionDecision = pgEnum("action_decision", ACTION_DECISIONS);
export const actionOutcome = pgEnum("action_outcome", ACTION_OUTCOMES);
export const connectionStatus = pgEnum("connection_status", CONNECTION_STATUSES);
export const changeKind = pgEnum("change_kind", CHANGE_KINDS);
export const changeStatus = pgEnum("change_status", CHANGE_STATUSES);
export const incidentSource = pgEnum("incident_source", INCIDENT_SOURCES);
export const incidentSeverity = pgEnum("incident_severity", INCIDENT_SEVERITIES);
export const incidentStatus = pgEnum("incident_status", INCIDENT_STATUSES);
export const assetKind = pgEnum("asset_kind", ASSET_KINDS);

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ─── Portfolio ──────────────────────────────────────────────────────────────

export const products = pgTable("products", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  tagline: text("tagline"),
  description: text("description"),
  status: productStatus("status").notNull().default("idea"),
  /** Monthly spending cap (USD) across all categories. Actual spend lives in budget_ledger. */
  monthlyBudgetUsd: numeric("monthly_budget_usd", { precision: 12, scale: 2, mode: "number" }).notNull().default(0),
  repoUrl: text("repo_url"),
  /** Structured product knowledge (vision, personas, pricing, brand, tech, GTM…) fed to every agent. */
  profile: jsonb("profile").$type<Partial<ProductProfile>>().notNull().default({}),
  /**
   * CEO-approved Product Blueprint. Written once at intake approval and never patched.
   * Null for ventures registered before conversational intake.
   */
  blueprint: jsonb("blueprint").$type<ProductBlueprint | null>(),
  /** Tip of the branch last reported by GitHub. Approvals stay current only while they match this SHA. */
  headBranch: text("head_branch"),
  headSha: text("head_sha"),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Time series of business metrics. The latest row is the product's current state. */
export const productMetrics = pgTable(
  "product_metrics",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    mrrCents: bigint("mrr_cents", { mode: "number" }).notNull().default(0),
    activeUsers: integer("active_users").notNull().default(0),
    signups: integer("signups").notNull().default(0),
    cacCents: bigint("cac_cents", { mode: "number" }),
    ltvCents: bigint("ltv_cents", { mode: "number" }),
    churnRate: real("churn_rate"),
    extra: jsonb("extra").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("product_metrics_product_time_idx").on(t.productId, t.capturedAt.desc())],
);

// ─── Orchestration ──────────────────────────────────────────────────────────

/** One LangGraph execution. `threadId` is the checkpointer key used to pause and resume. */
export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    graph: workflowGraph("graph").notNull(),
    threadId: text("thread_id").notNull().unique(),
    status: runStatus("status").notNull().default("queued"),
    currentNode: text("current_node"),
    goal: text("goal").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    error: text("error"),
    /** Diagnosis of the last failure (category, plain-language fix) and the automatic recovery scheduled for it. */
    failure: jsonb("failure").$type<Record<string, unknown>>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("workflow_runs_product_status_idx").on(t.productId, t.status)],
);

export const agentTasks = pgTable(
  "agent_tasks",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => agentTasks.id, { onDelete: "set null" }),
    agentRole: agentRole("agent_role").notNull(),
    /** Distinguishes repeated tasks of one role in a run (e.g. each Dev work item). */
    workItemKey: text("work_item_key").notNull().default("main"),
    title: text("title").notNull(),
    description: text("description"),
    status: taskStatus("status").notNull().default("queued"),
    requiresApproval: boolean("requires_approval").notNull().default(false),
    /** Act → critic iterations used so far. */
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    output: jsonb("output").$type<Record<string, unknown>>(),
    /** Critic verdicts per attempt: [{ attempt, passed, score, feedback }]. */
    reviews: jsonb("reviews").$type<Array<Record<string, unknown>>>().notNull().default([]),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("agent_tasks_product_status_idx").on(t.productId, t.status),
    uniqueIndex("agent_tasks_run_role_item_uq").on(t.runId, t.agentRole, t.workItemKey),
  ],
);

/** Human-in-the-loop queue. The CEO's decision and note are fed back into the paused graph. */
export const approvals = pgTable(
  "approvals",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "cascade" }),
    type: approvalType("type").notNull(),
    /** Makes approval creation idempotent when a graph node is re-executed. */
    dedupeKey: text("dedupe_key").notNull().unique(),
    status: approvalStatus("status").notNull().default("pending"),
    requestedBy: agentRole("requested_by").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    /** What the CEO reviews (PRD excerpt, design spec, budget request…). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** Amount requested (USD), for budget approvals. */
    amountUsd: numeric("amount_usd", { precision: 12, scale: 2, mode: "number" }),
    decisionNote: text("decision_note"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Repository SHA this decision was made against. Null until the product has a known head. */
    baseSha: text("base_sha"),
    /** `stale` once the branch moved and this decision no longer covers the head. */
    revisionStatus: text("revision_status").notNull().default("current"),
    createdAt: createdAt(),
  },
  (t) => [
    index("approvals_status_idx").on(t.status, t.createdAt),
    check("approvals_revision_status_chk", sql`${t.revisionStatus} in ('current', 'stale')`),
  ],
);

/** One row per commit the studio has seen on a product branch, and what it did about it. */
export const repoRevisions = pgTable(
  "repo_revisions",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    repo: text("repo").notNull(),
    branch: text("branch").notNull(),
    commitSha: text("commit_sha").notNull(),
    beforeSha: text("before_sha"),
    source: text("source").notNull(),
    event: text("event").notNull(),
    changedPaths: jsonb("changed_paths").$type<string[]>().notNull().default([]),
    commitMessage: text("commit_message"),
    classification: text("classification").notNull(),
    disposition: text("disposition").notNull().default("received"),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    approvalId: uuid("approval_id").references(() => approvals.id, { onDelete: "set null" }),
    /** When a review run was started for this revision. Counts toward the venture's daily cap. */
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("repo_revisions_product_sha_branch_uq").on(t.productId, t.commitSha, t.branch),
    index("repo_revisions_product_time_idx").on(t.productId, t.createdAt.desc()),
    index("repo_revisions_product_disposition_idx").on(t.productId, t.disposition),
    check("repo_revisions_source_chk", sql`${t.source} in ('studio', 'external')`),
    check("repo_revisions_event_chk", sql`${t.event} in ('push', 'pull_request')`),
    check("repo_revisions_classification_chk", sql`${t.classification} in ('covered', 'in_scope', 'contract_code', 'contract_product', 'blueprint')`),
    check(
      "repo_revisions_disposition_chk",
      sql`${t.disposition} in ('received', 'working', 'none', 'pending_ack', 'pending_review', 'rerun_queued', 'escalated', 'deferred', 'superseded', 'acknowledged', 'declined')`,
    ),
  ],
);

/** Versioned agent outputs: research reports, PRDs, designs, architecture docs, PRs. */
export const artifacts = pgTable(
  "artifacts",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    type: artifactType("type").notNull(),
    title: text("title").notNull(),
    version: integer("version").notNull().default(1),
    /** Human-readable rendering (markdown). */
    content: text("content"),
    /** The structured output, consumed by downstream agents through their contracts. */
    data: jsonb("data").$type<Record<string, unknown>>(),
    uri: text("uri"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("artifacts_product_type_title_version_uq").on(t.productId, t.type, t.title, t.version)],
);

/** Append-only activity feed behind the Agent Status Center. */
export const agentEvents = pgTable(
  "agent_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    agentRole: agentRole("agent_role"),
    type: text("type").notNull(),
    message: text("message").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("agent_events_product_time_idx").on(t.productId, t.createdAt.desc()),
    index("agent_events_run_idx").on(t.runId),
  ],
);

// ─── Memory ─────────────────────────────────────────────────────────────────

/**
 * Organizational memory used for RAG.
 *   scope = 'studio'  → the OS and its agents improving themselves across all ventures (productId is null)
 *   scope = 'product' → insights about one product (productId required)
 * agentRole null means the memory is shared with every agent.
 */
export const memories = pgTable(
  "memories",
  {
    id: id(),
    scope: memoryScope("scope").notNull(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    agentRole: agentRole("agent_role"),
    kind: memoryKind("kind").notNull(),
    content: text("content").notNull(),
    /** Null until embedded; rows without an embedding are backfilled and skipped by retrieval. */
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text("embedding_model"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    sourceTaskId: uuid("source_task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    /** -1 (led to failure) … +1 (led to success). Retrieval ranks by similarity weighted by this. */
    outcomeScore: real("outcome_score").notNull().default(0),
    usageCount: integer("usage_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "memories_scope_product_chk",
      sql`(${t.scope} = 'studio' AND ${t.productId} IS NULL) OR (${t.scope} = 'product' AND ${t.productId} IS NOT NULL)`,
    ),
    check("memories_outcome_score_chk", sql`${t.outcomeScore} BETWEEN -1 AND 1`),
    index("memories_embedding_hnsw_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("memories_scope_product_role_idx").on(t.scope, t.productId, t.agentRole),
  ],
);

// ─── Cost & budget ──────────────────────────────────────────────────────────

/** One row per LLM call, so every token is attributable to a product, run, task and agent. */
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: id(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    agentRole: agentRole("agent_role"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 14, scale: 6, mode: "number" }).notNull().default(0),
    latencyMs: integer("latency_ms"),
    createdAt: createdAt(),
  },
  (t) => [
    index("llm_usage_product_time_idx").on(t.productId, t.createdAt),
    index("llm_usage_run_idx").on(t.runId),
  ],
);

/**
 * Money movements per product in USD (6 decimals, so sub-cent LLM calls are exact).
 * Allocations are positive, spend is negative: remaining budget = SUM(amount_usd) for the period.
 */
export const budgetLedger = pgTable(
  "budget_ledger",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    entryType: ledgerEntryType("entry_type").notNull(),
    category: budgetCategory("category").notNull(),
    amountUsd: numeric("amount_usd", { precision: 14, scale: 6, mode: "number" }).notNull(),
    description: text("description").notNull(),
    approvalId: uuid("approval_id").references(() => approvals.id, { onDelete: "set null" }),
    ref: jsonb("ref").$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("budget_ledger_product_time_idx").on(t.productId, t.occurredAt)],
);

// ─── Action layer: integrations, guarded tools, autonomy, audit trails ──────

/**
 * Credentials for an integration, per product (or studio-wide when productId is null).
 * Secrets are AES-256-GCM encrypted with VAULT_KEY and never returned by the API; `hints` keeps masked
 * previews ("ghp_…a1b2") so the CEO can tell which credential is stored.
 */
export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: id(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    integration: text("integration").notNull(),
    status: connectionStatus("status").notNull().default("disconnected"),
    credentialsEnc: text("credentials_enc"),
    hints: jsonb("hints").$type<Record<string, string>>().notNull().default({}),
    /** Non-secret settings, e.g. { "mode": "test" } for Stripe or { "defaultBranch": "main" }. */
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("integration_connections_scope_uq").on(t.integration, t.productId).nullsNotDistinct()],
);

/**
 * Configurable autonomy. Scope is '*' | 'category:<category>' | 'risk:<risk>' | 'tool:<toolId>'; the most
 * specific matching row wins, product rows beat studio rows (productId null). Hard floors in code always apply:
 * forbidden tools never run, and a policy can never grant more autonomy than the tool itself allows.
 */
export const autonomyPolicies = pgTable(
  "autonomy_policies",
  {
    id: id(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    scope: text("scope").notNull(),
    mode: autonomyMode("mode").notNull(),
    /** earned_trust: consecutive successful, approved executions required before running automatically. */
    trustThreshold: integer("trust_threshold").notNull().default(5),
    /** Cap on automatic executions per 24h for this scope; beyond it the CEO is asked again. */
    maxAutoPerDay: integer("max_auto_per_day").notNull().default(10),
    /** After a failure or a "bad" outcome, no automatic execution for this many hours. */
    cooldownHours: integer("cooldown_hours").notNull().default(24),
    /** Every N automatic executions, ask the CEO once more (periodic human re-verification). */
    reconfirmEvery: integer("reconfirm_every").notNull().default(20),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("autonomy_policies_scope_uq").on(t.productId, t.scope).nullsNotDistinct()],
);

/** Append-only audit trail of every real-world action an agent proposed — allowed, blocked or executed. */
export const toolInvocations = pgTable(
  "tool_invocations",
  {
    id: id(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    agentRole: agentRole("agent_role"),
    toolId: text("tool_id").notNull(),
    integration: text("integration").notNull(),
    risk: toolRisk("risk").notNull(),
    /** Risk after dynamic assessment of this specific input (e.g. a PR touching auth code is escalated). */
    effectiveRisk: toolRisk("effective_risk").notNull(),
    riskFactors: jsonb("risk_factors").$type<string[]>().notNull().default([]),
    category: toolCategory("category").notNull(),
    status: actionStatus("status").notNull().default("proposed"),
    decision: actionDecision("decision"),
    decisionReason: text("decision_reason"),
    /** Deterministic key (run/task/tool/index or input hash): the same action is never executed twice. */
    idempotencyKey: text("idempotency_key").notNull().unique(),
    /** Input with secrets redacted. */
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    inputHash: text("input_hash").notNull(),
    /** Human-readable preview shown to the CEO before approval (markdown: diff, commands, amounts). */
    preview: text("preview").notNull().default(""),
    /** Why the agent/system wants this action, and the evidence behind it. */
    rationale: text("rationale"),
    guardViolations: jsonb("guard_violations").$type<string[]>().notNull().default([]),
    executionMode: text("execution_mode").notNull().default("mock"),
    output: jsonb("output").$type<Record<string, unknown>>(),
    error: text("error"),
    approvalId: uuid("approval_id").references(() => approvals.id, { onDelete: "set null" }),
    outcome: actionOutcome("outcome").notNull().default("unknown"),
    outcomeNote: text("outcome_note"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tool_invocations_product_tool_time_idx").on(t.productId, t.toolId, t.createdAt.desc()),
    index("tool_invocations_status_idx").on(t.status),
    index("tool_invocations_run_idx").on(t.runId),
  ],
);

/** What changed in a product, why, who authorized it, and how to undo it. */
export const changeLog = pgTable(
  "change_log",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    kind: changeKind("kind").notNull(),
    status: changeStatus("status").notNull().default("proposed"),
    title: text("title").notNull(),
    summary: text("summary"),
    /** Links: { prUrl, prNumber, branch, commitSha, deployUrl, … } */
    refs: jsonb("refs").$type<Record<string, unknown>>().notNull().default({}),
    toolInvocationId: uuid("tool_invocation_id").references(() => toolInvocations.id, { onDelete: "set null" }),
    incidentId: uuid("incident_id"),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    agentRole: agentRole("agent_role"),
    /** "ceo", "gate", "policy:auto", "policy:earned_trust" */
    authorizedBy: text("authorized_by").notNull(),
    rollback: text("rollback"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("change_log_product_time_idx").on(t.productId, t.createdAt.desc())],
);

/** Bugs and production problems, and how each was fixed (the auto-healing trail). */
export const incidents = pgTable(
  "incidents",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    source: incidentSource("source").notNull(),
    externalId: text("external_id"),
    externalUrl: text("external_url"),
    /** Stable grouping key (Sentry issue id / error signature) used for de-duplication. */
    fingerprint: text("fingerprint").notNull(),
    title: text("title").notNull(),
    severity: incidentSeverity("severity").notNull().default("medium"),
    status: incidentStatus("status").notNull().default("open"),
    occurrences: integer("occurrences").notNull().default(1),
    culprit: text("culprit"),
    /** Stack trace / log excerpt with secrets and personal data scrubbed before storage. */
    evidence: text("evidence"),
    rootCause: text("root_cause"),
    fixSummary: text("fix_summary"),
    fixChangeId: uuid("fix_change_id").references(() => changeLog.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("incidents_fingerprint_uq").on(t.productId, t.source, t.fingerprint),
    index("incidents_product_status_idx").on(t.productId, t.status),
  ],
);

/** Global switches, e.g. { key: "actions.kill_switch", value: { engaged: true, reason, by, at } }. */
export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: updatedAt(),
});

/**
 * Local playground environments: a venture's app built from a branch, pull request or change set and served on
 * 127.0.0.1 for the CEO to try before anything ships. Containers are labelled with the preview id and removed on stop.
 */
export const previews = pgTable(
  "previews",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** branch | pull_request | change_set */
    sourceKind: text("source_kind").notNull(),
    /** Branch name, PR number, or artifact / task id of the change set. */
    sourceRef: text("source_ref").notNull(),
    sourceLabel: text("source_label").notNull(),
    commitSha: text("commit_sha"),
    /** starting | ready | failed | stopped | expired */
    status: text("status").notNull().default("starting"),
    /** clone | database | install | setup | start | health | ready */
    phase: text("phase").notNull().default("clone"),
    url: text("url"),
    hostPort: integer("host_port"),
    containerName: text("container_name").notNull(),
    networkName: text("network_name").notNull(),
    dbContainer: text("db_container"),
    workspace: text("workspace"),
    logPath: text("log_path").notNull(),
    profile: jsonb("profile").$type<Record<string, unknown>>().notNull(),
    /** Runs agent code the CEO has not approved yet (acknowledged explicitly when started). */
    unapproved: boolean("unapproved").notNull().default(false),
    error: text("error"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("previews_product_time_idx").on(t.productId, t.createdAt.desc()),
    index("previews_status_idx").on(t.status),
    check("previews_status_chk", sql`${t.status} in ('starting', 'ready', 'failed', 'stopped', 'expired')`),
    check("previews_source_chk", sql`${t.sourceKind} in ('branch', 'pull_request', 'change_set')`),
  ],
);

/**
 * Binary outputs (UI recordings, screenshots, test reports) stored on disk / object storage, not in Postgres.
 * `storageKey` is relative to ASSETS_DIR; `sha256` lets anyone verify the file was not altered.
 */
export const assets = pgTable(
  "assets",
  {
    id: id(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => workflowRuns.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    toolInvocationId: uuid("tool_invocation_id").references(() => toolInvocations.id, { onDelete: "set null" }),
    kind: assetKind("kind").notNull(),
    name: text("name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("assets_product_time_idx").on(t.productId, t.createdAt.desc()), index("assets_run_idx").on(t.runId)],
);
