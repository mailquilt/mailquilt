-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "outbound_webhook_deliveries" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"webhook_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"http_status" integer,
	"response_snippet" text,
	"error_message" text,
	"next_retry_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_webhook_deliveries_status_check" CHECK ("status" in ('pending', 'delivered', 'retrying', 'failed')),
	CONSTRAINT "outbound_webhook_deliveries_attempt_count_check" CHECK ("attempt_count" >= 0),
	CONSTRAINT "outbound_webhook_deliveries_max_attempts_check" CHECK ("max_attempts" between 1 and 10),
	CONSTRAINT "outbound_webhook_deliveries_http_status_check" CHECK ("http_status" is null or "http_status" between 100 and 599)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outbound_webhooks" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"events" text[] NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"secret_sealed" text NOT NULL,
	"secret_key_version" integer NOT NULL,
	"last_delivery_status" text,
	"last_delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_webhooks_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "outbound_webhooks_secret_key_version_check" CHECK ("secret_key_version" >= 1),
	CONSTRAINT "outbound_webhooks_last_delivery_status_check" CHECK ("last_delivery_status" is null or "last_delivery_status" in ('pending', 'delivered', 'retrying', 'failed'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_webhook_deliveries" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"provider_connection_id" text,
	"provider" text NOT NULL,
	"status" text NOT NULL,
	"http_status" integer NOT NULL,
	"event_count" integer DEFAULT 0 NOT NULL,
	"detail" text NOT NULL,
	"retry_payload" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "provider_webhook_deliveries_provider_check" CHECK ("provider" in ('ses', 'postmark', 'mailgun', 'sendgrid', 'smtp', 'lettermint')),
	CONSTRAINT "provider_webhook_deliveries_status_check" CHECK ("status" in ('accepted', 'processed', 'rejected', 'failed')),
	CONSTRAINT "provider_webhook_deliveries_http_status_check" CHECK ("http_status" between 100 and 599),
	CONSTRAINT "provider_webhook_deliveries_event_count_check" CHECK ("event_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outbound_webhook_deliveries_org_created_idx" ON "outbound_webhook_deliveries" ("organization_id","created_at","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outbound_webhook_deliveries_org_webhook_created_idx" ON "outbound_webhook_deliveries" ("organization_id","webhook_id","created_at","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outbound_webhook_deliveries_status_next_retry_idx" ON "outbound_webhook_deliveries" ("status","next_retry_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outbound_webhooks_organization_id_idx" ON "outbound_webhooks" ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_webhook_deliveries_org_received_idx" ON "provider_webhook_deliveries" ("organization_id","received_at","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_webhook_deliveries_org_status_received_idx" ON "provider_webhook_deliveries" ("organization_id","status","received_at");--> statement-breakpoint
ALTER TABLE "outbound_webhook_deliveries" DROP CONSTRAINT IF EXISTS "outbound_webhook_deliveries_webhook_fkey", ADD CONSTRAINT "outbound_webhook_deliveries_webhook_fkey" FOREIGN KEY ("organization_id","webhook_id") REFERENCES "outbound_webhooks"("organization_id","id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "outbound_webhook_deliveries" VALIDATE CONSTRAINT "outbound_webhook_deliveries_webhook_fkey";--> statement-breakpoint
ALTER TABLE "outbound_webhooks" DROP CONSTRAINT IF EXISTS "outbound_webhooks_organization_id_organizations_id_fkey", ADD CONSTRAINT "outbound_webhooks_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "outbound_webhooks" VALIDATE CONSTRAINT "outbound_webhooks_organization_id_organizations_id_fkey";--> statement-breakpoint
ALTER TABLE "provider_webhook_deliveries" DROP CONSTRAINT IF EXISTS "provider_webhook_deliveries_org_fkey", ADD CONSTRAINT "provider_webhook_deliveries_org_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_webhook_deliveries" VALIDATE CONSTRAINT "provider_webhook_deliveries_org_fkey";--> statement-breakpoint
ALTER TABLE "provider_webhook_deliveries" DROP CONSTRAINT IF EXISTS "provider_webhook_deliveries_conn_fkey", ADD CONSTRAINT "provider_webhook_deliveries_conn_fkey" FOREIGN KEY ("provider_connection_id") REFERENCES "provider_connections"("id") ON DELETE SET NULL NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_webhook_deliveries" VALIDATE CONSTRAINT "provider_webhook_deliveries_conn_fkey";--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT IF EXISTS "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'events:read', 'events:write', 'campaigns:read', 'campaigns:write', 'templates:read', 'templates:write', 'suppressions:read', 'suppressions:write', 'transactional:send', 'transactional:read', 'automations:read', 'automations:write', 'webhooks:read', 'webhooks:write']::text[]) NOT VALID;--> statement-breakpoint
ALTER TABLE "api_keys" VALIDATE CONSTRAINT "api_keys_scopes_valid_check";
