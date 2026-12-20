CREATE TABLE "billing_accounts" (
	"id" text PRIMARY KEY,
	"owner_user_id" text,
	"provider" text DEFAULT 'creem' NOT NULL,
	"provider_customer_id" text,
	"provider_subscription_id" text,
	"plan" text DEFAULT 'pro' NOT NULL,
	"billing_interval" text DEFAULT 'monthly' NOT NULL,
	"status" text DEFAULT 'trialing' NOT NULL,
	"extra_organizations" integer DEFAULT 0 NOT NULL,
	"extra_volume_blocks" integer DEFAULT 0 NOT NULL,
	"beta_monthly_limit" integer,
	"trial_ends_at" timestamp with time zone,
	"grace_ends_at" timestamp with time zone,
	"read_only_since" timestamp with time zone,
	"delete_after" timestamp with time zone,
	"read_only_last_reminder_day" integer,
	"high_volume_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_accounts_provider_check" CHECK ("provider" in ('creem')),
	CONSTRAINT "billing_accounts_plan_check" CHECK ("plan" in ('pro', 'scale', 'agency')),
	CONSTRAINT "billing_accounts_billing_interval_check" CHECK ("billing_interval" in ('monthly', 'annual')),
	CONSTRAINT "billing_accounts_status_check" CHECK ("status" in ('trialing', 'beta', 'active', 'past_due', 'read_only')),
	CONSTRAINT "billing_accounts_extra_organizations_check" CHECK ("extra_organizations" >= 0 and ("plan" = 'agency' or "extra_organizations" = 0)),
	CONSTRAINT "billing_accounts_extra_volume_blocks_check" CHECK ("extra_volume_blocks" >= 0 and ("plan" in ('scale', 'agency') or "extra_volume_blocks" = 0)),
	CONSTRAINT "billing_accounts_beta_monthly_limit_check" CHECK ("beta_monthly_limit" is null or ("status" = 'beta' and "beta_monthly_limit" > 0)),
	CONSTRAINT "billing_accounts_provider_ids_check" CHECK ("provider_subscription_id" is null or "provider_customer_id" is not null),
	CONSTRAINT "billing_accounts_trial_ends_at_check" CHECK ("status" <> 'trialing' or "trial_ends_at" is not null),
	CONSTRAINT "billing_accounts_grace_ends_at_check" CHECK (("status" = 'past_due') = ("grace_ends_at" is not null)),
	CONSTRAINT "billing_accounts_read_only_pair_check" CHECK (("read_only_since" is null) = ("delete_after" is null) and ("read_only_since" is null or "delete_after" > "read_only_since")),
	CONSTRAINT "billing_accounts_read_only_status_check" CHECK (("status" = 'read_only') = ("read_only_since" is not null)),
	CONSTRAINT "billing_accounts_read_only_reminder_day_check" CHECK ("read_only_last_reminder_day" is null or ("read_only_since" is not null and "read_only_last_reminder_day" in (1, 23, 29)))
);
--> statement-breakpoint
CREATE TABLE "billing_webhook_events" (
	"provider" text,
	"event_id" text,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY("provider","event_id"),
	CONSTRAINT "billing_webhook_events_provider_check" CHECK ("provider" in ('creem'))
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "billing_account_id" text;--> statement-breakpoint
CREATE INDEX "billing_accounts_owner_user_id_idx" ON "billing_accounts" ("owner_user_id");--> statement-breakpoint
CREATE INDEX "billing_accounts_status_idx" ON "billing_accounts" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_accounts_provider_customer_id_key" ON "billing_accounts" ("provider","provider_customer_id") WHERE "provider_customer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_accounts_provider_subscription_id_key" ON "billing_accounts" ("provider","provider_subscription_id") WHERE "provider_subscription_id" is not null;--> statement-breakpoint
CREATE INDEX "billing_webhook_events_processed_at_idx" ON "billing_webhook_events" ("processed_at");--> statement-breakpoint
CREATE INDEX "organizations_billing_account_id_idx" ON "organizations" ("billing_account_id");--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_owner_user_id_users_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_billing_account_id_billing_accounts_id_fkey" FOREIGN KEY ("billing_account_id") REFERENCES "billing_accounts"("id") ON DELETE SET NULL;