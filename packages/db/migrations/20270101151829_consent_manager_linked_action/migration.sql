-- mailquilt:no-transaction
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_action_check", ADD CONSTRAINT "contact_consent_events_action_check" CHECK ("action" in ('subscribed', 'confirmed', 'reconfirmed', 'consent_expired', 'unsubscribed', 'opted_out', 'opt_out_lifted', 'tracking_consent_updated', 'consent_manager_linked')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_action_check";
