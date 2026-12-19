CREATE TABLE "campaign_link_clicks" (
	"organization_id" text,
	"campaign_id" text,
	"url_hash" text,
	"url" text NOT NULL,
	"total_clicks" integer DEFAULT 0 NOT NULL,
	"unique_clicks" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_link_clicks_pkey" PRIMARY KEY("organization_id","campaign_id","url_hash"),
	CONSTRAINT "campaign_link_clicks_counts_check" CHECK ("total_clicks" >= 0 and "unique_clicks" >= 0 and "unique_clicks" <= "total_clicks"),
	CONSTRAINT "campaign_link_clicks_url_non_empty_check" CHECK (char_length("url") > 0),
	CONSTRAINT "campaign_link_clicks_url_hash_check" CHECK (char_length("url_hash") = 64)
);
--> statement-breakpoint
CREATE TABLE "campaign_recipient_link_clicks" (
	"organization_id" text,
	"campaign_id" text,
	"contact_id" text,
	"url_hash" text,
	"first_clicked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_recipient_link_clicks_pkey" PRIMARY KEY("organization_id","campaign_id","contact_id","url_hash"),
	CONSTRAINT "campaign_recipient_link_clicks_url_hash_check" CHECK (char_length("url_hash") = 64)
);
--> statement-breakpoint
ALTER TABLE "delivery_events" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "campaign_link_clicks" ADD CONSTRAINT "campaign_link_clicks_campaign_fkey" FOREIGN KEY ("organization_id","campaign_id") REFERENCES "campaigns"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "campaign_recipient_link_clicks" ADD CONSTRAINT "campaign_recipient_link_clicks_campaign_fkey" FOREIGN KEY ("organization_id","campaign_id") REFERENCES "campaigns"("organization_id","id") ON DELETE CASCADE;