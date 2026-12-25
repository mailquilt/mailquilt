-- mailquilt:no-transaction
-- Hand-edited after drizzle-kit generate: enable btree_gin before creating
-- tenant-scoped GIN indexes concurrently, omit contacts_org_address_flags_gin_idx
-- (created as a partial GIN index in 20261224093345), tune fillfactor and
-- autovacuum on hot single-row tables, and guard monthly partition creation
-- with to_regclass() so existing partitions do not acquire ACCESS EXCLUSIVE
-- LOCK on parent tables.
CREATE EXTENSION IF NOT EXISTS "btree_gin";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_batch_active_idx" ON "campaign_recipients" ("organization_id","campaign_id","batch") WHERE "status" in ('queued', 'sending');--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_sample_active_idx" ON "campaign_recipients" ("organization_id","campaign_id") WHERE "is_sample" and "status" in ('queued', 'sending');--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_hard_bounced_idx" ON "campaign_recipients" ("organization_id","campaign_id","contact_id") WHERE "hard_bounced_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_complained_idx" ON "campaign_recipients" ("organization_id","campaign_id","contact_id") WHERE "complained_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "campaign_recipients_org_campaign_failed_idx" ON "campaign_recipients" ("organization_id","campaign_id","contact_id") WHERE "status" = 'failed';--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_engagement_organization_id_contact_id_idx" ON "contact_engagement" ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_events_org_name_occurred_at_contact_id_idx" ON "contact_events" ("organization_id","name","occurred_at","contact_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_email_trgm_idx" ON "contacts" USING gin ("organization_id",lower("email") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_id_flagged_idx" ON "contacts" ("organization_id","id") WHERE cardinality("address_flags") > 0;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "subscriptions_organization_id_list_id_status_contact_id_idx" ON "subscriptions" ("organization_id","list_id","status","contact_id");--> statement-breakpoint
ALTER TABLE "send_slots" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.01, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "campaigns" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.01, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "campaign_totals" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.01, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
ALTER TABLE "billing_usage_periods" SET (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.01, autovacuum_analyze_scale_factor = 0.01);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "create_delivery_event_partitions"("months_ahead" integer) RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
	"month" timestamp;
	"partition_name" text;
BEGIN
	-- Two replicas running this at once would race to create the same partition.
	PERFORM pg_advisory_xact_lock(hashtext('create_delivery_event_partitions'));
	FOR "offset" IN 0..months_ahead LOOP
		"month" := date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => "offset");
		"partition_name" := 'delivery_events_' || to_char("month", 'YYYY_MM');
		IF to_regclass(format('%I.%I', 'public', "partition_name")) IS NULL THEN
			EXECUTE format(
				'CREATE TABLE IF NOT EXISTS %I PARTITION OF "delivery_events" FOR VALUES FROM (%L) TO (%L)',
				"partition_name",
				"month" AT TIME ZONE 'UTC',
				("month" + interval '1 month') AT TIME ZONE 'UTC'
			);
		END IF;
	END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "create_contact_event_partitions"("months_ahead" integer) RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
	"month" timestamp;
	"partition_name" text;
BEGIN
	-- Two replicas running this at once would race to create the same partition.
	PERFORM pg_advisory_xact_lock(hashtext('create_contact_event_partitions'));
	FOR "offset" IN 0..months_ahead LOOP
		"month" := date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => "offset");
		"partition_name" := 'contact_events_' || to_char("month", 'YYYY_MM');
		IF to_regclass(format('%I.%I', 'public', "partition_name")) IS NULL THEN
			EXECUTE format(
				'CREATE TABLE IF NOT EXISTS %I PARTITION OF "contact_events" FOR VALUES FROM (%L) TO (%L)',
				"partition_name",
				"month" AT TIME ZONE 'UTC',
				("month" + interval '1 month') AT TIME ZONE 'UTC'
			);
		END IF;
	END LOOP;
END
$$;
