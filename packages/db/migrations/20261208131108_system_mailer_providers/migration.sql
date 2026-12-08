-- Hand-edited after drizzle-kit generate: backfill existing saved SMTP System
-- Mailer rows with system_mailer_provider = 'smtp' before adding check constraints.
ALTER TABLE "instance" RENAME COLUMN "system_mailer_smtp" TO "system_mailer_settings";--> statement-breakpoint
ALTER TABLE "instance" ADD COLUMN "system_mailer_provider" text;--> statement-breakpoint
UPDATE "instance" SET "system_mailer_provider" = 'smtp' WHERE "system_mailer_settings" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "instance" ADD CONSTRAINT "instance_system_mailer_provider_check" CHECK ("system_mailer_provider" is null or "system_mailer_provider" in ('smtp', 'ses', 'cloudflare'));--> statement-breakpoint
ALTER TABLE "instance" DROP CONSTRAINT "instance_system_mailer_check", ADD CONSTRAINT "instance_system_mailer_check" CHECK (("system_mailer_from_email" is null) = ("system_mailer_provider" is null) and ("system_mailer_from_email" is null) = ("system_mailer_settings" is null));--> statement-breakpoint
ALTER TABLE "instance" DROP CONSTRAINT "instance_system_mailer_credentials_check", ADD CONSTRAINT "instance_system_mailer_credentials_check" CHECK (("system_mailer_credentials" is null) = ("system_mailer_credentials_key_version" is null) and ("system_mailer_credentials" is null or "system_mailer_settings" is not null) and ("system_mailer_provider" is null or "system_mailer_provider" = 'smtp' or "system_mailer_credentials" is not null));
