-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "public_share_links" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"token_generation" integer DEFAULT 1 NOT NULL,
	"expires_at" timestamp with time zone,
	"created_by_user_id" text,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_share_links_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "public_share_links_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "public_share_links_created_by_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "public_share_links_revoked_by_fkey" FOREIGN KEY ("revoked_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "public_share_links_kind_check" CHECK ("kind" in ('proofing', 'live_report')),
	CONSTRAINT "public_share_links_target_kind_check" CHECK ("target_kind" in ('campaign', 'template')),
	CONSTRAINT "public_share_links_live_report_target_check" CHECK ("kind" <> 'live_report' or "target_kind" = 'campaign'),
	CONSTRAINT "public_share_links_token_generation_check" CHECK ("token_generation" > 0),
	CONSTRAINT "public_share_links_revoked_by_check" CHECK ("revoked_by_user_id" is null or "revoked_at" is not null)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proofing_versions" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"version_number" integer NOT NULL,
	"content_sha256" text NOT NULL,
	"subject" text NOT NULL,
	"preheader" text,
	"html" text NOT NULL,
	"block_anchors_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_user_id" text,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proofing_versions_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "proofing_versions_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "proofing_versions_created_by_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "proofing_versions_target_kind_check" CHECK ("target_kind" in ('campaign', 'template')),
	CONSTRAINT "proofing_versions_version_number_check" CHECK ("version_number" >= 1),
	CONSTRAINT "proofing_versions_content_sha256_check" CHECK (char_length("content_sha256") = 64)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proofing_comments" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"version_id" text NOT NULL,
	"parent_comment_id" text,
	"target_type" text DEFAULT 'email' NOT NULL,
	"block_id" text,
	"block_label" text,
	"author_kind" text NOT NULL,
	"author_user_id" text,
	"author_name" text NOT NULL,
	"author_email" text,
	"body" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" text,
	"resolved_by_name" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proofing_comments_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "proofing_comments_version_fkey" FOREIGN KEY ("organization_id","version_id") REFERENCES "proofing_versions"("organization_id","id") ON DELETE CASCADE,
	CONSTRAINT "proofing_comments_author_user_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "proofing_comments_resolved_by_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "proofing_comments_target_kind_check" CHECK ("target_kind" in ('campaign', 'template')),
	CONSTRAINT "proofing_comments_target_type_check" CHECK ("target_type" in ('email', 'row', 'block')),
	CONSTRAINT "proofing_comments_target_anchor_check" CHECK (("target_type" = 'email' and "block_id" is null) or ("target_type" in ('row', 'block') and "block_id" is not null)),
	CONSTRAINT "proofing_comments_author_kind_check" CHECK ("author_kind" in ('team', 'client')),
	CONSTRAINT "proofing_comments_client_no_user_check" CHECK ("author_kind" <> 'client' or "author_user_id" is null),
	CONSTRAINT "proofing_comments_resolved_by_check" CHECK ("resolved_by_user_id" is null or "resolved_at" is not null),
	CONSTRAINT "proofing_comments_body_length_check" CHECK (char_length("body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proofing_approvals" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"version_id" text NOT NULL,
	"content_sha256" text NOT NULL,
	"approver_name" text NOT NULL,
	"approver_email" text,
	"note" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invalidated_at" timestamp with time zone,
	"invalidated_by_user_id" text,
	"invalidated_reason" text,
	CONSTRAINT "proofing_approvals_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
	CONSTRAINT "proofing_approvals_version_fkey" FOREIGN KEY ("organization_id","version_id") REFERENCES "proofing_versions"("organization_id","id") ON DELETE CASCADE,
	CONSTRAINT "proofing_approvals_invalidated_by_fkey" FOREIGN KEY ("invalidated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL,
	CONSTRAINT "proofing_approvals_target_kind_check" CHECK ("target_kind" in ('campaign', 'template')),
	CONSTRAINT "proofing_approvals_content_sha256_check" CHECK (char_length("content_sha256") = 64),
	CONSTRAINT "proofing_approvals_invalidated_pair_check" CHECK (("invalidated_at" is null) = ("invalidated_reason" is null)),
	CONSTRAINT "proofing_approvals_invalidated_by_check" CHECK ("invalidated_by_user_id" is null or "invalidated_at" is not null),
	CONSTRAINT "proofing_approvals_invalidated_reason_check" CHECK ("invalidated_reason" is null or "invalidated_reason" in ('edited', 'content_block_synced', 'rolled_back'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "public_share_links_active_target_uidx" ON "public_share_links" ("organization_id","kind","target_kind","target_id") WHERE "revoked_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "public_share_links_org_target_idx" ON "public_share_links" ("organization_id","target_kind","target_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "public_share_links_created_by_user_id_idx" ON "public_share_links" ("created_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "public_share_links_revoked_by_user_id_idx" ON "public_share_links" ("revoked_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "proofing_versions_target_version_uidx" ON "proofing_versions" ("organization_id","target_kind","target_id","version_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_versions_created_by_user_id_idx" ON "proofing_versions" ("created_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_comments_org_target_created_idx" ON "proofing_comments" ("organization_id","target_kind","target_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_comments_org_version_idx" ON "proofing_comments" ("organization_id","version_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_comments_parent_comment_id_idx" ON "proofing_comments" ("parent_comment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_comments_author_user_id_idx" ON "proofing_comments" ("author_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_comments_resolved_by_user_id_idx" ON "proofing_comments" ("resolved_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "proofing_approvals_active_target_uidx" ON "proofing_approvals" ("organization_id","target_kind","target_id") WHERE "invalidated_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_approvals_org_target_approved_idx" ON "proofing_approvals" ("organization_id","target_kind","target_id","approved_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_approvals_org_version_idx" ON "proofing_approvals" ("organization_id","version_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proofing_approvals_invalidated_by_user_id_idx" ON "proofing_approvals" ("invalidated_by_user_id");
