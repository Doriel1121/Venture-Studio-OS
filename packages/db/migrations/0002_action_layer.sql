CREATE TYPE "public"."action_decision" AS ENUM('auto_policy', 'auto_trust', 'ceo_approved', 'gate_approved', 'ceo_rejected', 'denied_policy', 'denied_guard', 'denied_kill_switch', 'denied_role', 'denied_rate_limit');--> statement-breakpoint
CREATE TYPE "public"."action_outcome" AS ENUM('unknown', 'good', 'bad');--> statement-breakpoint
CREATE TYPE "public"."action_status" AS ENUM('proposed', 'awaiting_approval', 'approved', 'denied', 'executing', 'succeeded', 'failed', 'rolled_back');--> statement-breakpoint
CREATE TYPE "public"."autonomy_mode" AS ENUM('never', 'always_ask', 'earned_trust', 'auto');--> statement-breakpoint
CREATE TYPE "public"."change_kind" AS ENUM('code', 'deploy', 'config', 'billing', 'content', 'legal', 'data');--> statement-breakpoint
CREATE TYPE "public"."change_status" AS ENUM('proposed', 'applied', 'merged', 'reverted', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."connection_status" AS ENUM('connected', 'error', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."incident_severity" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."incident_source" AS ENUM('sentry', 'ci', 'sandbox', 'manual', 'monitor');--> statement-breakpoint
CREATE TYPE "public"."incident_status" AS ENUM('open', 'triaging', 'fixing', 'fix_proposed', 'resolved', 'ignored', 'regressed');--> statement-breakpoint
CREATE TYPE "public"."tool_category" AS ENUM('code', 'deploy', 'billing', 'messaging', 'content', 'analytics', 'design', 'compute');--> statement-breakpoint
CREATE TYPE "public"."tool_risk" AS ENUM('read', 'sandbox', 'reversible', 'irreversible', 'forbidden');--> statement-breakpoint
ALTER TYPE "public"."approval_type" ADD VALUE 'action' BEFORE 'other';--> statement-breakpoint
CREATE TABLE "autonomy_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid,
	"scope" text NOT NULL,
	"mode" "autonomy_mode" NOT NULL,
	"trust_threshold" integer DEFAULT 5 NOT NULL,
	"max_auto_per_day" integer DEFAULT 10 NOT NULL,
	"cooldown_hours" integer DEFAULT 24 NOT NULL,
	"reconfirm_every" integer DEFAULT 20 NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autonomy_policies_scope_uq" UNIQUE NULLS NOT DISTINCT("product_id","scope")
);
--> statement-breakpoint
CREATE TABLE "change_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"kind" "change_kind" NOT NULL,
	"status" "change_status" DEFAULT 'proposed' NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"refs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tool_invocation_id" uuid,
	"incident_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"agent_role" "agent_role",
	"authorized_by" text NOT NULL,
	"rollback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"source" "incident_source" NOT NULL,
	"external_id" text,
	"external_url" text,
	"fingerprint" text NOT NULL,
	"title" text NOT NULL,
	"severity" "incident_severity" DEFAULT 'medium' NOT NULL,
	"status" "incident_status" DEFAULT 'open' NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"culprit" text,
	"evidence" text,
	"root_cause" text,
	"fix_summary" text,
	"fix_change_id" uuid,
	"run_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid,
	"integration" text NOT NULL,
	"status" "connection_status" DEFAULT 'disconnected' NOT NULL,
	"credentials_enc" text,
	"hints" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_connections_scope_uq" UNIQUE NULLS NOT DISTINCT("integration","product_id")
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_invocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid,
	"run_id" uuid,
	"task_id" uuid,
	"agent_role" "agent_role",
	"tool_id" text NOT NULL,
	"integration" text NOT NULL,
	"risk" "tool_risk" NOT NULL,
	"effective_risk" "tool_risk" NOT NULL,
	"risk_factors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"category" "tool_category" NOT NULL,
	"status" "action_status" DEFAULT 'proposed' NOT NULL,
	"decision" "action_decision",
	"decision_reason" text,
	"idempotency_key" text NOT NULL,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"input_hash" text NOT NULL,
	"preview" text DEFAULT '' NOT NULL,
	"rationale" text,
	"guard_violations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"execution_mode" text DEFAULT 'mock' NOT NULL,
	"output" jsonb,
	"error" text,
	"approval_id" uuid,
	"outcome" "action_outcome" DEFAULT 'unknown' NOT NULL,
	"outcome_note" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_invocations_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "autonomy_policies" ADD CONSTRAINT "autonomy_policies_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_log" ADD CONSTRAINT "change_log_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_log" ADD CONSTRAINT "change_log_tool_invocation_id_tool_invocations_id_fk" FOREIGN KEY ("tool_invocation_id") REFERENCES "public"."tool_invocations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_log" ADD CONSTRAINT "change_log_run_id_workflow_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_log" ADD CONSTRAINT "change_log_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_fix_change_id_change_log_id_fk" FOREIGN KEY ("fix_change_id") REFERENCES "public"."change_log"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_run_id_workflow_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_invocations" ADD CONSTRAINT "tool_invocations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_invocations" ADD CONSTRAINT "tool_invocations_run_id_workflow_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_invocations" ADD CONSTRAINT "tool_invocations_task_id_agent_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."agent_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_invocations" ADD CONSTRAINT "tool_invocations_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "change_log_product_time_idx" ON "change_log" USING btree ("product_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_fingerprint_uq" ON "incidents" USING btree ("product_id","source","fingerprint");--> statement-breakpoint
CREATE INDEX "incidents_product_status_idx" ON "incidents" USING btree ("product_id","status");--> statement-breakpoint
CREATE INDEX "tool_invocations_product_tool_time_idx" ON "tool_invocations" USING btree ("product_id","tool_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tool_invocations_status_idx" ON "tool_invocations" USING btree ("status");--> statement-breakpoint
CREATE INDEX "tool_invocations_run_idx" ON "tool_invocations" USING btree ("run_id");