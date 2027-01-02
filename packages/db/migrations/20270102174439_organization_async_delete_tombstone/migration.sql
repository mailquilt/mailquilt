-- mailquilt:no-transaction
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "deleting_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "organizations_deleting_at_idx" ON "organizations" ("deleting_at","id") WHERE "deleting_at" is not null;--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_deleting_state_check", ADD CONSTRAINT "organizations_deleting_state_check" CHECK ("deleting_at" is null or ("suspended_at" is not null and "billing_account_id" is null and "tracking_domain" is null and "public_pages_domain" is null and not "public_archive_enabled" and "public_archive_slug" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_deleting_state_check";
