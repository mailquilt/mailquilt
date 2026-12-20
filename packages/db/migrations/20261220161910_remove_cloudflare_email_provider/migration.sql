DELETE FROM "provider_connections" WHERE "provider" = 'cloudflare';--> statement-breakpoint
UPDATE "instance" SET "system_mailer_from_name" = NULL, "system_mailer_from_email" = NULL, "system_mailer_provider" = NULL, "system_mailer_settings" = NULL, "system_mailer_credentials" = NULL, "system_mailer_credentials_key_version" = NULL WHERE "system_mailer_provider" = 'cloudflare';--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT "provider_connections_cloudflare_credentials_check";--> statement-breakpoint
ALTER TABLE "provider_connections" DROP CONSTRAINT "provider_connections_provider_check", ADD CONSTRAINT "provider_connections_provider_check" CHECK ("provider" in ('smtp', 'ses'));--> statement-breakpoint
ALTER TABLE "instance" DROP CONSTRAINT "instance_system_mailer_provider_check", ADD CONSTRAINT "instance_system_mailer_provider_check" CHECK ("system_mailer_provider" is null or "system_mailer_provider" in ('smtp', 'ses'));
