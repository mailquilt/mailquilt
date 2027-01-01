-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "consent_manager_withdrawals" (
	"organization_id" text NOT NULL,
	"withdrawal_id" text NOT NULL,
	"contact_id" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_manager_withdrawals_pkey" PRIMARY KEY("organization_id","withdrawal_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consent_manager_withdrawals_org_contact_idx" ON "consent_manager_withdrawals" ("organization_id","contact_id");--> statement-breakpoint
ALTER TABLE "consent_manager_withdrawals" DROP CONSTRAINT IF EXISTS "consent_manager_withdrawals_org_fkey", ADD CONSTRAINT "consent_manager_withdrawals_org_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "consent_manager_withdrawals" DROP CONSTRAINT IF EXISTS "consent_manager_withdrawals_contact_fkey", ADD CONSTRAINT "consent_manager_withdrawals_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE SET NULL ("contact_id");--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "email_hash" text;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN IF NOT EXISTS "tracked_delivered" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD COLUMN IF NOT EXISTS "untracked_delivered" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "consent_manager_secret_key_version" integer;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "pending_signup_state" jsonb;--> statement-breakpoint
UPDATE "organizations" SET "consent_manager_secret_key_version" = CASE WHEN pg_input_is_valid("consent_manager_secret_ciphertext", 'jsonb') THEN CASE WHEN jsonb_typeof("consent_manager_secret_ciphertext"::jsonb) = 'object' AND ("consent_manager_secret_ciphertext"::jsonb ? 'keyVersion') AND pg_input_is_valid("consent_manager_secret_ciphertext"::jsonb->>'keyVersion', 'integer') AND ("consent_manager_secret_ciphertext"::jsonb->>'keyVersion')::integer >= 1 THEN ("consent_manager_secret_ciphertext"::jsonb->>'keyVersion')::integer ELSE 1 END ELSE 1 END, "consent_manager_secret_ciphertext" = CASE WHEN pg_input_is_valid("consent_manager_secret_ciphertext", 'jsonb') THEN CASE WHEN jsonb_typeof("consent_manager_secret_ciphertext"::jsonb) = 'object' AND ("consent_manager_secret_ciphertext"::jsonb ? 'value') AND jsonb_typeof("consent_manager_secret_ciphertext"::jsonb->'value') = 'string' THEN "consent_manager_secret_ciphertext"::jsonb->>'value' ELSE "consent_manager_secret_ciphertext" END ELSE "consent_manager_secret_ciphertext" END WHERE "consent_manager_secret_ciphertext" IS NOT NULL AND "consent_manager_secret_key_version" IS NULL;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "provider_webhook_deliveries_org_conn_full_idx" ON "provider_webhook_deliveries" ("organization_id","provider_connection_id");--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "provider_webhook_deliveries_org_conn_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "provider_webhook_deliveries_org_conn_full_idx" RENAME TO "provider_webhook_deliveries_org_conn_idx";--> statement-breakpoint
ALTER TABLE "campaign_recipients" DROP CONSTRAINT IF EXISTS "campaign_recipients_email_hash_format_check", ADD CONSTRAINT "campaign_recipients_email_hash_format_check" CHECK ("email_hash" is null or "email_hash" ~ '^[0-9a-f]{64}$') NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_recipients" VALIDATE CONSTRAINT "campaign_recipients_email_hash_format_check";--> statement-breakpoint
ALTER TABLE "campaign_totals" DROP CONSTRAINT IF EXISTS "campaign_totals_tracking_delivered_non_negative_check", ADD CONSTRAINT "campaign_totals_tracking_delivered_non_negative_check" CHECK ("tracked_delivered" >= 0 and "untracked_delivered" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_totals" VALIDATE CONSTRAINT "campaign_totals_tracking_delivered_non_negative_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_consent_manager_secret_key_version_check", ADD CONSTRAINT "organizations_consent_manager_secret_key_version_check" CHECK ("consent_manager_secret_key_version" is null or "consent_manager_secret_key_version" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_consent_manager_secret_key_version_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_consent_manager_secret_version_pair_check", ADD CONSTRAINT "organizations_consent_manager_secret_version_pair_check" CHECK (("consent_manager_secret_ciphertext" is null) = ("consent_manager_secret_key_version" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_consent_manager_secret_version_pair_check";--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "subscriptions_pending_signup_state_object_check", ADD CONSTRAINT "subscriptions_pending_signup_state_object_check" CHECK ("pending_signup_state" is null or jsonb_typeof("pending_signup_state") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_pending_signup_state_object_check";
