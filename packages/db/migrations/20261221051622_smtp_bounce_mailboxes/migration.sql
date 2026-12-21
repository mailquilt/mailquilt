CREATE TABLE "smtp_bounce_mailboxes" (
	"provider_connection_id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"security" text NOT NULL,
	"folder" text DEFAULT 'INBOX' NOT NULL,
	"credentials" text NOT NULL,
	"credentials_key_version" integer NOT NULL,
	"return_path" text,
	"use_verp" boolean DEFAULT false NOT NULL,
	"uid_validity" bigint,
	"last_uid" bigint DEFAULT 0 NOT NULL,
	"last_polled_at" timestamp with time zone,
	"last_error" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"next_poll_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "smtp_bounce_mailboxes_security_check" CHECK ("security" in ('tls', 'starttls', 'none')),
	CONSTRAINT "smtp_bounce_mailboxes_port_check" CHECK ("port" between 1 and 65535),
	CONSTRAINT "smtp_bounce_mailboxes_verp_return_path_check" CHECK (not "use_verp" or "return_path" is not null),
	CONSTRAINT "smtp_bounce_mailboxes_counters_check" CHECK ("last_uid" >= 0 and "consecutive_failures" >= 0 and ("uid_validity" is null or "uid_validity" >= 0))
);
--> statement-breakpoint
CREATE INDEX "smtp_bounce_mailboxes_org_provider_connection_idx" ON "smtp_bounce_mailboxes" ("organization_id","provider_connection_id");--> statement-breakpoint
CREATE INDEX "smtp_bounce_mailboxes_next_poll_at_idx" ON "smtp_bounce_mailboxes" ("next_poll_at");--> statement-breakpoint
ALTER TABLE "smtp_bounce_mailboxes" ADD CONSTRAINT "smtp_bounce_mailboxes_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "smtp_bounce_mailboxes" ADD CONSTRAINT "smtp_bounce_mailboxes_provider_connection_fkey" FOREIGN KEY ("organization_id","provider_connection_id") REFERENCES "provider_connections"("organization_id","id") ON DELETE CASCADE;