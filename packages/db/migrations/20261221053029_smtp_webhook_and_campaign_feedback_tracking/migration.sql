ALTER TABLE "campaigns" ADD COLUMN "feedback_tracked" boolean;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN "smtp_webhook_secret" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN "smtp_webhook_secret_key_version" integer;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_smtp_webhook_secret_pair" CHECK (("smtp_webhook_secret" is null) = ("smtp_webhook_secret_key_version" is null));--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_smtp_webhook_provider" CHECK ("provider" = 'smtp' or "smtp_webhook_secret" is null);