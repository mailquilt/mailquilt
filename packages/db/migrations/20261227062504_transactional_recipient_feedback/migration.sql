CREATE TABLE "transactional_recipient_feedback" (
	"organization_id" text,
	"message_id" text,
	"email_lower" text,
	"hard_bounced_at" timestamp with time zone,
	"soft_bounced_at" timestamp with time zone,
	"complained_at" timestamp with time zone,
	CONSTRAINT "transactional_recipient_feedback_pkey" PRIMARY KEY("organization_id","message_id","email_lower"),
	CONSTRAINT "transactional_recipient_feedback_email_lower_check" CHECK ("email_lower" = lower("email_lower"))
);
--> statement-breakpoint
CREATE INDEX "transactional_recipient_feedback_soft_bounces_idx" ON "transactional_recipient_feedback" ("organization_id","email_lower","soft_bounced_at") WHERE "soft_bounced_at" is not null;--> statement-breakpoint
CREATE INDEX "transactional_recipient_feedback_org_email_idx" ON "transactional_recipient_feedback" ("organization_id","email_lower");--> statement-breakpoint
ALTER TABLE "transactional_recipient_feedback" ADD CONSTRAINT "transactional_recipient_feedback_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "transactional_recipient_feedback" ADD CONSTRAINT "transactional_recipient_feedback_message_fkey" FOREIGN KEY ("organization_id","message_id") REFERENCES "transactional_messages"("organization_id","id") ON DELETE CASCADE;