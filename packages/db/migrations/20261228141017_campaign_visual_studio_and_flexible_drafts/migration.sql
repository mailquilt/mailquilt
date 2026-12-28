-- mailquilt:no-transaction
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_markdown_source_check";--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "document" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "from_email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_source_check", ADD CONSTRAINT "campaigns_source_check" CHECK (("format" = 'visual' and "document" is not null and "markdown" is null)
        or ("format" = 'markdown' and "markdown" is not null and "document" is null)
        or ("format" = 'html' and "document" is null and "markdown" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_source_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_revision_check", ADD CONSTRAINT "campaigns_revision_check" CHECK ("revision" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_revision_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_from_email_required_check", ADD CONSTRAINT "campaigns_from_email_required_check" CHECK ("status" in ('draft', 'cancelled') or "from_email" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_from_email_required_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_format_check", ADD CONSTRAINT "campaigns_format_check" CHECK ("format" in ('visual', 'html', 'markdown')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_format_check";
