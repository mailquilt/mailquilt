ALTER TABLE "contact_import_rows" ADD COLUMN "disposition" text DEFAULT 'subscribed' NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "source_platform" text DEFAULT 'csv' NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "source_files" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "preview_summary" jsonb DEFAULT '{"complaint":0,"detectedTagCount":0,"hardBounce":0,"nonSubscribed":0,"optedOut":0,"sampleTags":[],"subscribed":0,"unsubscribed":0}' NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "opt_out_unsubscribed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "tagged_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "unsubscribed_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "opted_out_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "suppressed_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_import_rows" ADD CONSTRAINT "contact_import_rows_disposition_check" CHECK ("disposition" in ('subscribed', 'unsubscribed', 'opted_out', 'hard_bounce', 'complaint', 'non_subscribed'));--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_source_platform_check" CHECK ("source_platform" in ('csv', 'mailchimp', 'kit', 'substack', 'sendy', 'listmonk'));--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_platform_counts_check" CHECK ("tagged_count" >= 0 and "unsubscribed_count" >= 0 and "opted_out_count" >= 0 and "suppressed_count" >= 0);