-- mailquilt:no-transaction
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "ab_phase" text;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "ab_variant_id" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_test_json" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_variant_content_json" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_test_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_holdout_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_evaluate_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_winner_variant_id" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_winner_selected_by" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_winner_selected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "ab_summary_json" jsonb;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_ab_test_active_idx" ON "campaign_recipients" ("organization_id","campaign_id") WHERE "ab_phase" = 'test' and "status" in ('queued', 'sending');--> statement-breakpoint
ALTER TABLE "campaign_recipients" DROP CONSTRAINT IF EXISTS "campaign_recipients_ab_phase_check", ADD CONSTRAINT "campaign_recipients_ab_phase_check" CHECK ("ab_phase" is null or "ab_phase" in ('test', 'holdout')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_recipients" VALIDATE CONSTRAINT "campaign_recipients_ab_phase_check";--> statement-breakpoint
ALTER TABLE "campaign_recipients" DROP CONSTRAINT IF EXISTS "campaign_recipients_ab_variant_id_check", ADD CONSTRAINT "campaign_recipients_ab_variant_id_check" CHECK ("ab_variant_id" is null or "ab_variant_id" in ('A', 'B', 'C')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_recipients" VALIDATE CONSTRAINT "campaign_recipients_ab_variant_id_check";--> statement-breakpoint
ALTER TABLE "campaign_recipients" DROP CONSTRAINT IF EXISTS "campaign_recipients_ab_pair_check", ADD CONSTRAINT "campaign_recipients_ab_pair_check" CHECK (("ab_phase" = 'test' and "ab_variant_id" is not null) or ("ab_phase" = 'holdout' and "ab_variant_id" is null) or ("ab_phase" is null and "ab_variant_id" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_recipients" VALIDATE CONSTRAINT "campaign_recipients_ab_pair_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_test_json_check", ADD CONSTRAINT "campaigns_ab_test_json_check" CHECK ("ab_test_json" is null or jsonb_typeof("ab_test_json") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_test_json_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_variant_content_json_check", ADD CONSTRAINT "campaigns_ab_variant_content_json_check" CHECK ("ab_variant_content_json" is null or ("ab_test_json" is not null and jsonb_typeof("ab_variant_content_json") = 'array')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_variant_content_json_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_summary_json_check", ADD CONSTRAINT "campaigns_ab_summary_json_check" CHECK ("ab_summary_json" is null or ("ab_test_json" is not null and jsonb_typeof("ab_summary_json") = 'object')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_summary_json_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_mutual_exclusion_check", ADD CONSTRAINT "campaigns_ab_mutual_exclusion_check" CHECK ("ab_test_json" is null or (not "sample_first" and "warmup_ramp_json" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_mutual_exclusion_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_counts_check", ADD CONSTRAINT "campaigns_ab_counts_check" CHECK ("ab_test_count" >= 0 and "ab_holdout_count" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_counts_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_winner_variant_check", ADD CONSTRAINT "campaigns_ab_winner_variant_check" CHECK ("ab_winner_variant_id" is null or "ab_winner_variant_id" in ('A', 'B', 'C')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_winner_variant_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_winner_selected_by_check", ADD CONSTRAINT "campaigns_ab_winner_selected_by_check" CHECK ("ab_winner_selected_by" is null or "ab_winner_selected_by" in ('auto', 'manual')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_winner_selected_by_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_winner_pair_check", ADD CONSTRAINT "campaigns_ab_winner_pair_check" CHECK (("ab_winner_variant_id" is null) = ("ab_winner_selected_by" is null) and ("ab_winner_variant_id" is null) = ("ab_winner_selected_at" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_winner_pair_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_state_check", ADD CONSTRAINT "campaigns_ab_state_check" CHECK (("ab_evaluate_at" is null or "ab_test_json" is not null) and ("ab_winner_variant_id" is null or "ab_test_json" is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_state_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_schedule_missed_check", ADD CONSTRAINT "campaigns_schedule_missed_check" CHECK ("schedule_missed" in ('no-provider-connection', 'no-subscribed-contacts', 'ab-test-audience-too-small', 'no-sending-domain', 'sending-domain-not-ready', 'organization-suspended', 'tracking-domain-required', 'billing-read-only', 'plan-volume-limit-reached')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_schedule_missed_check";
