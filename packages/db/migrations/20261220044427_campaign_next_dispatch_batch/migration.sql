ALTER TABLE "campaigns" ADD COLUMN "next_dispatch_batch" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_next_dispatch_batch_check" CHECK ("next_dispatch_batch" >= 0);--> statement-breakpoint
UPDATE "campaigns" c
SET "next_dispatch_batch" = COALESCE(
  (
    SELECT MAX(r."batch") + 1
    FROM "campaign_recipients" r
    WHERE r."organization_id" = c."organization_id"
      AND r."campaign_id" = c."id"
      AND (
        c."sample_size" IS NULL
        OR c."sample_evaluated_at" IS NOT NULL
        OR r."is_sample"
      )
  ),
  0
)
WHERE c."status" = 'sending';
