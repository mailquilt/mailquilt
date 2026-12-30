-- mailquilt:no-transaction
ALTER TABLE "billing_usage_periods" ADD COLUMN IF NOT EXISTS "org_soft_quota_alert_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "monthly_soft_send_quota" bigint;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "monthly_hard_send_quota" bigint;--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_monthly_soft_send_quota_check", ADD CONSTRAINT "organizations_monthly_soft_send_quota_check" CHECK ("monthly_soft_send_quota" is null or "monthly_soft_send_quota" > 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_monthly_soft_send_quota_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_monthly_hard_send_quota_check", ADD CONSTRAINT "organizations_monthly_hard_send_quota_check" CHECK ("monthly_hard_send_quota" is null or "monthly_hard_send_quota" > 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_monthly_hard_send_quota_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_monthly_send_quota_order_check", ADD CONSTRAINT "organizations_monthly_send_quota_order_check" CHECK ("monthly_soft_send_quota" is null or "monthly_hard_send_quota" is null or "monthly_soft_send_quota" <= "monthly_hard_send_quota") NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_monthly_send_quota_order_check";
