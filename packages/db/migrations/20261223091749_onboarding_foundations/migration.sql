ALTER TABLE "billing_usage_periods" DROP CONSTRAINT "billing_usage_periods_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "trial_extended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "first_send_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN "ses_production_access_enabled" boolean;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD CONSTRAINT "billing_accounts_trial_extended_at_check" CHECK ("trial_extended_at" is null or "trial_ends_at" is not null);--> statement-breakpoint
ALTER TABLE "onboarding_lifecycle_emails" DROP CONSTRAINT "onboarding_lifecycle_emails_kind_check", ADD CONSTRAINT "onboarding_lifecycle_emails_kind_check" CHECK ("email_kind" in ('welcome', 'stalled_setup', 'stalled_no_org', 'stalled_first_send', 'trial_ending_day_10', 'trial_ending_day_13'));