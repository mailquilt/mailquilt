-- mailquilt:no-transaction
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_tenant_status" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_tenant_status_origin" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_tenant_status_cause" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_tenant_status_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "ses_tenant_status_alerted_status" text;--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_tenant_status_check", ADD CONSTRAINT "provider_connections_ses_tenant_status_check" CHECK ("ses_tenant_status" is null or ("provider" = 'ses' and "ses_tenant_status" in ('ENABLED', 'REINSTATED', 'DISABLED'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_tenant_status_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_tenant_status_origin_check", ADD CONSTRAINT "provider_connections_ses_tenant_status_origin_check" CHECK ("ses_tenant_status_origin" is null or ("provider" = 'ses' and "ses_tenant_status_origin" in ('CUSTOMER_MANAGED', 'AWS_SES'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_tenant_status_origin_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_tenant_status_alerted_check", ADD CONSTRAINT "provider_connections_ses_tenant_status_alerted_check" CHECK ("ses_tenant_status_alerted_status" is null or ("provider" = 'ses' and "ses_tenant_status_alerted_status" in ('DISABLED'))) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_tenant_status_alerted_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_ses_tenant_provider_check", ADD CONSTRAINT "provider_connections_ses_tenant_provider_check" CHECK ("provider" = 'ses' or ("ses_tenant_status_cause" is null and "ses_tenant_status_updated_at" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_ses_tenant_provider_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_pause_reason_check", ADD CONSTRAINT "campaigns_pause_reason_check" CHECK ("pause_reason" is null or "pause_reason" in ('manual', 'complaint-rate', 'hard-bounce-rate', 'sample-failed', 'ses-tenant-disabled')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_pause_reason_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_pause_detail_pair_check", ADD CONSTRAINT "campaigns_pause_detail_pair_check" CHECK (coalesce("pause_reason" in ('complaint-rate', 'hard-bounce-rate', 'sample-failed', 'ses-tenant-disabled'), false) = ("pause_detail" is not null) and ("pause_detail" is null or btrim("pause_detail") <> '')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_pause_detail_pair_check";
