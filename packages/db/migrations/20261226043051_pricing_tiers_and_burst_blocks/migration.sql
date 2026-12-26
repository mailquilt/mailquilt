-- mailquilt:no-transaction
ALTER TABLE "billing_accounts" ADD COLUMN IF NOT EXISTS "extra_burst_blocks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_accounts" DROP CONSTRAINT IF EXISTS "billing_accounts_extra_burst_blocks_check", ADD CONSTRAINT "billing_accounts_extra_burst_blocks_check" CHECK ("extra_burst_blocks" >= 0 and ("plan" in ('pro', 'agency') or "extra_burst_blocks" = 0)) NOT VALID;--> statement-breakpoint
ALTER TABLE "billing_accounts" VALIDATE CONSTRAINT "billing_accounts_extra_burst_blocks_check";--> statement-breakpoint
ALTER TABLE "billing_accounts" DROP CONSTRAINT IF EXISTS "billing_accounts_plan_check", ADD CONSTRAINT "billing_accounts_plan_check" CHECK ("plan" in ('starter', 'pro', 'scale', 'agency')) NOT VALID;--> statement-breakpoint
ALTER TABLE "billing_accounts" VALIDATE CONSTRAINT "billing_accounts_plan_check";--> statement-breakpoint
ALTER TABLE "billing_accounts" DROP CONSTRAINT IF EXISTS "billing_accounts_extra_organizations_check", ADD CONSTRAINT "billing_accounts_extra_organizations_check" CHECK ("extra_organizations" >= 0 and ("plan" in ('pro', 'scale', 'agency') or "extra_organizations" = 0)) NOT VALID;--> statement-breakpoint
ALTER TABLE "billing_accounts" VALIDATE CONSTRAINT "billing_accounts_extra_organizations_check";


