ALTER TABLE "repo_revisions" DROP CONSTRAINT "repo_revisions_disposition_chk";--> statement-breakpoint
ALTER TABLE "repo_revisions" ADD CONSTRAINT "repo_revisions_disposition_chk" CHECK ("disposition" IN ('received', 'working', 'none', 'pending_ack', 'pending_review', 'rerun_queued', 'escalated', 'deferred', 'superseded', 'acknowledged', 'declined'));--> statement-breakpoint
ALTER TABLE "repo_revisions" ADD COLUMN "dispatched_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "repo_revisions_product_disposition_idx" ON "repo_revisions" USING btree ("product_id","disposition");
