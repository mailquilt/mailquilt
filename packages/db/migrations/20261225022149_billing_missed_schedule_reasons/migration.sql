-- mailquilt:no-transaction
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_schedule_missed_check", ADD CONSTRAINT "campaigns_schedule_missed_check" CHECK ("schedule_missed" in ('no-provider-connection', 'no-subscribed-contacts', 'no-sending-domain', 'sending-domain-not-ready', 'organization-suspended', 'tracking-domain-required', 'billing-read-only', 'plan-volume-limit-reached')) NOT VALID;--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_schedule_missed_check";
