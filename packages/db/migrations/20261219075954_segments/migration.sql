CREATE TABLE "campaign_segments" (
	"organization_id" text NOT NULL,
	"campaign_id" text,
	"segment_id" text,
	"excluded" boolean NOT NULL,
	CONSTRAINT "campaign_segments_pkey" PRIMARY KEY("campaign_id","segment_id")
);
--> statement-breakpoint
CREATE TABLE "segments" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "segments_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "segments_name_length_check" CHECK (char_length("name") between 1 and 100),
	CONSTRAINT "segments_name_trimmed_check" CHECK ("name" = btrim("name"))
);
--> statement-breakpoint
CREATE INDEX "campaign_segments_organization_id_segment_id_idx" ON "campaign_segments" ("organization_id","segment_id");--> statement-breakpoint
CREATE INDEX "segments_organization_id_updated_at_id_idx" ON "segments" ("organization_id","updated_at","id");--> statement-breakpoint
ALTER TABLE "campaign_segments" ADD CONSTRAINT "campaign_segments_campaign_fkey" FOREIGN KEY ("organization_id","campaign_id") REFERENCES "campaigns"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "campaign_segments" ADD CONSTRAINT "campaign_segments_segment_fkey" FOREIGN KEY ("organization_id","segment_id") REFERENCES "segments"("organization_id","id") ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "segments" ADD CONSTRAINT "segments_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'campaigns:read', 'campaigns:write', 'suppressions:read', 'suppressions:write']::text[]);