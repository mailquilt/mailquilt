CREATE TABLE "templates" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"subject" text,
	"format" text NOT NULL,
	"document" jsonb,
	"mjml" text,
	"html" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "templates_format_check" CHECK ("format" in ('visual', 'html', 'mjml')),
	CONSTRAINT "templates_source_check" CHECK (("format" = 'visual' and "document" is not null and "mjml" is null)
        or ("format" = 'mjml' and "mjml" is not null and "document" is null)
        or ("format" = 'html' and "document" is null and "mjml" is null))
);
--> statement-breakpoint
CREATE INDEX "templates_organization_id_id_idx" ON "templates" ("organization_id","id");--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;