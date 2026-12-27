-- mailquilt:no-transaction
ALTER TABLE "billing_accounts" ADD COLUMN IF NOT EXISTS "last_webhook_occurred_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "outbound_webhook_deliveries_org_id_idx" ON "outbound_webhook_deliveries" ("organization_id","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "outbound_webhook_deliveries_org_webhook_id_idx" ON "outbound_webhook_deliveries" ("organization_id","webhook_id","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "outbound_webhook_deliveries_org_status_id_idx" ON "outbound_webhook_deliveries" ("organization_id","status","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "outbound_webhook_deliveries_retention_idx" ON "outbound_webhook_deliveries" ("created_at","id") WHERE "status" in ('delivered', 'failed');--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_webhook_deliveries_org_conn_idx" ON "provider_webhook_deliveries" ("organization_id","provider_connection_id") WHERE "provider_connection_id" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_webhook_deliveries_org_id_idx" ON "provider_webhook_deliveries" ("organization_id","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_webhook_deliveries_org_status_id_idx" ON "provider_webhook_deliveries" ("organization_id","status","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_webhook_deliveries_received_at_idx" ON "provider_webhook_deliveries" ("received_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_org_lower_to_email_idx" ON "transactional_messages" ("organization_id",lower("to_email"));--> statement-breakpoint
ALTER TABLE "provider_webhook_deliveries" DROP CONSTRAINT IF EXISTS "provider_webhook_deliveries_conn_fkey", ADD CONSTRAINT "provider_webhook_deliveries_conn_fkey" FOREIGN KEY ("organization_id","provider_connection_id") REFERENCES "provider_connections"("organization_id","id") ON DELETE SET NULL ("provider_connection_id") NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_webhook_deliveries" VALIDATE CONSTRAINT "provider_webhook_deliveries_conn_fkey";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "transactional_messages_organization_id_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "templates_organization_id_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "content_blocks_organization_id_id_idx";
