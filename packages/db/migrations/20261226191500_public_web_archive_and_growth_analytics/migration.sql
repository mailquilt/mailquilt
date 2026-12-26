-- mailquilt:no-transaction
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "published_to_archive" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "archive_slug" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_archive_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_archive_slug" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_archive_title" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_archive_description" text;--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "campaigns_org_archive_slug_key" ON "campaigns" ("organization_id",lower("archive_slug")) WHERE "archive_slug" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaigns_org_archive_published_idx" ON "campaigns" ("organization_id","sent_at","id") WHERE "status" = 'sent' and "published_to_archive";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaigns_org_sent_at_idx" ON "campaigns" ("organization_id","sent_at","id") WHERE "status" = 'sent';--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_created_at_idx" ON "contacts" ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_opted_out_at_idx" ON "contacts" ("organization_id","opted_out_at") WHERE "opted_out_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "organizations_public_archive_slug_key" ON "organizations" (lower("public_archive_slug")) WHERE "public_archive_slug" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "subscriptions_org_list_created_at_idx" ON "subscriptions" ("organization_id","list_id","created_at");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "subscriptions_org_unsubscribed_updated_at_idx" ON "subscriptions" ("organization_id","updated_at") WHERE "status" = 'unsubscribed';--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "suppressions_org_created_at_idx" ON "suppressions" ("organization_id","created_at");--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_archive_slug_format_check", ADD CONSTRAINT "campaigns_archive_slug_format_check" CHECK ("archive_slug" is null or ("archive_slug" = lower("archive_slug") and "archive_slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_archive_slug_format_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_archive_slug_required_check", ADD CONSTRAINT "campaigns_archive_slug_required_check" CHECK (not "published_to_archive" or "archive_slug" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_archive_slug_required_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_archive_slug_required_check", ADD CONSTRAINT "organizations_public_archive_slug_required_check" CHECK (not "public_archive_enabled" or "public_archive_slug" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_archive_slug_required_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_archive_slug_format_check", ADD CONSTRAINT "organizations_public_archive_slug_format_check" CHECK ("public_archive_slug" is null or ("public_archive_slug" = lower("public_archive_slug") and "public_archive_slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$')) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_archive_slug_format_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_archive_title_check", ADD CONSTRAINT "organizations_public_archive_title_check" CHECK ("public_archive_title" is null or (char_length("public_archive_title") > 0 and char_length("public_archive_title") <= 120)) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_archive_title_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_archive_description_check", ADD CONSTRAINT "organizations_public_archive_description_check" CHECK ("public_archive_description" is null or (char_length("public_archive_description") > 0 and char_length("public_archive_description") <= 300)) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_archive_description_check";
