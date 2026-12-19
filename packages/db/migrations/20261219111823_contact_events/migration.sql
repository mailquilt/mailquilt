-- Hand-edited after drizzle-kit generate: Drizzle can't declare a partitioned
-- table. contact_events is partitioned by month of occurred_at;
-- create_contact_event_partitions makes partitions for this month and the next
-- three (and again from the daily maintenance job), and
-- drop_contact_event_partitions drops partitions older than
-- EVENT_RETENTION_MONTHS.
CREATE TABLE "contact_event_idempotency" (
	"organization_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"event_id" text NOT NULL,
	"event_occurred_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "contact_event_idempotency_pkey" PRIMARY KEY("organization_id","idempotency_key"),
	CONSTRAINT "contact_event_idempotency_key_length_check" CHECK (char_length("idempotency_key") between 1 and 255)
);
--> statement-breakpoint
CREATE TABLE "contact_events" (
	"id" text NOT NULL,
	"organization_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"name" text NOT NULL,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_events_pkey" PRIMARY KEY("occurred_at","id"),
	CONSTRAINT "contact_events_name_check" CHECK ("name" ~ '^[a-z0-9._-]{1,64}$'),
	CONSTRAINT "contact_events_source_check" CHECK ("source" in ('api', 'incoming-webhook')),
	CONSTRAINT "contact_events_properties_object_check" CHECK (jsonb_typeof("properties") = 'object')
) PARTITION BY RANGE ("occurred_at");
--> statement-breakpoint
CREATE INDEX "contact_event_idempotency_expires_at_idx" ON "contact_event_idempotency" ("expires_at");--> statement-breakpoint
CREATE INDEX "contact_events_organization_id_contact_id_id_idx" ON "contact_events" ("organization_id","contact_id","id");--> statement-breakpoint
CREATE INDEX "contact_events_organization_id_contact_id_name_occurred_at_idx" ON "contact_events" ("organization_id","contact_id","name","occurred_at");--> statement-breakpoint
CREATE INDEX "contact_events_organization_id_id_idx" ON "contact_events" ("organization_id","id");--> statement-breakpoint
ALTER TABLE "contact_event_idempotency" ADD CONSTRAINT "contact_event_idempotency_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_events" ADD CONSTRAINT "contact_events_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_scopes_valid_check", ADD CONSTRAINT "api_keys_scopes_valid_check" CHECK ("scopes" <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'events:read', 'events:write', 'campaigns:read', 'campaigns:write', 'suppressions:read', 'suppressions:write', 'transactional:send', 'transactional:read']::text[]);--> statement-breakpoint
CREATE FUNCTION "create_contact_event_partitions"("months_ahead" integer) RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
	"month" timestamp;
BEGIN
	-- Two replicas running this at once would race to create the same partition.
	PERFORM pg_advisory_xact_lock(hashtext('create_contact_event_partitions'));
	FOR "offset" IN 0..months_ahead LOOP
		"month" := date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => "offset");
		EXECUTE format(
			'CREATE TABLE IF NOT EXISTS %I PARTITION OF "contact_events" FOR VALUES FROM (%L) TO (%L)',
			'contact_events_' || to_char("month", 'YYYY_MM'),
			"month" AT TIME ZONE 'UTC',
			("month" + interval '1 month') AT TIME ZONE 'UTC'
		);
	END LOOP;
END
$$;--> statement-breakpoint
CREATE FUNCTION "drop_contact_event_partitions"("retention_months" integer) RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
	"cutoff" timestamp;
	"partition_month" timestamp;
	"dropped" integer := 0;
	"part" record;
BEGIN
	IF retention_months IS NULL OR retention_months < 1 THEN
		RAISE EXCEPTION 'retention_months must be at least 1';
	END IF;
	-- Share the lock with create_contact_event_partitions so replicas never race on partitions.
	PERFORM pg_advisory_xact_lock(hashtext('create_contact_event_partitions'));
	"cutoff" := date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => retention_months);
	FOR "part" IN
		SELECT n.nspname AS schema_name, c.relname AS table_name
		FROM pg_inherits AS i
		JOIN pg_class AS c ON c.oid = i.inhrelid
		JOIN pg_namespace AS n ON n.oid = c.relnamespace
		WHERE i.inhparent = 'contact_events'::regclass
			AND c.relname ~ '^contact_events_[0-9]{4}_[0-9]{2}$'
		ORDER BY c.relname
	LOOP
		"partition_month" := to_date(substring("part".table_name from 16) || '_01', 'YYYY_MM_DD')::timestamp;
		IF "partition_month" < "cutoff" THEN
			EXECUTE format('DROP TABLE IF EXISTS %I.%I', "part".schema_name, "part".table_name);
			"dropped" := "dropped" + 1;
		END IF;
	END LOOP;
	RETURN "dropped";
END
$$;--> statement-breakpoint
SELECT "create_contact_event_partitions"(3);
