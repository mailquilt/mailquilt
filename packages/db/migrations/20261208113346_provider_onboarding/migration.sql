CREATE TABLE "provider_setup_sessions" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"provider_connection_id" text NOT NULL,
	"provider" text NOT NULL,
	"region" text NOT NULL,
	"auth_mode" text NOT NULL,
	"configuration_set_name" text NOT NULL,
	"external_id_sealed" text,
	"external_id_key_version" integer,
	"sns_confirmed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_setup_sessions_provider_check" CHECK ("provider" = 'ses'),
	CONSTRAINT "provider_setup_sessions_auth_mode_check" CHECK ("auth_mode" in ('access-key', 'iam-role')),
	CONSTRAINT "provider_setup_sessions_external_id_pair_check" CHECK (("external_id_sealed" is null) = ("external_id_key_version" is null)),
	CONSTRAINT "provider_setup_sessions_iam_role_external_id_check" CHECK ("auth_mode" <> 'iam-role' or "external_id_sealed" is not null)
);
--> statement-breakpoint
CREATE INDEX "provider_setup_sessions_organization_id_idx" ON "provider_setup_sessions" ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_setup_sessions_provider_connection_id_key" ON "provider_setup_sessions" ("provider_connection_id");--> statement-breakpoint
CREATE INDEX "provider_setup_sessions_expires_at_idx" ON "provider_setup_sessions" ("expires_at");--> statement-breakpoint
ALTER TABLE "provider_setup_sessions" ADD CONSTRAINT "provider_setup_sessions_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "security_events" DROP CONSTRAINT "security_events_kind_check", ADD CONSTRAINT "security_events_kind_check" CHECK ("kind" in ('sign_in', 'sign_in_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_backup_codes_generated', 'provider_connection_created', 'provider_connection_updated', 'provider_connection_deleted', 'provider_connection_default_changed', 'sending_domain_dns_published', 'api_key_created', 'api_key_revoked', 'contacts_exported', 'member_invited', 'member_role_changed', 'member_removed', 'invitation_revoked', 'organization_deleted', 'organization_suspended', 'organization_unsuspended'));