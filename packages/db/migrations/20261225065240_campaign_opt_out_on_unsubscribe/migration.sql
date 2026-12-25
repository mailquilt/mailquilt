-- mailquilt:no-transaction
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "opt_out_on_unsubscribe" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "campaigns" AS c
SET "opt_out_on_unsubscribe" = true
WHERE NOT c."opt_out_on_unsubscribe"
  AND c."status" IN ('preparing', 'sending', 'paused', 'sent', 'cancelled')
  AND EXISTS (
    SELECT 1
    FROM "campaign_segments" AS cs
    WHERE cs."organization_id" = c."organization_id"
      AND cs."campaign_id" = c."id"
      AND NOT cs."excluded"
  );
