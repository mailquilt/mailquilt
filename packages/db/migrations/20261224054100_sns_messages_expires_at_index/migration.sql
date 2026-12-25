-- mailquilt:no-transaction
CREATE INDEX CONCURRENTLY IF NOT EXISTS "sns_messages_expires_at_org_message_idx" ON "sns_messages" ("expires_at","organization_id","message_id");
