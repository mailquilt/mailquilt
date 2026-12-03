-- Hand-edited after drizzle-kit generate: Drizzle can't declare an ON DELETE
-- SET NULL limited to some columns. Deleting a Provider Connection clears only
-- a List's confirmation_provider_connection_id, never its organization_id.
ALTER TABLE "lists" ADD COLUMN "double_opt_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "confirmation_subject" text DEFAULT 'Confirm your subscription' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "confirmation_body" text DEFAULT 'Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "confirmation_button_label" text DEFAULT 'Confirm subscription' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "confirmation_provider_connection_id" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "consent_source" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "consented_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_confirmation_provider_connection_fkey" FOREIGN KEY ("organization_id","confirmation_provider_connection_id") REFERENCES "provider_connections"("organization_id","id") ON DELETE SET NULL ("confirmation_provider_connection_id") NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('double-opt-in', 'member', 'preferences')) NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_consent_pair_check" CHECK (("consent_source" is null) = ("consented_at" is null)) NOT VALID;