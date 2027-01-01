-- mailquilt:no-transaction
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "suppression_sync_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "suppression_sync_include_unsubscribes" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "suppression_sync_last_error" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "suppression_sync_last_error_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "suppression_sync_retrying_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "provider_connections" SET "suppression_sync_enabled" = true WHERE "provider" = 'ses' AND "settings"->>'tenantName' IS NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_suppression_sync_provider_check", ADD CONSTRAINT "provider_connections_suppression_sync_provider_check" CHECK ("provider" in ('ses', 'mailgun', 'postmark', 'sendgrid') or (not "suppression_sync_enabled" and not "suppression_sync_include_unsubscribes" and "suppression_sync_last_error" is null and "suppression_sync_last_error_at" is null and "suppression_sync_retrying_count" = 0)) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_suppression_sync_provider_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_suppression_sync_error_pair_check", ADD CONSTRAINT "provider_connections_suppression_sync_error_pair_check" CHECK (("suppression_sync_last_error" is null) = ("suppression_sync_last_error_at" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_suppression_sync_error_pair_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_suppression_sync_retrying_count_check", ADD CONSTRAINT "provider_connections_suppression_sync_retrying_count_check" CHECK ("suppression_sync_retrying_count" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_suppression_sync_retrying_count_check";
