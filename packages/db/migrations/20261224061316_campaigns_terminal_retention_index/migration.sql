CREATE INDEX IF NOT EXISTS "campaigns_terminal_retention_idx" ON "campaigns" ((coalesce("sent_at", "updated_at")),"id") WHERE "status" in ('sent', 'cancelled');
