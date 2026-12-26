-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "template_versions" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"template_id" text NOT NULL,
	"version_number" integer NOT NULL,
	"format" text NOT NULL,
	"subject" text,
	"document" jsonb,
	"mjml" text,
	"html" text NOT NULL,
	"text" text NOT NULL,
	"required_variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_versions_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "template_versions_org_template_version_key" UNIQUE("organization_id","template_id","version_number"),
	CONSTRAINT "template_versions_version_number_check" CHECK ("version_number" >= 1),
	CONSTRAINT "template_versions_format_check" CHECK ("format" in ('visual', 'html', 'mjml')),
	CONSTRAINT "template_versions_source_check" CHECK (("format" = 'visual' and "document" is not null and "mjml" is null)
        or ("format" = 'mjml' and "mjml" is not null and "document" is null)
        or ("format" = 'html' and "document" is null and "mjml" is null)),
	CONSTRAINT "template_versions_required_variables_array_check" CHECK (jsonb_typeof("required_variables") = 'array'),
	CONSTRAINT "template_versions_note_check" CHECK ("note" is null or (char_length("note") between 1 and 300 and "note" = btrim("note")))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_versions_org_template_id_idx" ON "template_versions" ("organization_id","template_id","id");--> statement-breakpoint
ALTER TABLE "template_versions" DROP CONSTRAINT IF EXISTS "template_versions_template_fkey", ADD CONSTRAINT "template_versions_template_fkey" FOREIGN KEY ("organization_id","template_id") REFERENCES "templates"("organization_id","id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "template_versions" VALIDATE CONSTRAINT "template_versions_template_fkey";--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "published_version_id" text;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "published_version_number" integer;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "has_unpublished_changes" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN IF NOT EXISTS "required_variables" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "templates_published_version_idx" ON "templates" ("organization_id","published_version_id");--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_published_version_fkey", ADD CONSTRAINT "templates_published_version_fkey" FOREIGN KEY ("organization_id","published_version_id") REFERENCES "template_versions"("organization_id","id") ON DELETE SET NULL ("published_version_id") NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_published_version_fkey";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_revision_check", ADD CONSTRAINT "templates_revision_check" CHECK ("revision" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_revision_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_published_version_pair_check", ADD CONSTRAINT "templates_published_version_pair_check" CHECK (("published_version_id" is null) = ("published_version_number" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_published_version_pair_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_published_version_number_check", ADD CONSTRAINT "templates_published_version_number_check" CHECK ("published_version_number" is null or "published_version_number" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_published_version_number_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_unpublished_changes_check", ADD CONSTRAINT "templates_unpublished_changes_check" CHECK (not ("published_version_id" is null and "has_unpublished_changes" = true)) NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_unpublished_changes_check";--> statement-breakpoint
ALTER TABLE "templates" DROP CONSTRAINT IF EXISTS "templates_required_variables_array_check", ADD CONSTRAINT "templates_required_variables_array_check" CHECK (jsonb_typeof("required_variables") = 'array') NOT VALID;--> statement-breakpoint
ALTER TABLE "templates" VALIDATE CONSTRAINT "templates_required_variables_array_check";--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT IF EXISTS "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'events:read', 'events:write', 'campaigns:read', 'campaigns:write', 'templates:read', 'templates:write', 'suppressions:read', 'suppressions:write', 'transactional:send', 'transactional:read', 'automations:read', 'automations:write']::text[]) NOT VALID;--> statement-breakpoint
ALTER TABLE "api_keys" VALIDATE CONSTRAINT "api_keys_scopes_valid_check";
