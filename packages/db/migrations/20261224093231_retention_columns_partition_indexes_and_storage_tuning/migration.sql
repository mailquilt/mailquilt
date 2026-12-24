ALTER TABLE "automation_step_counts" ADD COLUMN IF NOT EXISTS "failed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
INSERT INTO "automation_step_counts" ("organization_id", "automation_id", "version_id", "step_id", "failed")
SELECT
  ars."organization_id",
  ar."automation_id",
  ar."version_id",
  ars."step_id",
  count(*)::int
FROM "automation_run_steps" AS ars
JOIN "automation_runs" AS ar
  ON ar."organization_id" = ars."organization_id"
 AND ar."id" = ars."run_id"
WHERE ars."status" = 'failed'
GROUP BY ars."organization_id", ar."automation_id", ar."version_id", ars."step_id"
ON CONFLICT ("organization_id", "version_id", "step_id")
DO UPDATE SET "failed" = EXCLUDED."failed";--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "recipients_pruned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "link_clicks_pruned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN IF NOT EXISTS "history_pruned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN IF NOT EXISTS "skipped_rows_pruned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_recipients_pruned_at_check" CHECK ("recipients_pruned_at" is null or "status" in ('sent', 'cancelled')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_link_clicks_pruned_at_check" CHECK ("link_clicks_pruned_at" is null or "status" in ('sent', 'cancelled')) NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_history_pruned_at_check" CHECK ("history_pruned_at" is null or "status" in ('completed', 'exited', 'failed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_skipped_rows_pruned_at_check" CHECK ("skipped_rows_pruned_at" is null or "status" in ('completed', 'failed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "automation_step_counts" DROP CONSTRAINT "automation_step_counts_non_negative_check", ADD CONSTRAINT "automation_step_counts_non_negative_check" CHECK ("entered" >= 0 and "waiting" >= 0 and "sent" >= 0 and "failed" >= 0 and "exited" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_recipients" SET (fillfactor = 80, autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "contact_engagement" SET (fillfactor = 70, autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "contacts" SET (fillfactor = 85, autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "subscriptions" SET (fillfactor = 85, autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "contact_import_rows" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "sns_messages" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "transactional_messages" SET (fillfactor = 80, autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
