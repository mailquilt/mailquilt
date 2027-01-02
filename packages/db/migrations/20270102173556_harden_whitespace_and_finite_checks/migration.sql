-- mailquilt:no-transaction
ALTER TABLE "contact_field_values" DROP CONSTRAINT IF EXISTS "contact_field_values_number_finite_check", ADD CONSTRAINT "contact_field_values_number_finite_check" CHECK ("value_number" is null or ("value_number" <> 'NaN'::double precision and "value_number" <> 'Infinity'::double precision and "value_number" <> '-Infinity'::double precision)) NOT VALID;--> statement-breakpoint
UPDATE "contact_field_values" SET "value_number" = NULL WHERE "value_number" IN ('NaN'::double precision, 'Infinity'::double precision, '-Infinity'::double precision);--> statement-breakpoint
ALTER TABLE "contact_field_values" VALIDATE CONSTRAINT "contact_field_values_number_finite_check";--> statement-breakpoint
ALTER TABLE "tags" DROP CONSTRAINT IF EXISTS "tags_name_trimmed_check", ADD CONSTRAINT "tags_name_trimmed_check" CHECK ("name" = btrim("name", E' \t\r\n')) NOT VALID;--> statement-breakpoint
UPDATE "tags" AS t SET "name" = CASE WHEN btrim(t."name", E' \t\r\n') = '' OR EXISTS (SELECT 1 FROM "tags" AS other WHERE other."organization_id" = t."organization_id" AND other."id" <> t."id" AND lower(other."name") = lower(btrim(t."name", E' \t\r\n'))) THEN left(coalesce(nullif(btrim(t."name", E' \t\r\n'), ''), 'tag'), 50) || '-' || right(t."id", 8) ELSE btrim(t."name", E' \t\r\n') END WHERE t."name" <> btrim(t."name", E' \t\r\n');--> statement-breakpoint
ALTER TABLE "tags" VALIDATE CONSTRAINT "tags_name_trimmed_check";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_pause_detail_pair_check", ADD CONSTRAINT "campaigns_pause_detail_pair_check" CHECK (coalesce("pause_reason" in ('complaint-rate', 'hard-bounce-rate', 'sample-failed', 'ses-tenant-disabled'), false) = ("pause_detail" is not null) and ("pause_detail" is null or btrim("pause_detail", E' \t\r\n') <> '')) NOT VALID;--> statement-breakpoint
UPDATE "campaigns" SET "pause_detail" = 'Paused' WHERE "pause_detail" IS NOT NULL AND btrim("pause_detail", E' \t\r\n') = '';--> statement-breakpoint
ALTER TABLE "campaigns" VALIDATE CONSTRAINT "campaigns_pause_detail_pair_check";--> statement-breakpoint
ALTER TABLE "segments" DROP CONSTRAINT IF EXISTS "segments_name_trimmed_check", ADD CONSTRAINT "segments_name_trimmed_check" CHECK ("name" = btrim("name", E' \t\r\n')) NOT VALID;--> statement-breakpoint
UPDATE "segments" SET "name" = CASE WHEN btrim("name", E' \t\r\n') = '' THEN 'Untitled segment' ELSE btrim("name", E' \t\r\n') END WHERE "name" <> btrim("name", E' \t\r\n');--> statement-breakpoint
ALTER TABLE "segments" VALIDATE CONSTRAINT "segments_name_trimmed_check";--> statement-breakpoint
ALTER TABLE "automations" DROP CONSTRAINT IF EXISTS "automations_name_trimmed_check", ADD CONSTRAINT "automations_name_trimmed_check" CHECK ("name" = btrim("name", E' \t\r\n')) NOT VALID;--> statement-breakpoint
UPDATE "automations" SET "name" = CASE WHEN btrim("name", E' \t\r\n') = '' THEN 'Untitled automation' ELSE btrim("name", E' \t\r\n') END WHERE "name" <> btrim("name", E' \t\r\n');--> statement-breakpoint
ALTER TABLE "automations" VALIDATE CONSTRAINT "automations_name_trimmed_check";--> statement-breakpoint
ALTER TABLE "template_versions" DROP CONSTRAINT IF EXISTS "template_versions_note_check", ADD CONSTRAINT "template_versions_note_check" CHECK ("note" is null or (char_length("note") between 1 and 300 and "note" = btrim("note", E' \t\r\n'))) NOT VALID;--> statement-breakpoint
UPDATE "template_versions" SET "note" = NULLIF(btrim("note", E' \t\r\n'), '') WHERE "note" IS NOT NULL AND "note" <> btrim("note", E' \t\r\n');--> statement-breakpoint
ALTER TABLE "template_versions" VALIDATE CONSTRAINT "template_versions_note_check";--> statement-breakpoint
ALTER TABLE "content_blocks" DROP CONSTRAINT IF EXISTS "content_blocks_name_check", ADD CONSTRAINT "content_blocks_name_check" CHECK (char_length(btrim("name", E' \t\r\n')) between 1 and 100) NOT VALID;--> statement-breakpoint
UPDATE "content_blocks" SET "name" = 'Untitled block' WHERE btrim("name", E' \t\r\n') = '';--> statement-breakpoint
ALTER TABLE "content_blocks" VALIDATE CONSTRAINT "content_blocks_name_check";
