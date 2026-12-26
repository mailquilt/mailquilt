-- mailquilt:no-transaction
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "recipient_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "legal_footer" text;--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_recipient_locale_check", ADD CONSTRAINT "organizations_recipient_locale_check" CHECK ("recipient_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("recipient_locale") <= 35) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_recipient_locale_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_legal_footer_check", ADD CONSTRAINT "organizations_legal_footer_check" CHECK ("legal_footer" is null or (char_length("legal_footer") > 0 and char_length("legal_footer") <= 2000)) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_legal_footer_check";
