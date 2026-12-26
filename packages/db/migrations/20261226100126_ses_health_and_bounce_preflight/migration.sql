-- mailquilt:no-transaction
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_enforcement_status" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_sending_enabled" boolean;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_health_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_health_alerted_status" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_bounce_preflight_status" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_bounce_preflight_message_id" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_bounce_preflight_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_bounce_preflight_confirmed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_connections_ses_preflight_message_id_idx" ON "provider_connections" ("organization_id","ses_bounce_preflight_message_id") WHERE "ses_bounce_preflight_message_id" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_connections_ses_health_poll_idx" ON "provider_connections" ("ses_health_checked_at","id") WHERE "provider" = 'ses';--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_enforcement_status_check", ADD CONSTRAINT "provider_connections_ses_enforcement_status_check" CHECK ("ses_enforcement_status" is null or ("provider" = 'ses' and "ses_enforcement_status" in ('HEALTHY', 'PROBATION', 'SHUTDOWN'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_enforcement_status_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_health_alerted_status_check", ADD CONSTRAINT "provider_connections_ses_health_alerted_status_check" CHECK ("ses_health_alerted_status" is null or ("provider" = 'ses' and "ses_health_alerted_status" in ('PROBATION', 'SHUTDOWN', 'SENDING_DISABLED'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_health_alerted_status_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_health_provider_check", ADD CONSTRAINT "provider_connections_ses_health_provider_check" CHECK ("provider" = 'ses' or ("ses_sending_enabled" is null and "ses_health_checked_at" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_health_provider_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_bounce_preflight_status_check", ADD CONSTRAINT "provider_connections_ses_bounce_preflight_status_check" CHECK ("ses_bounce_preflight_status" is null or ("provider" = 'ses' and "ses_bounce_preflight_status" in ('pending', 'passed', 'failed'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_bounce_preflight_status_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_bounce_preflight_pair_check", ADD CONSTRAINT "provider_connections_ses_bounce_preflight_pair_check" CHECK (("ses_bounce_preflight_status" is null) = ("ses_bounce_preflight_started_at" is null) and (("ses_bounce_preflight_status" is not null and "ses_bounce_preflight_status" = 'passed') = ("ses_bounce_preflight_confirmed_at" is not null))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_bounce_preflight_pair_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_bounce_preflight_provider_check", ADD CONSTRAINT "provider_connections_ses_bounce_preflight_provider_check" CHECK ("provider" = 'ses' or ("ses_bounce_preflight_message_id" is null and "ses_bounce_preflight_started_at" is null and "ses_bounce_preflight_confirmed_at" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_bounce_preflight_provider_check";
