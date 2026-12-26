-- mailquilt:no-transaction
ALTER TABLE "contact_imports" DROP CONSTRAINT IF EXISTS "contact_imports_source_platform_check", ADD CONSTRAINT "contact_imports_source_platform_check" CHECK ("source_platform" in ('csv', 'mailchimp', 'klaviyo', 'beehiiv', 'brevo', 'kit', 'substack', 'sendy', 'listmonk')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_imports" VALIDATE CONSTRAINT "contact_imports_source_platform_check";
