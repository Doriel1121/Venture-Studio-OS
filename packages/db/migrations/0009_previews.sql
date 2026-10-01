CREATE TABLE "previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"source_ref" text NOT NULL,
	"source_label" text NOT NULL,
	"commit_sha" text,
	"status" text DEFAULT 'starting' NOT NULL,
	"phase" text DEFAULT 'clone' NOT NULL,
	"url" text,
	"host_port" integer,
	"container_name" text NOT NULL,
	"network_name" text NOT NULL,
	"db_container" text,
	"workspace" text,
	"log_path" text NOT NULL,
	"profile" jsonb NOT NULL,
	"unapproved" boolean DEFAULT false NOT NULL,
	"error" text,
	"expires_at" timestamp with time zone NOT NULL,
	"ready_at" timestamp with time zone,
	"stopped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "previews_status_chk" CHECK ("status" IN ('starting', 'ready', 'failed', 'stopped', 'expired')),
	CONSTRAINT "previews_source_chk" CHECK ("source_kind" IN ('branch', 'pull_request', 'change_set'))
);--> statement-breakpoint
ALTER TABLE "previews" ADD CONSTRAINT "previews_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "previews_product_time_idx" ON "previews" USING btree ("product_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "previews_status_idx" ON "previews" USING btree ("status");
