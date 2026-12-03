-- Hand-edited after drizzle-kit generate: enable pg_trgm before creating GIN trigram indexes.
CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint
CREATE TABLE "contact_field_values" (
	"organization_id" text NOT NULL,
	"contact_id" text,
	"field_id" text,
	"value_text" text,
	"value_number" double precision,
	"value_date" date,
	"value_boolean" boolean,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_field_values_pkey" PRIMARY KEY("contact_id","field_id"),
	CONSTRAINT "contact_field_values_one_value_check" CHECK (num_nonnulls("value_text", "value_number", "value_date", "value_boolean") = 1)
);
--> statement-breakpoint
CREATE TABLE "contact_fields" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_fields_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "contact_fields_organization_id_key_key" UNIQUE("organization_id","key"),
	CONSTRAINT "contact_fields_type_check" CHECK ("type" in ('text', 'number', 'date', 'boolean'))
);
--> statement-breakpoint
CREATE INDEX "contact_field_values_organization_id_contact_id_idx" ON "contact_field_values" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "contact_field_values_text_idx" ON "contact_field_values" ("organization_id","field_id",lower("value_text"),"contact_id") WHERE "value_text" is not null;--> statement-breakpoint
CREATE INDEX "contact_field_values_text_trgm_idx" ON "contact_field_values" USING gin (lower("value_text") gin_trgm_ops) WHERE "value_text" is not null;--> statement-breakpoint
CREATE INDEX "contact_field_values_number_idx" ON "contact_field_values" ("organization_id","field_id","value_number","contact_id") WHERE "value_number" is not null;--> statement-breakpoint
CREATE INDEX "contact_field_values_date_idx" ON "contact_field_values" ("organization_id","field_id","value_date","contact_id") WHERE "value_date" is not null;--> statement-breakpoint
CREATE INDEX "contact_field_values_boolean_idx" ON "contact_field_values" ("organization_id","field_id","value_boolean","contact_id") WHERE "value_boolean" is not null;--> statement-breakpoint
CREATE INDEX "contacts_email_trgm_idx" ON "contacts" USING gin (lower("email") gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "contact_field_values" ADD CONSTRAINT "contact_field_values_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_field_values" ADD CONSTRAINT "contact_field_values_field_fkey" FOREIGN KEY ("organization_id","field_id") REFERENCES "contact_fields"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_fields" ADD CONSTRAINT "contact_fields_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;