CREATE TABLE "billing_usage_periods" (
	"billing_account_id" text,
	"organization_id" text,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone NOT NULL,
	"sent_count" bigint DEFAULT 0 NOT NULL,
	"alert_80_sent_at" timestamp with time zone,
	"alert_100_sent_at" timestamp with time zone,
	CONSTRAINT "billing_usage_periods_pkey" PRIMARY KEY("billing_account_id","organization_id","period_start"),
	CONSTRAINT "billing_usage_periods_sent_count_check" CHECK ("sent_count" >= 0),
	CONSTRAINT "billing_usage_periods_period_range_check" CHECK ("period_end" > "period_start")
);
--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "high_volume_verification_requested_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "billing_usage_periods_organization_id_idx" ON "billing_usage_periods" ("organization_id");--> statement-breakpoint
CREATE INDEX "billing_usage_periods_account_period_idx" ON "billing_usage_periods" ("billing_account_id","period_start");--> statement-breakpoint
ALTER TABLE "billing_usage_periods" ADD CONSTRAINT "billing_usage_periods_9AZWw073rskH_fkey" FOREIGN KEY ("billing_account_id") REFERENCES "billing_accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "billing_usage_periods" ADD CONSTRAINT "billing_usage_periods_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;