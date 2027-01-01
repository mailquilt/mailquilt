-- mailquilt:no-transaction
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "email_hash" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "suppression_hash_key_ciphertext" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "suppression_hash_key_version" integer;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN IF NOT EXISTS "email_hash" text;--> statement-breakpoint
ALTER TABLE "suppressions" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_email_hash_idx" ON "contacts" ("organization_id","email_hash") WHERE "email_hash" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "suppressions_organization_id_email_hash_key" ON "suppressions" ("organization_id","email_hash") WHERE "email_hash" is not null;--> statement-breakpoint
ALTER TABLE "contacts" DROP CONSTRAINT IF EXISTS "contacts_email_hash_format_check", ADD CONSTRAINT "contacts_email_hash_format_check" CHECK ("email_hash" is null or "email_hash" ~ '^[0-9a-f]{64}$') NOT VALID;--> statement-breakpoint
ALTER TABLE "contacts" VALIDATE CONSTRAINT "contacts_email_hash_format_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_suppression_hash_key_pair_check", ADD CONSTRAINT "organizations_suppression_hash_key_pair_check" CHECK (("suppression_hash_key_ciphertext" is null) = ("suppression_hash_key_version" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_suppression_hash_key_pair_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_suppression_hash_key_version_check", ADD CONSTRAINT "organizations_suppression_hash_key_version_check" CHECK ("suppression_hash_key_version" is null or "suppression_hash_key_version" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_suppression_hash_key_version_check";--> statement-breakpoint
ALTER TABLE "suppressions" DROP CONSTRAINT IF EXISTS "suppressions_email_or_hash_check", ADD CONSTRAINT "suppressions_email_or_hash_check" CHECK ("email" is not null or "email_hash" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "suppressions" VALIDATE CONSTRAINT "suppressions_email_or_hash_check";--> statement-breakpoint
ALTER TABLE "suppressions" DROP CONSTRAINT IF EXISTS "suppressions_email_hash_format_check", ADD CONSTRAINT "suppressions_email_hash_format_check" CHECK ("email_hash" is null or "email_hash" ~ '^[0-9a-f]{64}$') NOT VALID;--> statement-breakpoint
ALTER TABLE "suppressions" VALIDATE CONSTRAINT "suppressions_email_hash_format_check";
