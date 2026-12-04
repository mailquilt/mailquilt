ALTER TABLE "campaign_recipients" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN "clicked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN "opened" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN "clicked" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "track_opens" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "track_clicks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "tracking_domain" text;--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_kind_check", ADD CONSTRAINT "delivery_events_kind_check" CHECK ("kind" in ('sent', 'bounced', 'soft-bounced', 'complained', 'unsubscribed', 'opened', 'clicked')) NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_events" VALIDATE CONSTRAINT "delivery_events_kind_check";--> statement-breakpoint
ALTER TABLE "campaign_totals" DROP CONSTRAINT "campaign_totals_non_negative_check", ADD CONSTRAINT "campaign_totals_non_negative_check" CHECK ("sent" >= 0 and "bounced" >= 0 and "hard_bounced" >= 0 and "soft_bounced" >= 0 and "complained" >= 0 and "unsubscribed" >= 0 and "opened" >= 0 and "clicked" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_totals" VALIDATE CONSTRAINT "campaign_totals_non_negative_check";