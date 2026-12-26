-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "mcp_approval_requests" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"requested_by_client_id" text NOT NULL,
	"requested_by_client_name" text NOT NULL,
	"requested_by_user_id" text,
	"action_type" text NOT NULL,
	"target_id" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by_user_id" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_approval_requests_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "mcp_approval_requests_requested_by_user_id_users_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "mcp_approval_requests_decided_by_user_id_users_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "mcp_approval_requests_action_type_check" CHECK ("action_type" in ('campaign_start', 'campaign_schedule', 'automation_activate')),
	CONSTRAINT "mcp_approval_requests_status_check" CHECK ("status" in ('pending', 'approved', 'rejected', 'expired')),
	CONSTRAINT "mcp_approval_requests_decision_consistency_check" CHECK (("status" in ('approved', 'rejected') and "decided_at" is not null) or ("status" in ('pending', 'expired') and "decided_at" is null and "decided_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_oauth_codes" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"code_hash" text NOT NULL UNIQUE,
	"client_id" text NOT NULL,
	"client_name" text NOT NULL,
	"client_host" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_codes_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "mcp_oauth_codes_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
	CONSTRAINT "mcp_oauth_codes_scopes_non_empty_check" CHECK (cardinality("scopes") > 0),
	CONSTRAINT "mcp_oauth_codes_scopes_valid_check" CHECK ("scopes" <@ array['mcp:read', 'mcp:write']::text[])
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_oauth_tokens" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text NOT NULL,
	"client_host" text NOT NULL,
	"scopes" text[] NOT NULL,
	"access_token_hash" text NOT NULL UNIQUE,
	"refresh_token_hash" text NOT NULL UNIQUE,
	"previous_refresh_token_hash" text,
	"access_token_expires_at" timestamp with time zone NOT NULL,
	"refresh_token_expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_tokens_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "mcp_oauth_tokens_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
	CONSTRAINT "mcp_oauth_tokens_scopes_non_empty_check" CHECK (cardinality("scopes") > 0),
	CONSTRAINT "mcp_oauth_tokens_scopes_valid_check" CHECK ("scopes" <@ array['mcp:read', 'mcp:write']::text[])
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_approval_requests_organization_id_id_idx" ON "mcp_approval_requests" ("organization_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_approval_requests_requested_by_user_id_idx" ON "mcp_approval_requests" ("requested_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_approval_requests_decided_by_user_id_idx" ON "mcp_approval_requests" ("decided_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_approval_requests_expires_at_idx" ON "mcp_approval_requests" ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_codes_organization_id_idx" ON "mcp_oauth_codes" ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_codes_user_id_idx" ON "mcp_oauth_codes" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_codes_expires_at_idx" ON "mcp_oauth_codes" ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_tokens_organization_id_id_idx" ON "mcp_oauth_tokens" ("organization_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_tokens_user_id_idx" ON "mcp_oauth_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_tokens_refresh_expires_at_idx" ON "mcp_oauth_tokens" ("refresh_token_expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_oauth_tokens_previous_refresh_token_hash_idx" ON "mcp_oauth_tokens" ("previous_refresh_token_hash");--> statement-breakpoint
ALTER TABLE "security_events" DROP CONSTRAINT IF EXISTS "security_events_kind_check", ADD CONSTRAINT "security_events_kind_check" CHECK ("kind" in ('sign_in', 'sign_in_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_backup_codes_generated', 'provider_connection_created', 'provider_connection_updated', 'provider_connection_deleted', 'provider_connection_default_changed', 'sending_domain_dns_published', 'tracking_domain_dns_published', 'api_key_created', 'api_key_revoked', 'mcp_grant_created', 'mcp_grant_revoked', 'mcp_approval_approved', 'mcp_approval_rejected', 'incoming_webhook_created', 'incoming_webhook_secret_rotated', 'incoming_webhook_deleted', 'contacts_exported', 'member_invited', 'member_role_changed', 'member_removed', 'invitation_revoked', 'organization_deleted', 'organization_suspended', 'organization_unsuspended')) NOT VALID;--> statement-breakpoint
ALTER TABLE "security_events" VALIDATE CONSTRAINT "security_events_kind_check";
