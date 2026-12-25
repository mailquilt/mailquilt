-- mailquilt:no-transaction
ALTER TABLE "automation_deliveries" ADD COLUMN IF NOT EXISTS "human_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automation_deliveries" ADD COLUMN IF NOT EXISTS "clicked_url_hashes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_run_steps_organization_id_step_id_run_id_idx" ON "automation_run_steps" ("organization_id","step_id","run_id");