-- mailquilt:no-transaction
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "open_tracking_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "click_tracking_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_consent_events" ADD COLUMN IF NOT EXISTS "metadata" jsonb;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "open_pixel_allowed" boolean;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "click_profiling_allowed" boolean;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "signup_form_show_tracking_opt_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "tracking_privacy_profile" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_metadata_object_check", ADD CONSTRAINT "contact_consent_events_metadata_object_check" CHECK ("metadata" is null or jsonb_typeof("metadata") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_metadata_object_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_tracking_privacy_profile_check", ADD CONSTRAINT "organizations_tracking_privacy_profile_check" CHECK ("tracking_privacy_profile" in ('standard', 'strict_default_off')) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_tracking_privacy_profile_check";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_action_check", ADD CONSTRAINT "contact_consent_events_action_check" CHECK ("action" in ('subscribed', 'confirmed', 'unsubscribed', 'opted_out', 'opt_out_lifted', 'tracking_consent_updated')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_action_check";
