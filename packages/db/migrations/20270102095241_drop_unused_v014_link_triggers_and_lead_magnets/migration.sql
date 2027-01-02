-- mailquilt:no-transaction
DROP INDEX CONCURRENTLY IF EXISTS "link_trigger_executions_org_contact_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "link_triggers_org_enabled_hash_idx";--> statement-breakpoint
DROP TABLE IF EXISTS "link_trigger_executions";--> statement-breakpoint
DROP TABLE IF EXISTS "link_triggers";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_kind_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_delivery_mode_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_none_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_url_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_file_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_email_subject_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_email_body_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_button_label_check";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_kind";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_url";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_storage_key";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_filename";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_content_type";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_size_bytes";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_delivery_mode";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_email_subject";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_email_body";--> statement-breakpoint
ALTER TABLE "lists" DROP COLUMN IF EXISTS "lead_magnet_button_label";
