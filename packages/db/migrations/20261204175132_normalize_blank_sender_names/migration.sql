-- Data-only expand-then-contract migration: normalize any stored empty or
-- whitespace-only sender names to NULL so responses always serialize
-- `Sender.name` as a non-empty string or `null`.
UPDATE "provider_connections"
SET "from_name" = NULL
WHERE "from_name" IS NOT NULL AND "from_name" ~ '^\s*$';
--> statement-breakpoint
UPDATE "campaigns"
SET "from_name" = NULL
WHERE "from_name" IS NOT NULL AND "from_name" ~ '^\s*$';
--> statement-breakpoint
UPDATE "instance"
SET "system_mailer_from_name" = NULL
WHERE "system_mailer_from_name" IS NOT NULL AND "system_mailer_from_name" ~ '^\s*$';
