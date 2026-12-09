-- Deduplicate pre-existing non-null tracking domains before creating the unique
-- index, keeping the earliest Organization by (created_at, id).
WITH ranked AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "tracking_domain"
      ORDER BY "created_at" ASC, "id" ASC
    ) AS rn
  FROM "organizations"
  WHERE "tracking_domain" IS NOT NULL
)
UPDATE "organizations" AS o
SET "tracking_domain" = NULL
FROM ranked
WHERE o."id" = ranked."id" AND ranked.rn > 1;
--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_tracking_domain_unique" ON "organizations" ("tracking_domain") WHERE "tracking_domain" is not null;
