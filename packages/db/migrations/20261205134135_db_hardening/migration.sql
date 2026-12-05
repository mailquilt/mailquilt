-- Hand-edited after drizzle-kit generate: backfills contact_imports.staged_at,
-- validates previously NOT VALID constraints, switches ensure_organization_has_owner()
-- to FOR NO KEY UPDATE with a pinned search_path, pins search_path on partition
-- maintenance functions, and sets idle_in_transaction_session_timeout on the role.
DROP INDEX "subscriptions_list_id_id_idx";--> statement-breakpoint
DROP INDEX "delivery_events_campaign_id_idx";--> statement-breakpoint
ALTER TABLE "contact_imports" ADD COLUMN "staged_at" timestamp with time zone;--> statement-breakpoint
UPDATE "contact_imports" SET "staged_at" = "created_at" WHERE "staged_at" IS NULL;--> statement-breakpoint
DROP INDEX "lists_signup_form_slug_key";--> statement-breakpoint
CREATE UNIQUE INDEX "lists_signup_form_slug_key" ON "lists" (lower("signup_form_slug")) WHERE "signup_form_enabled" and "signup_form_slug" is not null;--> statement-breakpoint
CREATE INDEX "contact_imports_status_created_at_idx" ON "contact_imports" ("status","created_at");--> statement-breakpoint
CREATE INDEX "contact_imports_status_updated_at_idx" ON "contact_imports" ("status","updated_at");--> statement-breakpoint
ALTER TABLE "campaign_lists" DROP CONSTRAINT "campaign_lists_list_fkey", ADD CONSTRAINT "campaign_lists_list_fkey" FOREIGN KEY ("organization_id","list_id") REFERENCES "lists"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_batch_check" CHECK ("batch" >= 0);--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_recipients_counts_check" CHECK ("recipients_total" >= 0 and "recipients_sent" >= 0 and "recipients_failed" >= 0 and "recipients_sent" + "recipients_failed" <= "recipients_total");--> statement-breakpoint
ALTER TABLE "contact_fields" ADD CONSTRAINT "contact_fields_key_lowercase_check" CHECK ("key" = lower("key"));--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_started_pair_check" CHECK (("mapping" is null) = ("started_at" is null));--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_signup_form_slug_lowercase_check" CHECK ("signup_form_slug" is null or "signup_form_slug" = lower("signup_form_slug"));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_tracking_domain_lowercase_check" CHECK ("tracking_domain" is null or "tracking_domain" = lower("tracking_domain"));--> statement-breakpoint
ALTER TABLE "rate_limits" ADD CONSTRAINT "rate_limits_count_check" CHECK ("count" >= 0);--> statement-breakpoint
ALTER TABLE "sending_domains" ADD CONSTRAINT "sending_domains_domain_lowercase_check" CHECK ("domain" = lower("domain"));--> statement-breakpoint
ALTER TABLE "sending_domains" ADD CONSTRAINT "sending_domains_return_path_lowercase_check" CHECK ("return_path" is null or "return_path" = lower("return_path"));--> statement-breakpoint
ALTER TABLE "delivery_events" VALIDATE CONSTRAINT "delivery_events_kind_check";--> statement-breakpoint
ALTER TABLE "campaign_totals" VALIDATE CONSTRAINT "campaign_totals_non_negative_check";--> statement-breakpoint
ALTER TABLE "security_events" VALIDATE CONSTRAINT "security_events_kind_check";--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_signup_form_slug_required_check";--> statement-breakpoint
ALTER TABLE "lists" VALIDATE CONSTRAINT "lists_confirmation_provider_connection_fkey";--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_consent_source_check";--> statement-breakpoint
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_consent_pair_check";--> statement-breakpoint
CREATE OR REPLACE FUNCTION ensure_organization_has_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
	IF TG_OP = 'UPDATE'
		AND NEW.role = 'owner'
		AND NEW.organization_id = OLD.organization_id
	THEN
		RETURN NULL;
	END IF;

	PERFORM 1
	FROM organizations
	WHERE id = OLD.organization_id
	FOR NO KEY UPDATE;

	IF NOT FOUND THEN
		RETURN NULL;
	END IF;

	IF NOT EXISTS (
		SELECT 1
		FROM members
		WHERE organization_id = OLD.organization_id
			AND role = 'owner'
	) THEN
		RAISE EXCEPTION 'Organization % must keep at least one owner', OLD.organization_id
			USING ERRCODE = 'check_violation',
				CONSTRAINT = 'members_last_owner_required';
	END IF;

	RETURN NULL;
END;
$$;--> statement-breakpoint
ALTER FUNCTION "create_delivery_event_partitions"(integer) SET search_path = public, pg_catalog;--> statement-breakpoint
ALTER FUNCTION "drop_delivery_event_partitions"(integer) SET search_path = public, pg_catalog;--> statement-breakpoint
DO $$
BEGIN
	EXECUTE format(
		'ALTER ROLE %I IN DATABASE %I SET idle_in_transaction_session_timeout = %L',
		current_user,
		current_database(),
		'30s'
	);
END
$$;
