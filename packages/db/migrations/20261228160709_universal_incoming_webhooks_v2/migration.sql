-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "incoming_webhook_deduplications" (
	"organization_id" text NOT NULL,
	"webhook_id" text NOT NULL,
	"deduplication_id" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "incoming_webhook_deduplications_pkey" PRIMARY KEY("organization_id","webhook_id","deduplication_id"),
	CONSTRAINT "incoming_webhook_deduplications_id_length_check" CHECK (char_length("deduplication_id") between 1 and 255)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incoming_webhook_deduplications_webhook_idx" ON "incoming_webhook_deduplications" ("organization_id","webhook_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incoming_webhook_deduplications_expires_at_idx" ON "incoming_webhook_deduplications" ("expires_at");--> statement-breakpoint
ALTER TABLE "incoming_webhook_deduplications" DROP CONSTRAINT IF EXISTS "incoming_webhook_deduplications_webhook_fkey", ADD CONSTRAINT "incoming_webhook_deduplications_webhook_fkey" FOREIGN KEY ("organization_id","webhook_id") REFERENCES "incoming_webhooks"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "incoming_webhooks" DROP CONSTRAINT IF EXISTS "incoming_webhooks_auth_mode_check", ADD CONSTRAINT "incoming_webhooks_auth_mode_check" CHECK ("auth_mode" in ('hmac-typeform', 'hmac-tally', 'hmac-calcom', 'hmac-calendly', 'standard-webhooks', 'hmac-stripe', 'hmac-paddle', 'hmac-custom', 'shared-secret')) NOT VALID;--> statement-breakpoint
ALTER TABLE "incoming_webhooks" VALIDATE CONSTRAINT "incoming_webhooks_auth_mode_check";--> statement-breakpoint
ALTER TABLE "incoming_webhook_deliveries" DROP CONSTRAINT IF EXISTS "incoming_webhook_deliveries_outcome_check", ADD CONSTRAINT "incoming_webhook_deliveries_outcome_check" CHECK ("outcome" in ('processed', 'captured', 'skipped', 'duplicate', 'ignored', 'auth_failed', 'invalid_json')) NOT VALID;--> statement-breakpoint
ALTER TABLE "incoming_webhook_deliveries" VALIDATE CONSTRAINT "incoming_webhook_deliveries_outcome_check";

