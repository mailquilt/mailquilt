CREATE TABLE "onboarding_email_preferences" (
	"user_id" text PRIMARY KEY,
	"enabled" boolean DEFAULT true NOT NULL,
	"unsubscribed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_email_preferences_unsubscribed_at_check" CHECK ((not "enabled") = ("unsubscribed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "onboarding_lifecycle_emails" (
	"user_id" text,
	"email_kind" text,
	"scope_id" text DEFAULT '',
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "onboarding_lifecycle_emails_pkey" PRIMARY KEY("user_id","email_kind","scope_id"),
	CONSTRAINT "onboarding_lifecycle_emails_kind_check" CHECK ("email_kind" in ('welcome', 'stalled_setup', 'trial_ending_day_10', 'trial_ending_day_13'))
);
--> statement-breakpoint
CREATE INDEX "onboarding_lifecycle_emails_sent_at_idx" ON "onboarding_lifecycle_emails" ("sent_at");--> statement-breakpoint
ALTER TABLE "onboarding_email_preferences" ADD CONSTRAINT "onboarding_email_preferences_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "onboarding_lifecycle_emails" ADD CONSTRAINT "onboarding_lifecycle_emails_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;