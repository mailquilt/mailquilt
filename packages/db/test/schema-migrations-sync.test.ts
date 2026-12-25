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
