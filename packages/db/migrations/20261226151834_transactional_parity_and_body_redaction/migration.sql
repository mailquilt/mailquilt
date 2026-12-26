-- mailquilt:no-transaction
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "transactional_body_retention_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "cc_emails" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "bcc_emails" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "custom_headers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "attachments" jsonb;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "attachment_metadata" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "replayed_from_message_id" text;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "sandbox" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "scheduled_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "body_retention_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "body_redact_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD COLUMN IF NOT EXISTS "body_redacted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactional_messages" ALTER COLUMN "html" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "transactional_messages" ALTER COLUMN "text" DROP NOT NULL;--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "transactional_messages_terminal_retention_idx";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_terminal_retention_idx" ON "transactional_messages" ("created_at","id") WHERE "status" in ('sent', 'failed', 'cancelled', 'sandbox');--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_org_id_uidx" ON "transactional_messages" ("organization_id","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_body_redaction_idx" ON "transactional_messages" ("body_redact_after","id") WHERE "body_redacted_at" is null and "body_redact_after" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_replayed_from_idx" ON "transactional_messages" ("organization_id","replayed_from_message_id");--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_replayed_from_fkey", ADD CONSTRAINT "transactional_messages_replayed_from_fkey" FOREIGN KEY ("organization_id","replayed_from_message_id") REFERENCES "transactional_messages"("organization_id","id") ON DELETE SET NULL ("replayed_from_message_id") NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_replayed_from_fkey";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_transactional_body_retention_days_check", ADD CONSTRAINT "organizations_transactional_body_retention_days_check" CHECK ("transactional_body_retention_days" between 0 and 365) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_transactional_body_retention_days_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_cancelled_state_check", ADD CONSTRAINT "transactional_messages_cancelled_state_check" CHECK (("status" = 'cancelled') = ("cancelled_at" is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_cancelled_state_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_sandbox_state_check", ADD CONSTRAINT "transactional_messages_sandbox_state_check" CHECK (("status" = 'sandbox') = "sandbox") NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_sandbox_state_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_scheduled_state_check", ADD CONSTRAINT "transactional_messages_scheduled_state_check" CHECK ("status" <> 'scheduled' or "scheduled_for" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_scheduled_state_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_body_retention_days_check", ADD CONSTRAINT "transactional_messages_body_retention_days_check" CHECK ("body_retention_days" between 0 and 365) NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_body_retention_days_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_body_redacted_check", ADD CONSTRAINT "transactional_messages_body_redacted_check" CHECK (("body_redacted_at" is null) = ("html" is not null and "text" is not null) and ("body_redacted_at" is null or "attachments" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_body_redacted_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_jsonb_types_check", ADD CONSTRAINT "transactional_messages_jsonb_types_check" CHECK (jsonb_typeof("custom_headers") = 'object' and jsonb_typeof("attachment_metadata") = 'array' and ("attachments" is null or jsonb_typeof("attachments") = 'array')) NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_jsonb_types_check";--> statement-breakpoint
ALTER TABLE "transactional_messages" DROP CONSTRAINT IF EXISTS "transactional_messages_status_check", ADD CONSTRAINT "transactional_messages_status_check" CHECK ("status" in ('scheduled', 'queued', 'sending', 'sent', 'failed', 'cancelled', 'sandbox')) NOT VALID;--> statement-breakpoint
ALTER TABLE "transactional_messages" VALIDATE CONSTRAINT "transactional_messages_status_check";
