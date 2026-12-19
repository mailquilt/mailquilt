CREATE TABLE "transactional_messages" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"to_email" text NOT NULL,
	"from_name" text,
	"from_email" text NOT NULL,
	"reply_to" text,
	"subject" text NOT NULL,
	"html" text NOT NULL,
	"text" text NOT NULL,
	"template_id" text,
	"provider_connection_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"provider_message_id" text,
	"failure_reason" text,
	"failure_detail" text,
	"idempotency_key" text,
	"idempotency_expires_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"hard_bounced_at" timestamp with time zone,
	"soft_bounced_at" timestamp with time zone,
	"complained_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactional_messages_status_check" CHECK ("status" in ('queued', 'sending', 'sent', 'failed')),
	CONSTRAINT "transactional_messages_failure_pair_check" CHECK (("failure_reason" is null) = ("failure_detail" is null)),
	CONSTRAINT "transactional_messages_failed_state_check" CHECK (("status" = 'failed') = ("failed_at" is not null) and ("status" = 'failed') = ("failure_reason" is not null)),
	CONSTRAINT "transactional_messages_sent_state_check" CHECK (("status" = 'sent') = ("sent_at" is not null)),
	CONSTRAINT "transactional_messages_idempotency_pair_check" CHECK (("idempotency_key" is null) = ("idempotency_expires_at" is null))
);
--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN "default_for_transactional" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_organization_id_id_key" UNIQUE("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_connections_default_for_transactional_key" ON "provider_connections" ("organization_id") WHERE "default_for_transactional";--> statement-breakpoint
CREATE INDEX "transactional_messages_organization_id_id_idx" ON "transactional_messages" ("organization_id","id");--> statement-breakpoint
CREATE INDEX "transactional_messages_template_idx" ON "transactional_messages" ("organization_id","template_id");--> statement-breakpoint
CREATE INDEX "transactional_messages_provider_connection_idx" ON "transactional_messages" ("organization_id","provider_connection_id");--> statement-breakpoint
CREATE INDEX "transactional_messages_provider_message_id_idx" ON "transactional_messages" ("organization_id","provider_message_id") WHERE "provider_message_id" is not null;--> statement-breakpoint
CREATE INDEX "transactional_messages_soft_bounces_idx" ON "transactional_messages" ("organization_id",lower("to_email"),"soft_bounced_at") WHERE "soft_bounced_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "transactional_messages_idempotency_key" ON "transactional_messages" ("organization_id","idempotency_key") WHERE "idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "transactional_messages_idempotency_expires_at_idx" ON "transactional_messages" ("idempotency_expires_at") WHERE "idempotency_expires_at" is not null;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD CONSTRAINT "transactional_messages_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD CONSTRAINT "transactional_messages_template_fkey" FOREIGN KEY ("organization_id","template_id") REFERENCES "templates"("organization_id","id") ON DELETE SET NULL ("template_id");--> statement-breakpoint
ALTER TABLE "transactional_messages" ADD CONSTRAINT "transactional_messages_provider_connection_fkey" FOREIGN KEY ("organization_id","provider_connection_id") REFERENCES "provider_connections"("organization_id","id") ON DELETE SET NULL ("provider_connection_id");--> statement-breakpoint
UPDATE "provider_connections" AS "connection" SET "default_for_transactional" = true WHERE "connection"."id" = (SELECT "chosen"."id" FROM "provider_connections" AS "chosen" WHERE "chosen"."organization_id" = "connection"."organization_id" ORDER BY "chosen"."default_for_campaigns" DESC, "chosen"."created_at" ASC, "chosen"."id" ASC LIMIT 1);--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'campaigns:read', 'campaigns:write', 'suppressions:read', 'suppressions:write', 'transactional:send', 'transactional:read']::text[]);