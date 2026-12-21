CREATE TABLE "incoming_webhook_deliveries" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"webhook_id" text NOT NULL,
	"outcome" text NOT NULL,
	"http_status" integer NOT NULL,
	"detail" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incoming_webhook_deliveries_outcome_check" CHECK ("outcome" in ('processed', 'captured', 'skipped', 'auth_failed', 'invalid_json')),
	CONSTRAINT "incoming_webhook_deliveries_http_status_check" CHECK ("http_status" between 100 and 599)
);
--> statement-breakpoint
CREATE INDEX "incoming_webhook_deliveries_org_webhook_received_idx" ON "incoming_webhook_deliveries" ("organization_id","webhook_id","received_at");--> statement-breakpoint
ALTER TABLE "incoming_webhook_deliveries" ADD CONSTRAINT "incoming_webhook_deliveries_webhook_fkey" FOREIGN KEY ("organization_id","webhook_id") REFERENCES "incoming_webhooks"("organization_id","id") ON DELETE CASCADE;