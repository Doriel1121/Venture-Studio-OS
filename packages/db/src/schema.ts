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
    createdAt: createdAt(),
  },
  (t) => [index("approvals_status_idx").on(t.status, t.createdAt)],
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
