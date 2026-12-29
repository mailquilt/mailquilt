-- mailquilt:no-transaction
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "recipients_pruning_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_recipients_pruning_started_at_check", ADD CONSTRAINT "campaigns_recipients_pruning_started_at_check" CHECK ("recipients_pruning_started_at" is null or "status" in ('sent', 'cancelled')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_recipients_pruning_started_at_check";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "incoming_webhooks_organization_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "automation_versions_organization_id_automation_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "outbound_webhooks_organization_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "incoming_webhook_deduplications_webhook_idx";
