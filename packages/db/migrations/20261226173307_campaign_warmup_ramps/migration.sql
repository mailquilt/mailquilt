-- mailquilt:no-transaction
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "warmup_ramp_json" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "warmup_day" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "warmup_day_sent" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "warmup_next_slice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_warmup_day_check", ADD CONSTRAINT "campaigns_warmup_day_check" CHECK ("warmup_day" is null or "warmup_day" > 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_warmup_day_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_warmup_day_sent_check", ADD CONSTRAINT "campaigns_warmup_day_sent_check" CHECK ("warmup_day_sent" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_warmup_day_sent_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_warmup_state_check", ADD CONSTRAINT "campaigns_warmup_state_check" CHECK (("warmup_day" is null or "warmup_ramp_json" is not null) and ("warmup_next_slice_at" is null or "warmup_day" is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_warmup_state_check";
