-- mailquilt:no-transaction
CREATE TABLE IF NOT EXISTS "contact_sunset_warnings" (
	"organization_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"warned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sunset_eligible_at" timestamp with time zone NOT NULL,
	CONSTRAINT "contact_sunset_warnings_pkey" PRIMARY KEY("organization_id","contact_id"),
	CONSTRAINT "contact_sunset_warnings_window_check" CHECK ("sunset_eligible_at" > "warned_at")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "link_trigger_executions" (
	"id" bigserial PRIMARY KEY,
	"organization_id" text NOT NULL,
	"link_trigger_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"source_key" text NOT NULL,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "link_trigger_executions_idempotency_key" UNIQUE("organization_id","link_trigger_id","contact_id","source_key"),
	CONSTRAINT "link_trigger_executions_source_key_check" CHECK (char_length(btrim("source_key", E' \t\r\n')) between 1 and 200 and char_length("source_key") <= 200)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "link_triggers" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"destination_url" text NOT NULL,
	"canonical_url_hash" text NOT NULL,
	"actions" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"triggered_count" integer DEFAULT 0 NOT NULL,
	"last_triggered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "link_triggers_organization_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "link_triggers_organization_id_canonical_url_hash_key" UNIQUE("organization_id","canonical_url_hash"),
	CONSTRAINT "link_triggers_name_check" CHECK (char_length(btrim("name", E' \t\r\n')) between 1 and 120 and char_length("name") <= 120),
	CONSTRAINT "link_triggers_destination_url_check" CHECK ("destination_url" ~* '^https://[^/]' and char_length("destination_url") <= 2048),
	CONSTRAINT "link_triggers_canonical_url_hash_check" CHECK ("canonical_url_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "link_triggers_actions_check" CHECK (jsonb_typeof("actions") = 'array' and jsonb_array_length("actions") between 1 and 5),
	CONSTRAINT "link_triggers_triggered_count_check" CHECK ("triggered_count" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sunset_policies" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL CONSTRAINT "sunset_policies_organization_id_key" UNIQUE,
	"enabled" boolean DEFAULT false NOT NULL,
	"inactivity_days" integer DEFAULT 180 NOT NULL,
	"min_emails_delivered" integer DEFAULT 5 NOT NULL,
	"engagement_basis" text DEFAULT 'verified_human_clicks' NOT NULL,
	"warning_days_before" integer,
	"action" text DEFAULT 'unsubscribe_all_lists' NOT NULL,
	"tag_id" text,
	"excluded_list_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sunset_policies_inactivity_days_check" CHECK ("inactivity_days" between 30 and 730),
	CONSTRAINT "sunset_policies_min_emails_delivered_check" CHECK ("min_emails_delivered" between 1 and 100),
	CONSTRAINT "sunset_policies_engagement_basis_check" CHECK ("engagement_basis" in ('verified_human_clicks', 'human_clicks_or_non_machine_opens', 'clicks_or_opens_with_mpp_caveat')),
	CONSTRAINT "sunset_policies_warning_days_before_check" CHECK ("warning_days_before" is null or "warning_days_before" between 1 and 30),
	CONSTRAINT "sunset_policies_action_check" CHECK ("action" in ('unsubscribe_all_lists', 'opt_out', 'tag_only')),
	CONSTRAINT "sunset_policies_excluded_list_ids_check" CHECK (jsonb_typeof("excluded_list_ids") = 'array'),
	CONSTRAINT "sunset_policies_tag_required_check" CHECK ("action" <> 'tag_only' or not "enabled" or "tag_id" is not null)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sunset_policy_runs" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"evaluated_count" integer DEFAULT 0 NOT NULL,
	"warned_count" integer DEFAULT 0 NOT NULL,
	"sunsetted_count" integer DEFAULT 0 NOT NULL,
	"skipped_snoozed_count" integer DEFAULT 0 NOT NULL,
	"error_detail" text,
	CONSTRAINT "sunset_policy_runs_status_check" CHECK ("status" in ('running', 'completed', 'failed')),
	CONSTRAINT "sunset_policy_runs_counts_check" CHECK ("evaluated_count" >= 0 and "warned_count" >= 0 and "sunsetted_count" >= 0 and "skipped_snoozed_count" >= 0)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contact_sunset_warnings_org_eligible_idx" ON "contact_sunset_warnings" ("organization_id","sunset_eligible_at","contact_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "link_trigger_executions_org_contact_idx" ON "link_trigger_executions" ("organization_id","contact_id","executed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "link_triggers_org_enabled_hash_idx" ON "link_triggers" ("organization_id","canonical_url_hash") WHERE "enabled";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sunset_policies_org_tag_idx" ON "sunset_policies" ("organization_id","tag_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sunset_policy_runs_org_started_idx" ON "sunset_policy_runs" ("organization_id","started_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "contact_sunset_warnings" DROP CONSTRAINT IF EXISTS "contact_sunset_warnings_contact_fkey", ADD CONSTRAINT "contact_sunset_warnings_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "link_trigger_executions" DROP CONSTRAINT IF EXISTS "link_trigger_executions_link_trigger_fkey", ADD CONSTRAINT "link_trigger_executions_link_trigger_fkey" FOREIGN KEY ("organization_id","link_trigger_id") REFERENCES "link_triggers"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "link_trigger_executions" DROP CONSTRAINT IF EXISTS "link_trigger_executions_contact_fkey", ADD CONSTRAINT "link_trigger_executions_contact_fkey" FOREIGN KEY ("organization_id","contact_id") REFERENCES "contacts"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "link_triggers" DROP CONSTRAINT IF EXISTS "link_triggers_organization_fkey", ADD CONSTRAINT "link_triggers_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sunset_policies" DROP CONSTRAINT IF EXISTS "sunset_policies_organization_fkey", ADD CONSTRAINT "sunset_policies_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sunset_policies" DROP CONSTRAINT IF EXISTS "sunset_policies_tag_fkey", ADD CONSTRAINT "sunset_policies_tag_fkey" FOREIGN KEY ("organization_id","tag_id") REFERENCES "tags"("organization_id","id") ON DELETE SET NULL ("tag_id");--> statement-breakpoint
ALTER TABLE "sunset_policy_runs" DROP CONSTRAINT IF EXISTS "sunset_policy_runs_organization_fkey", ADD CONSTRAINT "sunset_policy_runs_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "contact_engagement" ADD COLUMN IF NOT EXISTS "human_opened_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_engagement" ADD COLUMN IF NOT EXISTS "human_clicked_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_engagement" ADD COLUMN IF NOT EXISTS "last_human_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contact_engagement" ADD COLUMN IF NOT EXISTS "last_human_clicked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "email_frequency" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "public_topic_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "public_topic_description" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_kind" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_url" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_storage_key" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_filename" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_content_type" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_delivery_mode" text DEFAULT 'page' NOT NULL;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_email_subject" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_email_body" text;--> statement-breakpoint
ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "lead_magnet_button_label" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_pages_domain" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_pages_domain_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "public_pages_domain_last_check" jsonb;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "snooze_presets_days" integer[] DEFAULT array[7, 30, 60]::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "preference_center_show_frequency" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "preference_center_show_brand_logo" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ui_locale" text;--> statement-breakpoint
DO $$
DECLARE
  v_cursor text := '';
  v_last text;
BEGIN
  LOOP
    WITH batch AS (
      SELECT "contact_id"
      FROM "contact_engagement"
      WHERE "contact_id" > v_cursor
      ORDER BY "contact_id" ASC
      LIMIT 5000
    ),
    target AS (
      SELECT ce."contact_id"
      FROM "contact_engagement" AS ce
      INNER JOIN batch AS b ON b."contact_id" = ce."contact_id"
      WHERE (ce."last_clicked_at" IS NOT NULL AND ce."last_human_clicked_at" IS NULL)
         OR (ce."last_opened_at" IS NOT NULL AND ce."last_human_opened_at" IS NULL)
      ORDER BY ce."contact_id" ASC
      FOR NO KEY UPDATE OF ce
    ),
    updated AS (
      UPDATE "contact_engagement" AS ce
      SET
        "last_human_clicked_at" = COALESCE(ce."last_human_clicked_at", ce."last_clicked_at"),
        "last_human_opened_at" = COALESCE(ce."last_human_opened_at", ce."last_opened_at")
      FROM target AS t
      WHERE ce."contact_id" = t."contact_id"
    )
    SELECT max("contact_id") INTO v_last FROM batch;

    EXIT WHEN v_last IS NULL;
    v_cursor := v_last;
    COMMIT;
  END LOOP;
END $$;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_engagement_org_last_human_opened_at_idx" ON "contact_engagement" ("organization_id","last_human_opened_at","contact_id") WHERE "last_human_opened_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contact_engagement_org_last_human_clicked_at_idx" ON "contact_engagement" ("organization_id","last_human_clicked_at","contact_id") WHERE "last_human_clicked_at" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_snoozed_until_idx" ON "contacts" ("organization_id","snoozed_until","id") WHERE "snoozed_until" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "contacts_org_email_frequency_idx" ON "contacts" ("organization_id","email_frequency","id") WHERE "email_frequency" <> 'all';--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "lists_org_public_topic_idx" ON "lists" ("organization_id","id") WHERE "public_topic_enabled";--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "organizations_public_pages_domain_unique" ON "organizations" ("public_pages_domain") WHERE "public_pages_domain" is not null;--> statement-breakpoint
ALTER TABLE "contacts" DROP CONSTRAINT IF EXISTS "contacts_email_frequency_check", ADD CONSTRAINT "contacts_email_frequency_check" CHECK ("email_frequency" in ('all', 'weekly', 'monthly')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contacts" VALIDATE CONSTRAINT "contacts_email_frequency_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_public_topic_description_check", ADD CONSTRAINT "lists_public_topic_description_check" CHECK ("public_topic_description" is null or (char_length(btrim("public_topic_description", E' \t\r\n')) > 0 and char_length("public_topic_description") <= 300)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_public_topic_description_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_kind_check", ADD CONSTRAINT "lists_lead_magnet_kind_check" CHECK ("lead_magnet_kind" in ('none', 'url', 'file')) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_kind_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_delivery_mode_check", ADD CONSTRAINT "lists_lead_magnet_delivery_mode_check" CHECK ("lead_magnet_delivery_mode" in ('page', 'email', 'both')) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_delivery_mode_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_none_check", ADD CONSTRAINT "lists_lead_magnet_none_check" CHECK ("lead_magnet_kind" <> 'none' or ("lead_magnet_url" is null and "lead_magnet_storage_key" is null and "lead_magnet_filename" is null and "lead_magnet_content_type" is null and "lead_magnet_size_bytes" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_none_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_url_check", ADD CONSTRAINT "lists_lead_magnet_url_check" CHECK ("lead_magnet_kind" <> 'url' or ("lead_magnet_url" is not null and "lead_magnet_url" ~* '^https://[^/]' and char_length("lead_magnet_url") <= 2048 and "lead_magnet_storage_key" is null and "lead_magnet_filename" is null and "lead_magnet_content_type" is null and "lead_magnet_size_bytes" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_url_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_file_check", ADD CONSTRAINT "lists_lead_magnet_file_check" CHECK ("lead_magnet_kind" <> 'file' or ("lead_magnet_url" is null and "lead_magnet_storage_key" is not null and char_length(btrim("lead_magnet_storage_key", E' \t\r\n')) > 0 and "lead_magnet_filename" is not null and char_length(btrim("lead_magnet_filename", E' \t\r\n')) > 0 and "lead_magnet_content_type" is not null and char_length(btrim("lead_magnet_content_type", E' \t\r\n')) > 0 and "lead_magnet_size_bytes" between 1 and 10485760)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_file_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_email_subject_check", ADD CONSTRAINT "lists_lead_magnet_email_subject_check" CHECK ("lead_magnet_email_subject" is null or (char_length(btrim("lead_magnet_email_subject", E' \t\r\n')) > 0 and char_length("lead_magnet_email_subject") <= 200)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_email_subject_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_email_body_check", ADD CONSTRAINT "lists_lead_magnet_email_body_check" CHECK ("lead_magnet_email_body" is null or (char_length(btrim("lead_magnet_email_body", E' \t\r\n')) > 0 and char_length("lead_magnet_email_body") <= 5000)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_email_body_check";--> statement-breakpoint
ALTER TABLE "lists" DROP CONSTRAINT IF EXISTS "lists_lead_magnet_button_label_check", ADD CONSTRAINT "lists_lead_magnet_button_label_check" CHECK ("lead_magnet_button_label" is null or (char_length(btrim("lead_magnet_button_label", E' \t\r\n')) > 0 and char_length("lead_magnet_button_label") <= 80)) NOT VALID;--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_lead_magnet_button_label_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_snooze_presets_days_check", ADD CONSTRAINT "organizations_snooze_presets_days_check" CHECK (cardinality("snooze_presets_days") between 1 and 5 and array_position("snooze_presets_days", null) is null and "snooze_presets_days" <@ array[7, 14, 30, 60, 90]::integer[]) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_snooze_presets_days_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_pages_domain_lowercase_check", ADD CONSTRAINT "organizations_public_pages_domain_lowercase_check" CHECK ("public_pages_domain" is null or "public_pages_domain" = lower("public_pages_domain")) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_pages_domain_lowercase_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_pages_domain_verified_check", ADD CONSTRAINT "organizations_public_pages_domain_verified_check" CHECK ("public_pages_domain_verified_at" is null or "public_pages_domain" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_pages_domain_verified_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_pages_domain_last_check_check", ADD CONSTRAINT "organizations_public_pages_domain_last_check_check" CHECK ("public_pages_domain_last_check" is null or ("public_pages_domain" is not null and jsonb_typeof("public_pages_domain_last_check") = 'object')) NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_pages_domain_last_check_check";--> statement-breakpoint
ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "organizations_public_pages_domain_distinct_check", ADD CONSTRAINT "organizations_public_pages_domain_distinct_check" CHECK ("public_pages_domain" is null or "tracking_domain" is null or "public_pages_domain" <> "tracking_domain") NOT VALID;--> statement-breakpoint
ALTER TABLE "organizations" VALIDATE CONSTRAINT "organizations_public_pages_domain_distinct_check";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_ui_locale_check", ADD CONSTRAINT "users_ui_locale_check" CHECK ("ui_locale" is null or ("ui_locale" ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length("ui_locale") <= 35)) NOT VALID;--> statement-breakpoint
ALTER TABLE "users" VALIDATE CONSTRAINT "users_ui_locale_check";--> statement-breakpoint
ALTER TABLE "contact_engagement" DROP CONSTRAINT IF EXISTS "contact_engagement_non_negative_check", ADD CONSTRAINT "contact_engagement_non_negative_check" CHECK ("sent_count" >= 0 and "bounced_count" >= 0 and "complained_count" >= 0 and "unsubscribed_count" >= 0 and "opened_count" >= 0 and "clicked_count" >= 0 and "human_opened_count" >= 0 and "human_clicked_count" >= 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_engagement" VALIDATE CONSTRAINT "contact_engagement_non_negative_check";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_action_check", ADD CONSTRAINT "contact_consent_events_action_check" CHECK ("action" in ('subscribed', 'confirmed', 'reconfirmed', 'consent_expired', 'unsubscribed', 'opted_out', 'opt_out_lifted', 'tracking_consent_updated', 'consent_manager_linked', 'snoozed', 'snooze_resumed', 'frequency_updated', 'sunset_warned', 'sunset_tagged')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_action_check";--> statement-breakpoint
ALTER TABLE "contact_consent_events" DROP CONSTRAINT IF EXISTS "contact_consent_events_source_check", ADD CONSTRAINT "contact_consent_events_source_check" CHECK ("source" in ('signup-form', 'double-opt-in', 'reconfirm-link', 'import', 'member', 'preferences', 'unsubscribe-link', 'one-click', 'api', 'incoming-webhook', 'automation', 'consent-manager', 'system', 'link-trigger', 'sunset')) NOT VALID;--> statement-breakpoint
ALTER TABLE "contact_consent_events" VALIDATE CONSTRAINT "contact_consent_events_source_check";
