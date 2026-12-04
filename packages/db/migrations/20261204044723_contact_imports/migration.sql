CREATE TABLE "contact_import_rows" (
	"organization_id" text NOT NULL,
	"import_id" text,
	"row_number" integer,
	"values" jsonb NOT NULL,
	CONSTRAINT "contact_import_rows_pkey" PRIMARY KEY("import_id","row_number"),
	CONSTRAINT "contact_import_rows_row_number_check" CHECK ("row_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "contact_import_skipped_rows" (
	"organization_id" text NOT NULL,
	"import_id" text,
	"row_number" integer,
	"email" text,
	"reason" text NOT NULL,
	CONSTRAINT "contact_import_skipped_rows_pkey" PRIMARY KEY("import_id","row_number"),
	CONSTRAINT "contact_import_skipped_rows_row_number_check" CHECK ("row_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "contact_imports" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"filename" text,
	"status" text NOT NULL,
	"headers" jsonb NOT NULL,
	"sample_rows" jsonb NOT NULL,
	"list_ids" jsonb DEFAULT '[]' NOT NULL,
	"mapping" jsonb,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"processed_rows" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"updated_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_imports_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "contact_imports_status_check" CHECK ("status" in ('pending_mapping', 'queued', 'processing', 'completed', 'failed')),
	CONSTRAINT "contact_imports_counts_check" CHECK ("total_rows" >= 0 and "processed_rows" >= 0 and "processed_rows" <= "total_rows" and "created_count" >= 0 and "updated_count" >= 0 and "skipped_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "contact_import_rows" ADD CONSTRAINT "contact_import_rows_import_fkey" FOREIGN KEY ("organization_id","import_id") REFERENCES "contact_imports"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_import_skipped_rows" ADD CONSTRAINT "contact_import_skipped_rows_import_fkey" FOREIGN KEY ("organization_id","import_id") REFERENCES "contact_imports"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_consent_source_check", ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('double-opt-in', 'import', 'member', 'preferences')) NOT VALID;