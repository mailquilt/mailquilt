-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "altcha_consumed_challenges" (
	"challenge_hash" text PRIMARY KEY,
	"expires_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "altcha_consumed_challenges_expires_at_idx" ON "altcha_consumed_challenges" ("expires_at","challenge_hash");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consent_artifacts" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"sha256" text NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_artifacts_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "consent_artifacts_organization_id_sha256_key" UNIQUE("organization_id","sha256"),
	CONSTRAINT "consent_artifacts_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "consent_artifacts_kind_check" CHECK ("kind" in ('signup_form', 'double_opt_in')),
	CONSTRAINT "consent_artifacts_sha256_check" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);--> statement-breakpoint
ALTER TABLE "contact_consent_events" ADD COLUMN IF NOT EXISTS "consent_artifact_id" text;--> statement-breakpoint
ALTER TABLE "contact_consent_events" ADD COLUMN IF NOT EXISTS "utm" jsonb;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_consent_events_organization_id_consent_artifact_id_idx" ON "contact_consent_events" ("organization_id","consent_artifact_id");--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_consent_artifact_fkey", ADD CONSTRAINT "contact_consent_events_consent_artifact_fkey" FOREIGN KEY ("organization_id","consent_artifact_id") REFERENCES "consent_artifacts"("organization_id","id") ON DELETE RESTRICT NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_consent_artifact_fkey";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_utm_object_check", ADD CONSTRAINT "contact_consent_events_utm_object_check" CHECK ("utm" is null or jsonb_typeof("utm") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_utm_object_check";--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_fields" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_redirect_url" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_additional_list_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_capture_utm" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_spam_protection" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_consent_text" text;--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_signup_form_fields_array_check", ADD CONSTRAINT "lists_signup_form_fields_array_check" CHECK (jsonb_typeof("signup_form_fields") = 'array') NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_fields_array_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_signup_form_additional_list_ids_array_check", ADD CONSTRAINT "lists_signup_form_additional_list_ids_array_check" CHECK (jsonb_typeof("signup_form_additional_list_ids") = 'array') NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_additional_list_ids_array_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_signup_form_redirect_url_check", ADD CONSTRAINT "lists_signup_form_redirect_url_check" CHECK ("signup_form_redirect_url" is null or ("signup_form_redirect_url" ~* '^https://[^/]' and char_length("signup_form_redirect_url") <= 2048)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_redirect_url_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_signup_form_spam_protection_check", ADD CONSTRAINT "lists_signup_form_spam_protection_check" CHECK ("signup_form_spam_protection" in ('none', 'altcha')) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_spam_protection_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_signup_form_consent_text_check", ADD CONSTRAINT "lists_signup_form_consent_text_check" CHECK ("signup_form_consent_text" is null or (char_length("signup_form_consent_text") > 0 and char_length("signup_form_consent_text") <= 2000)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_consent_text_check";
