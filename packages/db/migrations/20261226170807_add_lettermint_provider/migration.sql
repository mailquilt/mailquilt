-- mailquilt:no-transaction
ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_provider_check", ADD CONSTRAINT "provider_connections_provider_check" CHECK ("provider" in ('smtp', 'ses', 'mailgun', 'postmark', 'sendgrid', 'lettermint')) NOT VALID;--> statement-breakpoint
ALTER TABLE "provider_connections" VALIDATE CONSTRAINT "provider_connections_provider_check";--> statement-breakpoint
ALTER TABLE "instance" DROP CONSTRAINT IF EXISTS "instance_system_mailer_provider_check", ADD CONSTRAINT "instance_system_mailer_provider_check" CHECK ("system_mailer_provider" is null or "system_mailer_provider" in ('smtp', 'ses', 'mailgun', 'postmark', 'sendgrid', 'lettermint')) NOT VALID;--> statement-breakpoint
ALTER TABLE "instance" VALIDATE CONSTRAINT "instance_system_mailer_provider_check";
