ALTER TABLE "lists" ADD COLUMN "signup_form_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "signup_form_slug" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "signup_form_heading" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "signup_form_description" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "signup_form_button_label" text DEFAULT 'Subscribe' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN "signup_form_success_message" text;--> statement-breakpoint
CREATE UNIQUE INDEX "lists_signup_form_slug_key" ON "lists" (lower("signup_form_slug")) WHERE "signup_form_slug" is not null;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_signup_form_slug_required_check" CHECK (not "signup_form_enabled" or "signup_form_slug" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_consent_source_check", ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('double-opt-in', 'import', 'member', 'preferences', 'signup-form')) NOT VALID;