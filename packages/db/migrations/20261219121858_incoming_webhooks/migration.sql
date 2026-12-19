CREATE TABLE "incoming_webhook_samples" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"webhook_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"headers_scrubbed" jsonb DEFAULT '{}' NOT NULL,
	"size_bytes" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "incoming_webhook_samples_size_bytes_check" CHECK ("size_bytes" between 0 and 65536)
);
--> statement-breakpoint
CREATE TABLE "incoming_webhooks" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"auth_mode" text NOT NULL,
	"auth_header" text,
	"secret_sealed" text NOT NULL,
	"secret_key_version" integer NOT NULL,
	"mapping" jsonb NOT NULL,
	"capture_mode" boolean DEFAULT true NOT NULL,
	"last_received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incoming_webhooks_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "incoming_webhooks_auth_mode_check" CHECK ("auth_mode" in ('hmac-typeform', 'hmac-tally', 'hmac-calcom', 'hmac-calendly', 'hmac-custom', 'shared-secret')),
	CONSTRAINT "incoming_webhooks_secret_key_version_check" CHECK ("secret_key_version" >= 1)
);
--> statement-breakpoint
CREATE INDEX "incoming_webhook_samples_org_webhook_received_idx" ON "incoming_webhook_samples" ("organization_id","webhook_id","received_at");--> statement-breakpoint
CREATE INDEX "incoming_webhook_samples_expires_at_idx" ON "incoming_webhook_samples" ("expires_at");--> statement-breakpoint
CREATE INDEX "incoming_webhooks_organization_id_idx" ON "incoming_webhooks" ("organization_id");--> statement-breakpoint
ALTER TABLE "incoming_webhook_samples" ADD CONSTRAINT "incoming_webhook_samples_webhook_fkey" FOREIGN KEY ("organization_id","webhook_id") REFERENCES "incoming_webhooks"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "incoming_webhooks" ADD CONSTRAINT "incoming_webhooks_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_consent_source_check", ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('api', 'double-opt-in', 'import', 'incoming-webhook', 'member', 'preferences', 'signup-form'));--> statement-breakpoint
ALTER TABLE "security_events" DROP CONSTRAINT "security_events_kind_check", ADD CONSTRAINT "security_events_kind_check" CHECK ("kind" in ('sign_in', 'sign_in_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_backup_codes_generated', 'provider_connection_created', 'provider_connection_updated', 'provider_connection_deleted', 'provider_connection_default_changed', 'sending_domain_dns_published', 'tracking_domain_dns_published', 'api_key_created', 'api_key_revoked', 'incoming_webhook_created', 'incoming_webhook_secret_rotated', 'incoming_webhook_deleted', 'contacts_exported', 'member_invited', 'member_role_changed', 'member_removed', 'invitation_revoked', 'organization_deleted', 'organization_suspended', 'organization_unsuspended'));