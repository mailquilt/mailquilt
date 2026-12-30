-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "organization_ownership_transfers" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"source_billing_account_id" text NOT NULL,
	"target_billing_account_id" text NOT NULL,
	"initiated_by_user_id" text,
	"initiator_email" text NOT NULL,
	"target_owner_user_id" text,
	"target_owner_email" text NOT NULL,
	"initiator_stays_as_admin" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_transfers_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "org_transfers_source_billing_fkey" FOREIGN KEY ("source_billing_account_id") REFERENCES "billing_accounts"("id") ON DELETE CASCADE,
	CONSTRAINT "org_transfers_target_billing_fkey" FOREIGN KEY ("target_billing_account_id") REFERENCES "billing_accounts"("id") ON DELETE CASCADE,
	CONSTRAINT "org_transfers_initiated_by_fkey" FOREIGN KEY ("initiated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "org_transfers_target_owner_fkey" FOREIGN KEY ("target_owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "org_transfers_cancelled_by_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "org_transfers_status_check" CHECK ("status" in ('pending', 'accepted', 'cancelled', 'expired')),
	CONSTRAINT "org_transfers_distinct_accounts_check" CHECK ("source_billing_account_id" <> "target_billing_account_id"),
	CONSTRAINT "org_transfers_state_timestamps_check" CHECK (("status" = 'accepted' and "completed_at" is not null and "cancelled_at" is null and "cancelled_by_user_id" is null) or ("status" = 'cancelled' and "cancelled_at" is not null and "completed_at" is null) or ("status" in ('pending', 'expired') and "completed_at" is null and "cancelled_at" is null and "cancelled_by_user_id" is null))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_organization_id_idx" ON "organization_ownership_transfers" ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_source_billing_idx" ON "organization_ownership_transfers" ("source_billing_account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_target_billing_idx" ON "organization_ownership_transfers" ("target_billing_account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_initiated_by_idx" ON "organization_ownership_transfers" ("initiated_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_target_owner_idx" ON "organization_ownership_transfers" ("target_owner_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_cancelled_by_idx" ON "organization_ownership_transfers" ("cancelled_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_transfers_expires_at_idx" ON "organization_ownership_transfers" ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_transfers_pending_org_key" ON "organization_ownership_transfers" ("organization_id") WHERE "status" = 'pending';--> statement-breakpoint
ALTER TABLE "security_events" DROP CONSTRAINT IF EXISTS "security_events_kind_check", ADD CONSTRAINT "security_events_kind_check" CHECK ("kind" in ('sign_in', 'sign_in_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_backup_codes_generated', 'provider_connection_created', 'provider_connection_updated', 'provider_connection_deleted', 'provider_connection_default_changed', 'sending_domain_dns_published', 'tracking_domain_dns_published', 'api_key_created', 'api_key_revoked', 'mcp_grant_created', 'mcp_grant_revoked', 'mcp_approval_approved', 'mcp_approval_rejected', 'incoming_webhook_created', 'incoming_webhook_secret_rotated', 'incoming_webhook_deleted', 'contacts_exported', 'member_invited', 'member_role_changed', 'member_removed', 'invitation_revoked', 'organization_deleted', 'organization_suspended', 'organization_unsuspended', 'organization_transfer_initiated', 'organization_transfer_cancelled', 'organization_transfer_completed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "security_events" VALIDATE CONSTRAINT "security_events_kind_check";
