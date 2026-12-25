import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assert, describe, it } from "@effect/vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

import * as schema from "../src/schema.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const FIRST_ZERO_DOWNTIME_MIGRATION =
  "20261224033203_postgres_performance_indexes_and_partition_guards";

const NO_TRANSACTION_DIRECTIVE = "-- mailquilt:no-transaction";

const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

const LINE_COMMENT_RE = /--.*$/gmu;

const CREATE_TABLE_RE =
  /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<quoted>[a-z0-9_]+)"|(?<plain>[a-z0-9_]+))/giu;

const CREATE_INDEX_RE = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/iu;

const CREATE_INDEX_CONCURRENTLY_RE =
  /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/iu;

const CREATE_INDEX_TABLE_RE =
  /\bON\s+(?:ONLY\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<quoted>[a-z0-9_]+)"|(?<plain>[a-z0-9_]+))/iu;

const SET_UNLOGGED_RE = /\bSET\s+UNLOGGED\b/iu;

const INSERT_SELECT_RE = /\bINSERT\s+INTO\b[\s\S]*?\bSELECT\b/iu;

const LIMIT_RE = /\bLIMIT\b/iu;

const CONCURRENTLY_RE = /\bCONCURRENTLY\b/iu;

const VALIDATE_CONSTRAINT_RE = /\bVALIDATE\s+CONSTRAINT\b/iu;

const hasNoTransactionDirective = (firstSegment: string) => {
  for (const rawLine of firstSegment.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (line === "") {
      continue;
    }

    if (line === NO_TRANSACTION_DIRECTIVE) {
      return true;
    }

    if (!line.startsWith("--")) {
      return false;
    }
  }

  return false;
};

const stripLineComments = (sqlText: string) =>
  sqlText.replaceAll(LINE_COMMENT_RE, "");

const extractTableName = (
  groups: Record<string, string | undefined> | undefined
) => (groups?.quoted ?? groups?.plain ?? "").toLowerCase();

const collectSegmentViolations = (
  migrationName: string,
  cleaned: string,
  createdTables: Set<string>
) => {
  const violations: string[] = [];

  for (const match of cleaned.matchAll(CREATE_TABLE_RE)) {
    const tableName = extractTableName(match.groups);

    if (tableName !== "") {
      createdTables.add(tableName);
    }
  }

  if (SET_UNLOGGED_RE.test(cleaned)) {
    violations.push(`${migrationName}: forbids SET UNLOGGED`);
  }

  if (INSERT_SELECT_RE.test(cleaned) && !LIMIT_RE.test(cleaned)) {
    violations.push(`${migrationName}: forbids unbounded INSERT ... SELECT`);
  }

  if (
    CREATE_INDEX_RE.test(cleaned) &&
    !CREATE_INDEX_CONCURRENTLY_RE.test(cleaned)
  ) {
    const tableName = extractTableName(
      CREATE_INDEX_TABLE_RE.exec(cleaned)?.groups
    );

    if (!createdTables.has(tableName)) {
      violations.push(
        `${migrationName}: forbids non-concurrent CREATE INDEX on existing table "${tableName}"`
      );
    }
  }

  return violations;
};

const collectZeroDowntimeViolations = (
  migrationName: string,
  rawSql: string
) => {
  const violations: string[] = [];
  const segments = rawSql.split(STATEMENT_BREAKPOINT);
  const firstSegment = segments[0] ?? "";
  const noTransaction = hasNoTransactionDirective(firstSegment);
  const createdTables = new Set<string>();
  let usesConcurrently = false;
  let usesValidateConstraint = false;

  for (const segment of segments) {
    const cleaned = stripLineComments(segment);

    if (cleaned.trim() === "") {
      continue;
    }

    if (CONCURRENTLY_RE.test(cleaned)) {
      usesConcurrently = true;
    }

    if (VALIDATE_CONSTRAINT_RE.test(cleaned)) {
      usesValidateConstraint = true;
    }

    violations.push(
      ...collectSegmentViolations(migrationName, cleaned, createdTables)
    );
  }

  if (usesConcurrently && !noTransaction) {
    violations.push(
      `${migrationName}: CONCURRENTLY requires leading ${NO_TRANSACTION_DIRECTIVE}`
    );
  }

  if (usesValidateConstraint && !noTransaction) {
    violations.push(
      `${migrationName}: VALIDATE CONSTRAINT requires leading ${NO_TRANSACTION_DIRECTIVE}`
    );
  }

  return violations;
};

const allSchemaTables = Object.values(schema);

const migrationEntries = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted()
  .map((name) => ({
    name,
    sql: readFileSync(
      path.join(MIGRATIONS_DIR, name, "migration.sql"),
      "utf-8"
    ),
  }));

const allMigrationSql = migrationEntries.map((entry) => entry.sql).join("\n");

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
      "automation_run_steps_organization_id_step_id_run_id_idx",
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
      "confirmation_delivery_claims_created_at_idx",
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

  it("enforces zero-downtime rules on post-v0.7.0 migrations", () => {
    const postRelease = migrationEntries.filter(
      (entry) => entry.name >= FIRST_ZERO_DOWNTIME_MIGRATION
    );

    assert.isAbove(postRelease.length, 0);

    const violations: string[] = [];

    for (const entry of postRelease) {
      violations.push(...collectZeroDowntimeViolations(entry.name, entry.sql));
    }

    assert.deepStrictEqual(violations, []);
  });
});
