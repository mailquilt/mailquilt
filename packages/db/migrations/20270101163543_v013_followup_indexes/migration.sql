-- mailquilt:no-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_soft_bounces_hash_idx" ON "campaign_recipients" ("organization_id","email_hash","soft_bounced_at") WHERE "email_hash" is not null and "soft_bounced_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "consent_manager_withdrawals_created_at_idx" ON "consent_manager_withdrawals" ("created_at");
