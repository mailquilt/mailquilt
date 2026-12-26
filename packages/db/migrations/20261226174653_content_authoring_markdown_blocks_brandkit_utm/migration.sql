-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "content_blocks" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"format" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_blocks_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "content_blocks_name_check" CHECK (char_length(btrim("name")) between 1 and 100),
	CONSTRAINT "content_blocks_category_check" CHECK ("category" in ('header', 'footer', 'cta', 'callout', 'signature', 'custom')),
	CONSTRAINT "content_blocks_format_check" CHECK ("format" in ('html', 'markdown', 'visual')),
	CONSTRAINT "content_blocks_content_size_check" CHECK (octet_length("content") between 1 and 65536)
);--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "format" text DEFAULT 'html' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "markdown" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "utm_config_json" jsonb;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "brand_kit_json" jsonb;--> statement-breakpoint
ALTER TABLE "template_versions" ADD COLUMN IF NOT EXISTS "markdown" text;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "markdown" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_blocks_organization_id_id_idx" ON "content_blocks" ("organization_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_blocks_org_category_id_idx" ON "content_blocks" ("organization_id","category","id");--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_organization_id_organizations_id_fkey", ADD CONSTRAINT "content_blocks_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_format_check", ADD CONSTRAINT "campaigns_format_check" CHECK ("format" in ('html', 'markdown')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_format_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_markdown_source_check", ADD CONSTRAINT "campaigns_markdown_source_check" CHECK (("format" = 'html' and "markdown" is null) or ("format" = 'markdown' and "markdown" is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_markdown_source_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_utm_config_json_check", ADD CONSTRAINT "campaigns_utm_config_json_check" CHECK ("utm_config_json" is null or jsonb_typeof("utm_config_json") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_utm_config_json_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_brand_kit_json_check", ADD CONSTRAINT "organizations_brand_kit_json_check" CHECK ("brand_kit_json" is null or jsonb_typeof("brand_kit_json") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_brand_kit_json_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_format_check", ADD CONSTRAINT "templates_format_check" CHECK ("format" in ('visual', 'html', 'mjml', 'markdown')) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_format_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_source_check", ADD CONSTRAINT "templates_source_check" CHECK (("format" = 'visual' and "document" is not null and "mjml" is null and "markdown" is null)
        or ("format" = 'mjml' and "mjml" is not null and "document" is null and "markdown" is null)
        or ("format" = 'markdown' and "markdown" is not null and "document" is null and "mjml" is null)
        or ("format" = 'html' and "document" is null and "mjml" is null and "markdown" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_source_check";--> statement-breakpoint
ALTER TABLE "template_versions" DROP CONSTRAINT IF EXISTS "template_versions_format_check", ADD CONSTRAINT "template_versions_format_check" CHECK ("format" in ('visual', 'html', 'mjml', 'markdown')) NOT VALID;--> statement-breakpoint
ALTER TABLE "template_versions" VALIDATE CONSTRAINT "template_versions_format_check";--> statement-breakpoint
ALTER TABLE "template_versions" DROP CONSTRAINT IF EXISTS "template_versions_source_check", ADD CONSTRAINT "template_versions_source_check" CHECK (("format" = 'visual' and "document" is not null and "mjml" is null and "markdown" is null)
        or ("format" = 'mjml' and "mjml" is not null and "document" is null and "markdown" is null)
        or ("format" = 'markdown' and "markdown" is not null and "document" is null and "mjml" is null)
        or ("format" = 'html' and "document" is null and "mjml" is null and "markdown" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "template_versions" VALIDATE CONSTRAINT "template_versions_source_check";
