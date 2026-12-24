import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assert, describe, it } from "@effect/vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

import * as schema from "../src/schema.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const allSchemaTables = Object.values(schema);

const allMigrationSql = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted()
  .map((name) =>
    readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf-8")
  )
  .join("\n");

describe("schema and migrations sync", () => {
  it("declares every schema index in the SQL migrations", () => {
    const missing: string[] = [];

    for (const table of allSchemaTables) {
      const config = getTableConfig(table);

      for (const idx of config.indexes) {
        const { name } = idx.config;

        if (name !== undefined && !allMigrationSql.includes(`"${name}"`)) {
          missing.push(`${config.name}.${name}`);
        }
      }
    }

    assert.deepStrictEqual(missing, []);
  });

  it("declares every schema check constraint in the SQL migrations", () => {
    const missing: string[] = [];

    for (const table of allSchemaTables) {
      const config = getTableConfig(table);

      for (const checkConstraint of config.checks) {
        const { name } = checkConstraint;

        if (!allMigrationSql.includes(`"${name}"`)) {
          missing.push(`${config.name}.${name}`);
        }
      }
    }

    assert.deepStrictEqual(missing, []);
  });

  it("defines required unique, foreign-key, and filter indexes in schema.ts", () => {
    const declaredIndexes = new Set<string>();

    for (const table of allSchemaTables) {
      for (const idx of getTableConfig(table).indexes) {
        if (idx.config.name !== undefined) {
          declaredIndexes.add(idx.config.name);
        }
      }
    }

    const requiredIndexes = [
      "accounts_provider_id_account_id_key",
      "api_keys_created_by_user_id_idx",
      "automation_deliveries_organization_id_contact_id_idx",
      "automation_deliveries_organization_id_run_id_idx",
      "automation_deliveries_provider_message_id_idx",
      "automation_deliveries_soft_bounces_idx",
      "automation_run_steps_organization_id_run_id_idx",
      "automation_runs_org_active_idx",
      "automation_runs_org_automation_contact_status_idx",
      "automation_runs_org_automation_id_idx",
      "automation_runs_org_automation_status_wake_at_idx",
      "automation_runs_org_contact_id_idx",
      "automation_runs_org_version_id_idx",
      "automation_runs_terminal_completed_at_idx",
      "automation_step_counts_organization_id_automation_id_idx",
      "automation_versions_organization_id_automation_id_idx",
      "automations_organization_id_status_idx",
      "automations_provider_connection_idx",
      "automations_published_version_idx",
      "billing_accounts_owner_user_id_idx",
      "billing_accounts_provider_customer_id_key",
      "billing_accounts_provider_subscription_id_key",
      "billing_accounts_status_idx",
      "billing_usage_periods_account_period_idx",
      "billing_usage_periods_organization_id_idx",
      "billing_webhook_events_processed_at_idx",
      "campaign_lists_organization_id_list_id_idx",
      "campaign_recipients_org_campaign_batch_active_idx",
      "campaign_recipients_org_campaign_complained_idx",
      "campaign_recipients_org_campaign_failed_idx",
      "campaign_recipients_org_campaign_hard_bounced_idx",
      "campaign_recipients_org_campaign_sample_active_idx",
      "campaign_recipients_org_campaign_soft_bounced_idx",
      "campaign_recipients_organization_id_contact_id_idx",
      "campaign_recipients_soft_bounces_idx",
      "campaign_segments_organization_id_segment_id_idx",
      "campaigns_link_clicks_retention_idx",
      "campaigns_provider_connection_idx",
      "campaigns_terminal_retention_idx",
      "confirmation_deliveries_created_at_idx",
      "confirmation_deliveries_organization_id_contact_id_idx",
      "confirmation_deliveries_soft_bounces_idx",
      "contact_consent_events_organization_id_contact_id_idx",
      "contact_consent_events_organization_id_list_id_idx",
      "contact_engagement_org_last_clicked_at_idx",
      "contact_engagement_org_last_opened_at_idx",
      "contact_engagement_org_last_sent_at_idx",
      "contact_engagement_organization_id_contact_id_idx",
      "contact_event_idempotency_expires_at_idx",
      "contact_events_org_name_occurred_at_contact_id_idx",
      "contact_events_organization_id_contact_id_id_idx",
      "contact_events_organization_id_contact_id_name_occurred_at_idx",
      "contact_field_values_org_field_contact_idx",
      "contact_field_values_org_field_text_trgm_idx",
      "contact_tags_org_tag_contact_idx",
      "contact_tags_organization_id_contact_id_idx",
      "contact_imports_skipped_rows_retention_idx",
      "contact_imports_status_created_at_idx",
      "contact_imports_status_updated_at_idx",
      "contacts_org_address_flags_gin_idx",
      "contacts_org_email_trgm_idx",
      "contacts_org_id_flagged_idx",
      "delivery_events_org_automation_run_step_idx",
      "delivery_events_organization_id_campaign_id_contact_id_idx",
      "delivery_events_organization_id_contact_id_idx",
      "images_uploaded_by_user_id_idx",
      "incoming_webhook_samples_expires_at_idx",
      "incoming_webhook_samples_org_webhook_received_idx",
      "incoming_webhooks_organization_id_idx",
      "integrations_organization_id_kind_key",
      "invitations_invited_by_user_id_idx",
      "lists_confirmation_provider_connection_idx",
      "organizations_billing_account_created_id_idx",
      "organizations_tracking_domain_unique",
      "provider_connections_default_for_transactional_key",
      "security_events_actor_user_id_idx",
      "segments_organization_id_updated_at_id_idx",
      "sessions_expires_at_idx",
      "sns_messages_expires_at_org_message_idx",
      "subscriptions_organization_id_list_id_status_contact_id_idx",
      "suppressions_org_email_trgm_idx",
      "suppressions_org_reason_id_idx",
      "tags_organization_id_name_key",
      "transactional_messages_idempotency_expires_at_idx",
      "transactional_messages_idempotency_key",
      "transactional_messages_org_status_id_idx",
      "transactional_messages_org_subject_trgm_idx",
      "transactional_messages_org_template_id_idx",
      "transactional_messages_org_to_email_trgm_idx",
      "transactional_messages_organization_id_id_idx",
      "transactional_messages_provider_connection_idx",
      "transactional_messages_provider_message_id_idx",
      "transactional_messages_soft_bounces_idx",
      "transactional_messages_template_idx",
      "transactional_messages_terminal_retention_idx",
      "users_email_lower_idx",
      "verifications_expires_at_idx",
    ];

    for (const indexName of requiredIndexes) {
      assert.isTrue(
        declaredIndexes.has(indexName),
        `Expected index ${indexName} to be declared in schema.ts`
      );
    }
  });
});
