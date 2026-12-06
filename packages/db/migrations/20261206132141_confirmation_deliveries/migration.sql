CREATE TABLE "confirmation_deliveries" (
	"organization_id" text,
	"provider_message_id" text,
	"contact_id" text NOT NULL,
	"email" text NOT NULL,
	"hard_bounced_at" timestamp with time zone,
	"soft_bounced_at" timestamp with time zone,
	"complained_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "confirmation_deliveries_pkey" PRIMARY KEY("organization_id","provider_message_id")
);
--> statement-breakpoint
CREATE INDEX "confirmation_deliveries_organization_id_contact_id_idx" ON "confirmation_deliveries" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "confirmation_deliveries_soft_bounces_idx" ON "confirmation_deliveries" ("organization_id","soft_bounced_at") WHERE "soft_bounced_at" is not null;--> statement-breakpoint
ALTER TABLE "confirmation_deliveries" ADD CONSTRAINT "confirmation_deliveries_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "confirmation_deliveries" ADD CONSTRAINT "confirmation_deliveries_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;