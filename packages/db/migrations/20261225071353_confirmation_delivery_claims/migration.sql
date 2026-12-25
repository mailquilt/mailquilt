CREATE TABLE "confirmation_delivery_claims" (
	"organization_id" text,
	"claim_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "confirmation_delivery_claims_pkey" PRIMARY KEY("organization_id","claim_id")
);
--> statement-breakpoint
CREATE INDEX "confirmation_delivery_claims_created_at_idx" ON "confirmation_delivery_claims" ("created_at","organization_id","claim_id");--> statement-breakpoint
ALTER TABLE "confirmation_delivery_claims" ADD CONSTRAINT "confirmation_delivery_claims_cZsHjryR1UHX_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;