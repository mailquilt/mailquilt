CREATE TABLE "contact_tags" (
	"organization_id" text NOT NULL,
	"contact_id" text,
	"tag_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_tags_pkey" PRIMARY KEY("contact_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "tags_name_length_check" CHECK (char_length("name") between 1 and 64),
	CONSTRAINT "tags_name_trimmed_check" CHECK ("name" = btrim("name"))
);
--> statement-breakpoint
CREATE INDEX "contact_tags_organization_id_contact_id_idx" ON "contact_tags" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "contact_tags_organization_id_tag_id_idx" ON "contact_tags" ("organization_id","tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tags_organization_id_name_key" ON "tags" ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "contact_tags" ADD CONSTRAINT "contact_tags_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_tags" ADD CONSTRAINT "contact_tags_tag_fkey" FOREIGN KEY ("organization_id","tag_id") REFERENCES "tags"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'tags:read', 'tags:write', 'campaigns:read', 'campaigns:write', 'suppressions:read', 'suppressions:write']::text[]);