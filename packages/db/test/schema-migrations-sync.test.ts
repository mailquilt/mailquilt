import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assert, describe, it } from "@effect/vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

import * as schema from "../src/schema.ts";
import {
  collectZeroDowntimeViolations,
  createMutableCatalog,
  recordStatementCatalog,
  splitTopLevel,
  STATEMENT_BREAKPOINT,
  stripSqlComments,
} from "./migration-guardrails.ts";
import type { MigrationCatalogContext } from "./migration-guardrails.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const FIRST_ZERO_DOWNTIME_MIGRATION =
  "20261224033203_postgres_performance_indexes_and_partition_guards";

const LAST_LEGACY_ZERO_DOWNTIME_MIGRATION =
  "20261225071353_confirmation_delivery_claims";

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

const buildSchemaSeedCatalog = () => {
  const indexTableByName = new Map<string, string>();

  for (const table of allSchemaTables) {
    const config = getTableConfig(table);

    for (const idx of config.indexes) {
      if (idx.config.name !== undefined) {
        indexTableByName.set(
          idx.config.name.toLowerCase(),
          config.name.toLowerCase()
        );
      }
    }
  }

  return indexTableByName;
};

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

  it("enforces zero-downtime rules on post-v0.7.0 migrations", () => {
    const catalog = createMutableCatalog({
      indexTableByName: buildSchemaSeedCatalog(),
      partitionedTables: new Set(),
    });

    const violations: string[] = [];
    let checkedPostRelease = 0;

    for (const entry of migrationEntries) {
      if (entry.name >= FIRST_ZERO_DOWNTIME_MIGRATION) {
        checkedPostRelease += 1;

        violations.push(
          ...collectZeroDowntimeViolations(entry.name, entry.sql, {
            context: catalog,
            strict: entry.name > LAST_LEGACY_ZERO_DOWNTIME_MIGRATION,
          })
        );
      }

      for (const segment of entry.sql.split(STATEMENT_BREAKPOINT)) {
        for (const statement of splitTopLevel(stripSqlComments(segment), ";")) {
          recordStatementCatalog(statement, catalog);
        }
      }
    }

    assert.isAbove(checkedPostRelease, 0);
    assert.deepStrictEqual(violations, []);
  });
});

