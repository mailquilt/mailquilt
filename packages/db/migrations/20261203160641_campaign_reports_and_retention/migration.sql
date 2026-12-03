-- Hand-edited after drizzle-kit generate: backfills campaign_totals,
-- contact_engagement and recipient feedback timestamps from existing data,
-- and adds drop_delivery_event_partitions for monthly event retention.
CREATE TABLE "campaign_totals" (
	"organization_id" text NOT NULL,
	"campaign_id" text PRIMARY KEY,
	"sent" integer DEFAULT 0 NOT NULL,
	"bounced" integer DEFAULT 0 NOT NULL,
	"hard_bounced" integer DEFAULT 0 NOT NULL,
	"soft_bounced" integer DEFAULT 0 NOT NULL,
	"complained" integer DEFAULT 0 NOT NULL,
	"unsubscribed" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_totals_non_negative_check" CHECK ("sent" >= 0 and "bounced" >= 0 and "hard_bounced" >= 0 and "soft_bounced" >= 0 and "complained" >= 0 and "unsubscribed" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contact_engagement" (
	"organization_id" text NOT NULL,
	"contact_id" text PRIMARY KEY,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"bounced_count" integer DEFAULT 0 NOT NULL,
	"complained_count" integer DEFAULT 0 NOT NULL,
	"unsubscribed_count" integer DEFAULT 0 NOT NULL,
	"opened_count" integer DEFAULT 0 NOT NULL,
	"clicked_count" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"last_clicked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_engagement_non_negative_check" CHECK ("sent_count" >= 0 and "bounced_count" >= 0 and "complained_count" >= 0 and "unsubscribed_count" >= 0 and "opened_count" >= 0 and "clicked_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN "hard_bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN "soft_bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN "complained_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD COLUMN "unsubscribed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign_totals" ADD CONSTRAINT "campaign_totals_campaign_fkey" FOREIGN KEY ("organization_id","campaign_id") REFERENCES "campaigns"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_engagement" ADD CONSTRAINT "contact_engagement_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
UPDATE "campaign_recipients" AS r
SET
	"hard_bounced_at" = e."hard_bounced_at",
	"soft_bounced_at" = e."soft_bounced_at",
	"complained_at" = e."complained_at"
FROM (
	SELECT
		"organization_id",
		"campaign_id",
		"contact_id",
		min("occurred_at") FILTER (WHERE "kind" = 'bounced') AS "hard_bounced_at",
		min("occurred_at") FILTER (WHERE "kind" = 'soft-bounced') AS "soft_bounced_at",
		min("occurred_at") FILTER (WHERE "kind" = 'complained') AS "complained_at"
	FROM "delivery_events"
	WHERE "kind" IN ('bounced', 'soft-bounced', 'complained')
	GROUP BY "organization_id", "campaign_id", "contact_id"
) AS e
WHERE r."organization_id" = e."organization_id"
	AND r."campaign_id" = e."campaign_id"
	AND r."contact_id" = e."contact_id";--> statement-breakpoint
INSERT INTO "campaign_totals" (
	"organization_id",
	"campaign_id",
	"sent",
	"bounced",
	"hard_bounced",
	"soft_bounced",
	"complained",
	"unsubscribed"
)
SELECT
	c."organization_id",
	c."id",
	c."recipients_sent",
	count(*) FILTER (WHERE r."hard_bounced_at" IS NOT NULL OR r."soft_bounced_at" IS NOT NULL)::int,
	count(*) FILTER (WHERE r."hard_bounced_at" IS NOT NULL)::int,
	count(*) FILTER (WHERE r."soft_bounced_at" IS NOT NULL)::int,
	count(*) FILTER (WHERE r."complained_at" IS NOT NULL)::int,
	0
FROM "campaigns" AS c
LEFT JOIN "campaign_recipients" AS r
	ON r."organization_id" = c."organization_id"
	AND r."campaign_id" = c."id"
WHERE c."recipients_sent" > 0 OR r."campaign_id" IS NOT NULL
GROUP BY c."organization_id", c."id", c."recipients_sent"
ON CONFLICT ("campaign_id") DO NOTHING;--> statement-breakpoint
INSERT INTO "contact_engagement" (
	"organization_id",
	"contact_id",
	"sent_count",
	"bounced_count",
	"complained_count",
	"last_sent_at"
)
SELECT
	r."organization_id",
	r."contact_id",
	count(*) FILTER (WHERE r."status" = 'sent')::int,
	count(*) FILTER (WHERE r."hard_bounced_at" IS NOT NULL OR r."soft_bounced_at" IS NOT NULL)::int,
	count(*) FILTER (WHERE r."complained_at" IS NOT NULL)::int,
	max(r."processed_at") FILTER (WHERE r."status" = 'sent')
FROM "campaign_recipients" AS r
INNER JOIN "contacts" AS c
	ON c."organization_id" = r."organization_id"
	AND c."id" = r."contact_id"
WHERE r."status" = 'sent'
	OR r."hard_bounced_at" IS NOT NULL
	OR r."soft_bounced_at" IS NOT NULL
	OR r."complained_at" IS NOT NULL
GROUP BY r."organization_id", r."contact_id"
ON CONFLICT ("contact_id") DO NOTHING;--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_kind_check", ADD CONSTRAINT "delivery_events_kind_check" CHECK ("kind" in ('sent', 'bounced', 'soft-bounced', 'complained', 'unsubscribed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "delivery_events" VALIDATE CONSTRAINT "delivery_events_kind_check";--> statement-breakpoint
CREATE FUNCTION "drop_delivery_event_partitions"("retention_months" integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
	"cutoff" timestamp;
	"partition_month" timestamp;
	"dropped" integer := 0;
	"part" record;
BEGIN
	IF retention_months IS NULL OR retention_months < 1 THEN
		RAISE EXCEPTION 'retention_months must be at least 1';
	END IF;
	-- Share the lock with create_delivery_event_partitions so replicas never race on partitions.
	PERFORM pg_advisory_xact_lock(hashtext('create_delivery_event_partitions'));
	"cutoff" := date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => retention_months);
	FOR "part" IN
		SELECT n.nspname AS schema_name, c.relname AS table_name
		FROM pg_inherits AS i
		JOIN pg_class AS c ON c.oid = i.inhrelid
		JOIN pg_namespace AS n ON n.oid = c.relnamespace
		WHERE i.inhparent = 'delivery_events'::regclass
			AND c.relname ~ '^delivery_events_[0-9]{4}_[0-9]{2}$'
		ORDER BY c.relname
	LOOP
		"partition_month" := to_date(substring("part".table_name from 17) || '_01', 'YYYY_MM_DD')::timestamp;
		IF "partition_month" < "cutoff" THEN
			EXECUTE format('DROP TABLE IF EXISTS %I.%I', "part".schema_name, "part".table_name);
			"dropped" := "dropped" + 1;
		END IF;
	END LOOP;
	RETURN "dropped";
END
$$;
