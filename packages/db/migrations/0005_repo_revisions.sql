ALTER TABLE "products" ADD COLUMN "head_branch" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "head_sha" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "base_sha" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "revision_status" text DEFAULT 'current' NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_revision_status_chk" CHECK ("revision_status" IN ('current', 'stale'));--> statement-breakpoint
CREATE TABLE "repo_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"repo" text NOT NULL,
	"branch" text NOT NULL,
	"commit_sha" text NOT NULL,
	"before_sha" text,
	"source" text NOT NULL,
	"event" text NOT NULL,
	"changed_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"commit_message" text,
	"classification" text NOT NULL,
	"disposition" text DEFAULT 'received' NOT NULL,
	"run_id" uuid,
	"approval_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repo_revisions_source_chk" CHECK ("source" IN ('studio', 'external')),
	CONSTRAINT "repo_revisions_event_chk" CHECK ("event" IN ('push', 'pull_request')),
	CONSTRAINT "repo_revisions_classification_chk" CHECK ("classification" IN ('covered', 'in_scope', 'contract_code', 'contract_product', 'blueprint')),
	CONSTRAINT "repo_revisions_disposition_chk" CHECK ("disposition" IN ('received', 'working', 'none', 'pending_ack', 'rerun_queued', 'escalated', 'deferred', 'acknowledged', 'declined'))
);--> statement-breakpoint
ALTER TABLE "repo_revisions" ADD CONSTRAINT "repo_revisions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_revisions" ADD CONSTRAINT "repo_revisions_run_id_workflow_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repo_revisions" ADD CONSTRAINT "repo_revisions_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repo_revisions_product_sha_branch_uq" ON "repo_revisions" USING btree ("product_id","commit_sha","branch");--> statement-breakpoint
CREATE INDEX "repo_revisions_product_time_idx" ON "repo_revisions" USING btree ("product_id","created_at" DESC);