describe("strict migration guardrails for future migrations", () => {
  const sampleContext: MigrationCatalogContext = {
    indexTableByName: new Map([
      ["contacts_email_idx", "contacts"],
      ["delivery_events_old_idx", "delivery_events"],
    ]),
    partitionedTables: new Set(["delivery_events"]),
  };

  it("rejects locking ALTER TABLE, inline column constraints, UNIQUE without USING INDEX, and DROP INDEX on existing tables", () => {
    const badSql = [
      'ALTER TABLE "contacts" ADD CONSTRAINT "contacts_status_check" CHECK ("status" <> \'\');',
      'ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");',
      'ALTER TABLE "contacts" ADD CONSTRAINT "contacts_ext_key" UNIQUE ("email");',
      'ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "ref_id" text REFERENCES "organizations"("id");',
      'ALTER TABLE "contacts" ALTER COLUMN "email" SET NOT NULL;',
      'ALTER TABLE "contacts" ALTER COLUMN "email" TYPE varchar(255);',
      'DROP INDEX IF EXISTS "contacts_email_idx";',
    ].join("\n--> statement-breakpoint\n");

    const violations = collectZeroDowntimeViolations(
      "20261226000000_bad",
      badSql,
      { context: sampleContext, strict: true }
    );

    assert.strictEqual(violations.length, 7);
    assert.isTrue(violations.some((v) => v.includes("contacts_status_check")));
    assert.isTrue(violations.some((v) => v.includes("contacts_org_fkey")));
    assert.isTrue(violations.some((v) => v.includes("USING INDEX")));
    assert.isTrue(
      violations.some((v) => v.includes("inline CHECK or REFERENCES"))
    );
    assert.isTrue(violations.some((v) => v.includes("SET NOT NULL")));
    assert.isTrue(violations.some((v) => v.includes("TYPE")));
    assert.isTrue(violations.some((v) => v.includes("contacts_email_idx")));
  });

  it("allows safe zero-downtime patterns including validated SET NOT NULL, UNIQUE USING INDEX, partitioned DROP INDEX, and new-table constraints", () => {
    const safeNoTxSql = [
      "-- mailquilt:no-transaction",
      'ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "notes" text DEFAULT \'-- footer\';',
      'ALTER TABLE "contacts" DROP CONSTRAINT IF EXISTS "contacts_notes_not_null", ADD CONSTRAINT "contacts_notes_not_null" CHECK ("notes" IS NOT NULL) NOT VALID;',
      'ALTER TABLE "contacts" VALIDATE CONSTRAINT "contacts_notes_not_null";',
      'ALTER TABLE "contacts" ALTER COLUMN "notes" SET NOT NULL;',
      'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "contacts_notes_uidx" ON "contacts" ("notes");',
      'ALTER TABLE "contacts" DROP CONSTRAINT IF EXISTS "contacts_notes_key", ADD CONSTRAINT "contacts_notes_key" UNIQUE USING INDEX "contacts_notes_uidx";',
      'DROP INDEX CONCURRENTLY IF EXISTS "contacts_email_idx";',
      'DROP INDEX IF EXISTS "delivery_events_old_idx";',
      'ALTER INDEX IF EXISTS "contacts_notes_uidx" RENAME TO "contacts_notes_v2_uidx";',
    ].join("\n--> statement-breakpoint\n");

    assert.deepStrictEqual(
      collectZeroDowntimeViolations("20261226000001_safe_no_tx", safeNoTxSql, {
        context: sampleContext,
        strict: true,
      }),
      []
    );

    const safeNewTableSql = [
      'CREATE TABLE "new_claims" ("id" text PRIMARY KEY, "organization_id" text NOT NULL);',
      'CREATE INDEX "new_claims_org_idx" ON "new_claims" ("organization_id");',
      'ALTER TABLE "new_claims" ADD CONSTRAINT "new_claims_organization_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");',
    ].join("\n--> statement-breakpoint\n");

    assert.deepStrictEqual(
      collectZeroDowntimeViolations(
        "20261226000002_new_table",
        safeNewTableSql,
        { context: sampleContext, strict: true }
      ),
      []
    );
  });

  it("requires idempotent IF [NOT] EXISTS guards, proper DROP/ADD order, and statement breakpoints inside -- mailquilt:no-transaction migrations", () => {
    const nonIdempotentSql = [
      "-- mailquilt:no-transaction",
      'CREATE TABLE "scratch" ("id" text PRIMARY KEY);',
      'ALTER TABLE "contacts" ADD COLUMN "notes" text;',
      'ALTER TABLE "contacts" DROP "legacy";',
      'ALTER TABLE "contacts" DROP CONSTRAINT "contacts_old_check";',
      'ALTER TABLE "contacts" ADD CONSTRAINT "contacts_rev_check" CHECK ("id" <> \'\') NOT VALID, DROP CONSTRAINT IF EXISTS "contacts_rev_check";',
      'CREATE INDEX CONCURRENTLY "contacts_notes_idx" ON "contacts" ("notes");',
      'DROP INDEX CONCURRENTLY "contacts_email_idx";',
      'ALTER INDEX "contacts_notes_idx" RENAME TO "contacts_notes_v2_idx";',
    ].join("\n--> statement-breakpoint\n");

    const violations = collectZeroDowntimeViolations(
      "20261226000003_non_idempotent",
      nonIdempotentSql,
      { context: sampleContext, strict: true }
    );

    assert.strictEqual(violations.length, 8);

    const missingBreakpointSql = [
      "-- mailquilt:no-transaction",
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "a_idx" ON "contacts" ("id");',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "b_idx" ON "contacts" ("email");',
    ].join("\n");

    const breakpointViolations = collectZeroDowntimeViolations(
      "20261226000004_missing_breakpoint",
      missingBreakpointSql,
      { context: sampleContext, strict: true }
    );

    assert.strictEqual(breakpointViolations.length, 1);
    assert.include(breakpointViolations[0] ?? "", STATEMENT_BREAKPOINT);
  });

  it("preserves string literals containing comment markers and rejects Drizzle-hashed FK names", () => {
    const stringCommentSql = [
      'ALTER TABLE "lists" ADD COLUMN IF NOT EXISTS "sig" text DEFAULT \'-- footer\' NOT NULL;',
      'ALTER TABLE "contacts" ALTER COLUMN "email" SET NOT NULL;',
    ].join("\n");

    const stringViolations = collectZeroDowntimeViolations(
      "20261226000005_string_comment",
      stringCommentSql,
      { context: sampleContext, strict: true }
    );

    assert.strictEqual(stringViolations.length, 1);
    assert.include(stringViolations[0] ?? "", "SET NOT NULL");

    const hashedSql = [
      'CREATE TABLE "long_table_name" ("id" text PRIMARY KEY, "organization_id" text NOT NULL);',
      'ALTER TABLE "long_table_name" ADD CONSTRAINT "long_table_name_cZsHjryR1UHX_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");',
    ].join("\n--> statement-breakpoint\n");

    const hashedViolations = collectZeroDowntimeViolations(
      "20261226000006_hashed_fk",
      hashedSql,
      { context: sampleContext, strict: true }
    );

    assert.strictEqual(hashedViolations.length, 1);
    assert.include(
      hashedViolations[0] ?? "",
      "long_table_name_cZsHjryR1UHX_fkey"
    );

    const dropLegacyHashedSql = [
      "-- mailquilt:no-transaction",
      'ALTER TABLE "confirmation_delivery_claims" DROP CONSTRAINT IF EXISTS "confirmation_delivery_claims_cZsHjryR1UHX_fkey";',
    ].join("\n--> statement-breakpoint\n");

    assert.deepStrictEqual(
      collectZeroDowntimeViolations(
        "20261226000007_drop_legacy_hashed_fk",
        dropLegacyHashedSql,
        { context: sampleContext, strict: true }
      ),
      []
    );
  });
});
