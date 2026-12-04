CREATE TABLE "security_events" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"actor_user_id" text,
	"actor_email" text,
	"ip_address" text,
	"summary" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_events_kind_check" CHECK ("kind" in ('sign_in', 'sign_in_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_backup_codes_generated', 'provider_connection_created', 'provider_connection_updated', 'provider_connection_deleted', 'provider_connection_default_changed', 'api_key_created', 'api_key_revoked', 'contacts_exported', 'member_invited', 'member_role_changed', 'member_removed', 'invitation_revoked', 'organization_deleted'))
);
--> statement-breakpoint
CREATE INDEX "security_events_organization_id_id_idx" ON "security_events" ("organization_id","id");--> statement-breakpoint
CREATE INDEX "security_events_occurred_at_idx" ON "security_events" ("occurred_at");--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_actor_user_id_users_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL;