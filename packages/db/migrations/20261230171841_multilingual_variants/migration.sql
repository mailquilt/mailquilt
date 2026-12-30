-- mailquilt:no-transaction
ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "resolved_locale" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "default_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "locale_variants_json" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "locale_variant_content_json" jsonb;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "locale" text;--> statement-breakpoint
ALTER TABLE "template_versions" ADD COLUMN IF NOT EXISTS "default_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "template_versions" ADD COLUMN IF NOT EXISTS "locale_variants_json" jsonb;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "default_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "locale_variants_json" jsonb;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_locale_idx" ON "contacts" ("organization_id",lower("locale")) WHERE "locale" is not null;--> statement-breakpoint
ALTER TABLE "campaign_recipients" DROP CONSTRAINT IF EXISTS "campaign_recipients_resolved_locale_check", ADD CONSTRAINT "campaign_recipients_resolved_locale_check" CHECK ("resolved_locale" is null or ("resolved_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("resolved_locale") <= 35)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaign_recipients" VALIDATE CONSTRAINT "campaign_recipients_resolved_locale_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_default_locale_check", ADD CONSTRAINT "campaigns_default_locale_check" CHECK ("default_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("default_locale") <= 35) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_default_locale_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_locale_variants_json_check", ADD CONSTRAINT "campaigns_locale_variants_json_check" CHECK ("locale_variants_json" is null or jsonb_typeof("locale_variants_json") = 'array') NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_locale_variants_json_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_locale_variant_content_json_check", ADD CONSTRAINT "campaigns_locale_variant_content_json_check" CHECK ("locale_variant_content_json" is null or ("locale_variants_json" is not null and jsonb_typeof("locale_variant_content_json") = 'array')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_locale_variant_content_json_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_ab_locale_mutual_exclusion_check", ADD CONSTRAINT "campaigns_ab_locale_mutual_exclusion_check" CHECK ("ab_test_json" is null or "locale_variants_json" is null) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_ab_locale_mutual_exclusion_check";--> statement-breakpoint
ALTER TABLE "contacts" DROP CONSTRAINT IF EXISTS "contacts_locale_check", ADD CONSTRAINT "contacts_locale_check" CHECK ("locale" is null or ("locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("locale") <= 35)) NOT VALID;--> statement-breakpoint
ALTER TABLE "contacts" VALIDATE CONSTRAINT "contacts_locale_check";--> statement-breakpoint
ALTER TABLE "template_versions" DROP CONSTRAINT IF EXISTS "template_versions_default_locale_check", ADD CONSTRAINT "template_versions_default_locale_check" CHECK ("default_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("default_locale") <= 35) NOT VALID;--> statement-breakpoint
ALTER TABLE "template_versions" VALIDATE CONSTRAINT "template_versions_default_locale_check";--> statement-breakpoint
ALTER TABLE "template_versions" DROP CONSTRAINT IF EXISTS "template_versions_locale_variants_json_check", ADD CONSTRAINT "template_versions_locale_variants_json_check" CHECK ("locale_variants_json" is null or jsonb_typeof("locale_variants_json") = 'array') NOT VALID;--> statement-breakpoint
ALTER TABLE "template_versions" VALIDATE CONSTRAINT "template_versions_locale_variants_json_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_default_locale_check", ADD CONSTRAINT "templates_default_locale_check" CHECK ("default_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("default_locale") <= 35) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_default_locale_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_locale_variants_json_check", ADD CONSTRAINT "templates_locale_variants_json_check" CHECK ("locale_variants_json" is null or jsonb_typeof("locale_variants_json") = 'array') NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_locale_variants_json_check";
