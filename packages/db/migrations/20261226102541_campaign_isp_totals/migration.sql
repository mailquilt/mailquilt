CREATE TABLE "campaign_isp_totals" (
	"organization_id" text,
	"campaign_id" text,
	"mailbox_provider" text,
	"sent" integer DEFAULT 0 NOT NULL,
	"bounced" integer DEFAULT 0 NOT NULL,
	"sync_bounced" integer DEFAULT 0 NOT NULL,
	"hard_bounced" integer DEFAULT 0 NOT NULL,
	"soft_bounced" integer DEFAULT 0 NOT NULL,
	"complained" integer DEFAULT 0 NOT NULL,
	"clicked" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_isp_totals_pkey" PRIMARY KEY("organization_id","campaign_id","mailbox_provider"),
	CONSTRAINT "campaign_isp_totals_provider_check" CHECK ("mailbox_provider" in ('gmail', 'outlook', 'yahoo', 'apple', 'other')),
	CONSTRAINT "campaign_isp_totals_non_negative_check" CHECK ("sent" >= 0 and "bounced" >= 0 and "hard_bounced" >= 0 and "soft_bounced" >= 0 and "complained" >= 0 and "clicked" >= 0),
	CONSTRAINT "campaign_isp_totals_sync_bounced_check" CHECK ("sync_bounced" >= 0 and "sync_bounced" <= "bounced")
);
--> statement-breakpoint
ALTER TABLE "campaign_isp_totals" ADD CONSTRAINT "campaign_isp_totals_campaign_fkey" FOREIGN KEY ("organization_id","campaign_id") REFERENCES "campaigns"("organization_id","id") ON DELETE CASCADE;