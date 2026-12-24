-- mailquilt:no-transaction
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_recipients_pruned_at_check";--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_link_clicks_pruned_at_check";--> statement-breakpoint
ALTER TABLE "automation_runs" VALIDATE CONSTRAINT "automation_runs_history_pruned_at_check";--> statement-breakpoint
ALTER TABLE "contact_imports" VALIDATE CONSTRAINT "contact_imports_skipped_rows_pruned_at_check";--> statement-breakpoint
ALTER TABLE "automation_step_counts" VALIDATE CONSTRAINT "automation_step_counts_non_negative_check";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_runs_org_active_idx" ON "automation_runs" ("organization_id","automation_id","status","id") WHERE "status" in ('running', 'waiting', 'paused');--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "automation_runs_terminal_completed_at_idx" ON "automation_runs" ("completed_at","organization_id","id") WHERE "status" in ('completed', 'exited', 'failed') and "history_pruned_at" is null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_soft_bounced_idx" ON "campaign_recipients" ("organization_id","campaign_id","contact_id") WHERE "soft_bounced_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaigns_link_clicks_retention_idx" ON "campaigns" ((coalesce("sent_at", "updated_at")),"id") WHERE "status" in ('sent', 'cancelled') and "link_clicks_pruned_at" is null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "confirmation_deliveries_created_at_idx" ON "confirmation_deliveries" ("created_at","organization_id","provider_message_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_engagement_org_last_sent_at_idx" ON "contact_engagement" ("organization_id","last_sent_at","contact_id") WHERE "last_sent_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_engagement_org_last_opened_at_idx" ON "contact_engagement" ("organization_id","last_opened_at","contact_id") WHERE "last_opened_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_engagement_org_last_clicked_at_idx" ON "contact_engagement" ("organization_id","last_clicked_at","contact_id") WHERE "last_clicked_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_field_values_org_field_contact_idx" ON "contact_field_values" ("organization_id","field_id","contact_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_field_values_org_field_text_trgm_idx" ON "contact_field_values" USING gin ("organization_id","field_id",lower("value_text") gin_trgm_ops) WHERE "value_text" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_imports_skipped_rows_retention_idx" ON "contact_imports" ("completed_at","organization_id","id") WHERE "status" in ('completed', 'failed') and "skipped_rows_pruned_at" is null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_tags_org_tag_contact_idx" ON "contact_tags" ("organization_id","tag_id","contact_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "organizations_billing_account_created_id_idx" ON "organizations" ("billing_account_id","created_at","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "sessions_expires_at_idx" ON "sessions" ("expires_at");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "suppressions_org_reason_id_idx" ON "suppressions" ("organization_id","reason","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "suppressions_org_email_trgm_idx" ON "suppressions" USING gin ("organization_id",lower("email") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_org_status_id_idx" ON "transactional_messages" ("organization_id","status","id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_org_template_id_idx" ON "transactional_messages" ("organization_id","template_id","id") WHERE "template_id" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_org_to_email_trgm_idx" ON "transactional_messages" USING gin ("organization_id",lower("to_email") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_org_subject_trgm_idx" ON "transactional_messages" USING gin ("organization_id",lower("subject") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "transactional_messages_terminal_retention_idx" ON "transactional_messages" ("created_at","id") WHERE "status" in ('sent', 'failed');--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "delivery_events_org_automation_run_step_partial_idx" ON "delivery_events" ("organization_id","automation_run_id","automation_step_id") WHERE "automation_run_id" is not null;--> statement-breakpoint
DROP INDEX IF EXISTS "delivery_events_org_automation_run_step_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "delivery_events_org_automation_run_step_partial_idx" RENAME TO "delivery_events_org_automation_run_step_idx";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_address_flags_gin_partial_idx" ON "contacts" USING gin ("organization_id","address_flags") WHERE cardinality("address_flags") > 0;--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "contacts_org_address_flags_gin_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "contacts_org_address_flags_gin_partial_idx" RENAME TO "contacts_org_address_flags_gin_idx";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaigns_terminal_retention_partial_idx" ON "campaigns" ((coalesce("sent_at", "updated_at")),"id") WHERE "status" in ('sent', 'cancelled') and "recipients_pruned_at" is null;--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "campaigns_terminal_retention_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "campaigns_terminal_retention_partial_idx" RENAME TO "campaigns_terminal_retention_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "delivery_events_soft_bounces_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "contact_events_organization_id_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "campaign_recipients_campaign_id_batch_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "contact_field_values_text_trgm_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "contact_field_values_organization_id_field_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "contact_tags_organization_id_tag_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "organizations_billing_account_id_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "contacts_email_trgm_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "contacts_address_flags_gin_idx";--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "sns_messages_organization_id_expires_at_idx";
