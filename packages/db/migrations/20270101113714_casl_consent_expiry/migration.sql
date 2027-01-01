-- mailquilt:no-transaction
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "legal_basis" text DEFAULT 'express' NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "consent_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "consent_expired_recorded_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "subscriptions_org_active_consent_expires_at_idx" ON "subscriptions" ("organization_id","consent_expires_at") WHERE "status" = 'subscribed' and "consent_expires_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "subscriptions_unrecorded_consent_expiry_idx" ON "subscriptions" ("consent_expires_at","id") WHERE "status" = 'subscribed' and "consent_expires_at" is not null and "consent_expired_recorded_at" is null;--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_legal_basis_check", ADD CONSTRAINT "subscriptions_legal_basis_check" CHECK ("legal_basis" in ('express', 'implied_purchase', 'implied_inquiry', 'legitimate_interest')) NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_legal_basis_check";--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_consent_expiry_basis_check", ADD CONSTRAINT "subscriptions_consent_expiry_basis_check" CHECK ("consent_expires_at" is null or "legal_basis" in ('implied_purchase', 'implied_inquiry')) NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_consent_expiry_basis_check";--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_consent_source_check", ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('api', 'automation', 'double-opt-in', 'import', 'incoming-webhook', 'member', 'preferences', 'reconfirm-link', 'signup-form')) NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_consent_source_check";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_action_check", ADD CONSTRAINT "contact_consent_events_action_check" CHECK ("action" in ('subscribed', 'confirmed', 'reconfirmed', 'consent_expired', 'unsubscribed', 'opted_out', 'opt_out_lifted', 'tracking_consent_updated')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_action_check";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_source_check", ADD CONSTRAINT "contact_consent_events_source_check" CHECK ("source" in ('signup-form', 'double-opt-in', 'reconfirm-link', 'import', 'member', 'preferences', 'unsubscribe-link', 'one-click', 'api', 'incoming-webhook', 'automation', 'consent-manager', 'system')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_source_check";--> statement-breakpoint
ALTER TABLE "consent_artifacts" DROP CONSTRAINT IF EXISTS "consent_artifacts_kind_check", ADD CONSTRAINT "consent_artifacts_kind_check" CHECK ("kind" in ('signup_form', 'double_opt_in', 'reconfirm')) NOT VALID;--> statement-breakpoint
ALTER TABLE "consent_artifacts" VALIDATE CONSTRAINT "consent_artifacts_kind_check";
