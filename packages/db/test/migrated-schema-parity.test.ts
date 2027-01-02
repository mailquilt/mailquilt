import { assert, layer } from "@effect/vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import * as schema from "../src/schema.ts";
import { migratedPgLayer, PostgresLive } from "./postgres.ts";

const SharedMigratedSchema = migratedPgLayer.pipe(Layer.provide(PostgresLive));

layer(SharedMigratedSchema, { timeout: "2 minutes" })(
  "Migrated final schema parity",
  (test) => {
    test.effect(
      "creates every table, column, nullability constraint, valid index, and check constraint declared in schema.ts",
      () =>
        Effect.gen(function* verifyMigratedSchemaParity() {
          const sql = yield* SqlClient.SqlClient;

          const columnRows = yield* sql<{
            readonly column_name: string;
            readonly is_nullable: string;
            readonly table_name: string;
          }>`
            select table_name, column_name, is_nullable
            from information_schema.columns
            where table_schema = 'public'
          `;

          const indexRows = yield* sql<{
            readonly index_name: string;
            readonly table_name: string;
          }>`
            select
              tbl.relname as table_name,
              idx.relname as index_name
            from pg_index as i
            join pg_class as tbl on tbl.oid = i.indrelid
            join pg_class as idx on idx.oid = i.indexrelid
            join pg_namespace as ns on ns.oid = tbl.relnamespace
            where ns.nspname = 'public'
              and i.indisvalid
          `;

          const checkRows = yield* sql<{
            readonly conname: string;
            readonly table_name: string;
          }>`
            select
              tbl.relname as table_name,
              c.conname
            from pg_constraint as c
            join pg_class as tbl on tbl.oid = c.conrelid
            join pg_namespace as n on n.oid = c.connamespace
            where n.nspname = 'public'
              and c.contype = 'c'
              and c.convalidated
          `;

          const columnsByKey = new Map(
            columnRows.map((row) => [
              `${row.table_name}.${row.column_name}`,
              row.is_nullable,
            ])
          );

          const checks = new Set(
            checkRows.map((row) => `${row.table_name}.${row.conname}`)
          );

          const indexes = new Set(
            indexRows.map((row) => `${row.table_name}.${row.index_name}`)
          );

          const tables = Object.values(schema);

          const missingColumns: string[] = [];
          const nullabilityMismatches: string[] = [];
          const missingIndexes: string[] = [];
          const missingChecks: string[] = [];

          for (const table of tables) {
            const config = getTableConfig(table);

            const primaryKeyColumns = new Set(
              config.primaryKeys.flatMap((pk) =>
                pk.columns.map((column) => column.name)
              )
            );

            for (const column of config.columns) {
              const key = `${config.name}.${column.name}`;
              const actualNullable = columnsByKey.get(key);

              if (actualNullable === undefined) {
                missingColumns.push(key);
                continue;
              }

              const expectedNullable =
                column.notNull ||
                column.primary ||
                primaryKeyColumns.has(column.name)
                  ? "NO"
                  : "YES";

              if (actualNullable !== expectedNullable) {
                nullabilityMismatches.push(
                  `${key}: expected is_nullable=${expectedNullable}, got ${actualNullable}`
                );
              }
            }

            for (const idx of config.indexes) {
              if (idx.config.name !== undefined) {
                const key = `${config.name}.${idx.config.name}`;

                if (!indexes.has(key)) {
                  missingIndexes.push(key);
                }
              }
            }

            for (const checkConstraint of config.checks) {
              const key = `${config.name}.${checkConstraint.name}`;

              if (!checks.has(key)) {
                missingChecks.push(key);
              }
            }
          }

          assert.isAbove(tables.length, 0);
          assert.deepStrictEqual(missingColumns, []);
          assert.deepStrictEqual(nullabilityMismatches, []);
          assert.deepStrictEqual(missingIndexes, []);
          assert.deepStrictEqual(missingChecks, []);
        })
    );
  }
);
