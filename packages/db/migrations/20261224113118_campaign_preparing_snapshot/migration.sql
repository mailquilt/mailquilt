-- mailquilt:no-transaction
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "snapshot_cursor_contact_id" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "snapshot_next_batch" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_snapshot_next_batch_check", ADD CONSTRAINT "campaigns_snapshot_next_batch_check" CHECK ("snapshot_next_batch" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_snapshot_next_batch_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_status_check", ADD CONSTRAINT "campaigns_status_check" CHECK ("status" in ('draft', 'scheduled', 'preparing', 'sending', 'paused', 'sent', 'cancelled')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_status_check";
