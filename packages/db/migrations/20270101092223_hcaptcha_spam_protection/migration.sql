-- mailquilt:no-transaction
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_signup_form_spam_protection_check", ADD CONSTRAINT "lists_signup_form_spam_protection_check" CHECK ("signup_form_spam_protection" in ('none', 'altcha', 'turnstile', 'hcaptcha', 'honeypot')) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_spam_protection_check";
