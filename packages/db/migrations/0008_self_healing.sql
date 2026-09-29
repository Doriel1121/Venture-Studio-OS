ALTER TYPE "public"."agent_role" ADD VALUE 'sre';--> statement-breakpoint
ALTER TYPE "public"."artifact_type" ADD VALUE 'incident_fix';--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "failure" jsonb;
