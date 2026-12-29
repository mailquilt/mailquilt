-- mailquilt:no-transaction
ALTER TABLE "content_blocks" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'snippet' NOT NULL;--> statement-breakpoint
ALTER TABLE "content_blocks" ADD COLUMN IF NOT EXISTS "row_json" jsonb;--> statement-breakpoint
ALTER TABLE "content_blocks" ADD COLUMN IF NOT EXISTS "row_document_version" integer;--> statement-breakpoint
ALTER TABLE "content_blocks" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_kind_check", ADD CONSTRAINT "content_blocks_kind_check" CHECK ("kind" in ('snippet', 'visual_row')) NOT VALID;--> statement-breakpoint
ALTER TABLE "content_blocks" VALIDATE CONSTRAINT "content_blocks_kind_check";--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_version_check", ADD CONSTRAINT "content_blocks_version_check" CHECK ("version" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "content_blocks" VALIDATE CONSTRAINT "content_blocks_version_check";--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_row_json_check", ADD CONSTRAINT "content_blocks_row_json_check" CHECK ("row_json" is null or jsonb_typeof("row_json") = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE "content_blocks" VALIDATE CONSTRAINT "content_blocks_row_json_check";--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_row_document_version_check", ADD CONSTRAINT "content_blocks_row_document_version_check" CHECK ("row_document_version" is null or "row_document_version" >= 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "content_blocks" VALIDATE CONSTRAINT "content_blocks_row_document_version_check";--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_kind_row_check", ADD CONSTRAINT "content_blocks_kind_row_check" CHECK (("kind" = 'snippet' and "row_json" is null and "row_document_version" is null)
        or ("kind" = 'visual_row' and "format" = 'visual' and "row_json" is not null and "row_document_version" is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "content_blocks" VALIDATE CONSTRAINT "content_blocks_kind_row_check";
