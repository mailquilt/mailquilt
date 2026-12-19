CREATE TABLE "integrations" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"vendor" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"settings" jsonb NOT NULL,
	"credentials_sealed" text NOT NULL,
	"credentials_key_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integrations_kind_check" CHECK ("kind" in ('address-verification')),
	CONSTRAINT "integrations_vendor_check" CHECK ("vendor" in ('zerobounce')),
	CONSTRAINT "integrations_settings_check" CHECK (jsonb_typeof("settings") = 'object' and jsonb_typeof("settings"->'runOnImports') = 'boolean' and jsonb_typeof("settings"->'runOnSignups') = 'boolean' and jsonb_typeof("settings"->'onlyUnmailed') = 'boolean' and ("settings"->>'actionOnInvalid') in ('block', 'flag') and ("settings"->>'actionOnCatchAll') in ('flag', 'allow')),
	CONSTRAINT "integrations_credentials_key_version_check" CHECK ("credentials_key_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "skip_address_verification" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "integrations_organization_id_kind_key" ON "integrations" ("organization_id","kind");--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_address_verification_status_check" CHECK ("address_verification_status" is null or "address_verification_status" in ('valid', 'invalid', 'catch-all', 'unknown'));--> statement-breakpoint
ALTER TABLE "contacts" DROP CONSTRAINT "contacts_address_flags_valid_check", ADD CONSTRAINT "contacts_address_flags_valid_check" CHECK ("address_flags" <@ array['disposable', 'no_mx', 'role', 'vendor-invalid', 'vendor-catch-all', 'vendor-unknown']::text[]);