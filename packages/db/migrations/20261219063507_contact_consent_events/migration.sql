-- Hand-narrowed ON DELETE SET NULL ("list_id") because Drizzle can't declare
-- column-scoped SET NULL on a composite FK. Deleting a List clears only
-- list_id while keeping organization_id and preserving the consent audit row.
CREATE TABLE "contact_consent_events" (
	"id" bigserial PRIMARY KEY,
	"organization_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"list_id" text,
	"action" text NOT NULL,
	"source" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_consent_events_action_check" CHECK ("action" in ('subscribed', 'confirmed', 'unsubscribed', 'opted_out', 'opt_out_lifted')),
	CONSTRAINT "contact_consent_events_source_check" CHECK ("source" in ('signup-form', 'double-opt-in', 'import', 'member', 'preferences', 'unsubscribe-link', 'one-click', 'api', 'incoming-webhook'))
);
--> statement-breakpoint
CREATE INDEX "contact_consent_events_organization_id_contact_id_idx" ON "contact_consent_events" ("organization_id","contact_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "contact_consent_events_organization_id_list_id_idx" ON "contact_consent_events" ("organization_id","list_id");--> statement-breakpoint
CREATE INDEX "delivery_events_organization_id_contact_id_idx" ON "delivery_events" ("organization_id","contact_id","occurred_at");--> statement-breakpoint
ALTER TABLE "contact_consent_events" ADD CONSTRAINT "contact_consent_events_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_consent_events" ADD CONSTRAINT "contact_consent_events_list_fkey" FOREIGN KEY ("organization_id","list_id") REFERENCES "lists"("organization_id","id") ON DELETE SET NULL ("list_id");--> statement-breakpoint
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_consent_source_check", ADD CONSTRAINT "subscriptions_consent_source_check" CHECK ("consent_source" in ('api', 'double-opt-in', 'import', 'member', 'preferences', 'signup-form'));