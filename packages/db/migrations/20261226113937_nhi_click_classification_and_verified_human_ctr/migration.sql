-- mailquilt:no-transaction
ALTER TABLE "automation_deliveries" ADD COLUMN IF NOT EXISTS "human_clicked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automation_deliveries" ADD COLUMN IF NOT EXISTS "human_clicked_url_hashes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" ADD COLUMN IF NOT EXISTS "human_clicks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" ADD COLUMN IF NOT EXISTS "unique_human_clicks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" ADD COLUMN IF NOT EXISTS "bot_clicks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" ADD COLUMN IF NOT EXISTS "review_clicks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_recipient_link_clicks" ADD COLUMN IF NOT EXISTS "first_human_clicked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "human_clicked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN IF NOT EXISTS "human_clicked" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN IF NOT EXISTS "bot_clicks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN IF NOT EXISTS "review_clicks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN IF NOT EXISTS "click_classification" text;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN IF NOT EXISTS "bot_score" integer;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN IF NOT EXISTS "bot_reasons" jsonb;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" DROP CONSTRAINT IF EXISTS "campaign_link_clicks_human_counts_check", ADD CONSTRAINT "campaign_link_clicks_human_counts_check" CHECK ("human_clicks" >= 0 and "unique_human_clicks" >= 0 and "unique_human_clicks" <= "human_clicks" and "bot_clicks" >= 0 and "review_clicks" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" VALIDATE CONSTRAINT "campaign_link_clicks_human_counts_check";--> statement-breakpoint
ALTER TABLE "campaign_totals" DROP CONSTRAINT IF EXISTS "campaign_totals_click_classification_non_negative_check", ADD CONSTRAINT "campaign_totals_click_classification_non_negative_check" CHECK ("human_clicked" >= 0 and "human_clicked" <= "clicked" and "bot_clicks" >= 0 and "review_clicks" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_totals" VALIDATE CONSTRAINT "campaign_totals_click_classification_non_negative_check";--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT IF EXISTS "delivery_events_click_classification_check", ADD CONSTRAINT "delivery_events_click_classification_check" CHECK ("click_classification" is null or "click_classification" in ('human', 'review', 'bot')) NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_events" VALIDATE CONSTRAINT "delivery_events_click_classification_check";--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT IF EXISTS "delivery_events_bot_score_check", ADD CONSTRAINT "delivery_events_bot_score_check" CHECK ("bot_score" is null or ("bot_score" >= 0 and "bot_score" <= 100)) NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_events" VALIDATE CONSTRAINT "delivery_events_bot_score_check";--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT IF EXISTS "delivery_events_click_classification_pair_check", ADD CONSTRAINT "delivery_events_click_classification_pair_check" CHECK (("click_classification" is null) = ("bot_score" is null) and ("click_classification" is null) = ("bot_reasons" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_events" VALIDATE CONSTRAINT "delivery_events_click_classification_pair_check";
