import { sql } from "drizzle-orm";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { Database } from "../database.ts";

const PARTITION_LOCK_TIMEOUT = "5s";

const SAFE_PARTITION_NAME = /^(?:contact_events|delivery_events)_\d{4}_\d{2}$/u;

const quoteIdentifier = (identifier: string) =>
  `"${identifier.replaceAll('"', '""')}"`;

export interface MonthlyPartitionConfig {
  readonly advisoryLockKey: string;
  readonly createFunction:
    | "create_contact_event_partitions"
    | "create_delivery_event_partitions";
  readonly parentTable: "contact_events" | "delivery_events";
  readonly partitionPrefix: "contact_events_" | "delivery_events_";
}

interface ExpiredPartitionRow {
  readonly detach_pending: boolean;
  readonly is_attached: boolean;
  readonly schema_name: string;
  readonly table_name: string;
}

const isExpiredPartitionRow = (value: unknown): value is ExpiredPartitionRow =>
  typeof value === "object" &&
  value !== null &&
  "schema_name" in value &&
  typeof value.schema_name === "string" &&
  "table_name" in value &&
  typeof value.table_name === "string" &&
  "is_attached" in value &&
  typeof value.is_attached === "boolean" &&
  "detach_pending" in value &&
  typeof value.detach_pending === "boolean";

/**
 * Builds monthly partition maintenance (`createAhead` + non-blocking
 * `DETACH PARTITION ... CONCURRENTLY` + `DROP TABLE IF EXISTS`) for a ranged
 * monthly event table, bounding `lock_timeout` without leaking session state.
 */
export const makeMonthlyPartitionsService = (
  config: MonthlyPartitionConfig,
  options?: { readonly lockTimeout?: string }
) =>
  Effect.gen(function* monthlyPartitions() {
    const db = yield* Database;
    const sqlClient = yield* SqlClient.SqlClient;
    const lockTimeout = options?.lockTimeout ?? PARTITION_LOCK_TIMEOUT;
    const partitionRegex = `^${config.partitionPrefix}[0-9]{4}_[0-9]{2}$`;
    const suffixStart = config.partitionPrefix.length + 1;
    const quotedParent = quoteIdentifier(config.parentTable);

    const createStatement = (months: number) =>
      config.createFunction === "create_delivery_event_partitions"
        ? sql`select create_delivery_event_partitions(${months})`
        : sql`select create_contact_event_partitions(${months})`;

    return {
      createAhead: (months: number) =>
        db
          .transaction(() =>
            Effect.gen(function* createPartitionsWithLockTimeout() {
              // WARNING: bound lock_timeout so attaching a new partition fails fast instead of queueing live traffic behind an AccessExclusiveLock on the parent table.
              yield* db.execute(
                sql`select set_config('lock_timeout', ${lockTimeout}, true)`
              );

              yield* db.execute(createStatement(months));
            })
          )
          .pipe(Effect.orDie, Effect.asVoid),

      dropOlderThan: (months: number) =>
        Effect.gen(function* dropExpiredPartitions() {
          if (!Number.isInteger(months) || months < 1) {
            return yield* Effect.die(
              new Error("retention_months must be at least 1")
            );
          }

          return yield* Effect.scoped(
            Effect.gen(function* detachAndDropWithReservedConnection() {
              const connection = yield* sqlClient.reserve;

              return yield* Effect.acquireUseRelease(
                connection.execute(
                  "select pg_advisory_lock(hashtext($1))",
                  [config.advisoryLockKey],
                  undefined
                ),
                () =>
                  Effect.gen(function* runDetachAndDrop() {
                    // WARNING: DETACH PARTITION CONCURRENTLY cannot run inside a transaction block; set session lock_timeout on the reserved connection and reset it before releasing back to the pool.
                    yield* connection.execute(
                      "select set_config('lock_timeout', $1, false)",
                      [lockTimeout],
                      undefined
                    );

                    const rawRows = yield* connection.execute(
                      `select
                        n.nspname as schema_name,
                        c.relname as table_name,
                        (i.inhrelid is not null) as is_attached,
                        coalesce(i.inhdetachpending, false) as detach_pending
                      from pg_class as c
                      join pg_namespace as n on n.oid = c.relnamespace
                      left join pg_inherits as i
                        on i.inhrelid = c.oid
                        and i.inhparent = $1::regclass
                      where n.nspname = 'public'
                        and c.relkind = 'r'
                        and (i.inhrelid is not null or not c.relispartition)
                        and (
                          case
                            when c.relname ~ $2 then
                              to_date(substring(c.relname from $3) || '_01', 'YYYY_MM_DD')::timestamp
                                < date_trunc('month', now() at time zone 'UTC') - make_interval(months => $4)
                            else false
                          end
                        )
                      order by c.relname`,
                      [
                        `public.${config.parentTable}`,
                        partitionRegex,
                        suffixStart,
                        months,
                      ],
                      undefined
                    );

                    let dropped = 0;

                    for (const row of rawRows) {
                      if (!isExpiredPartitionRow(row)) {
                        continue;
                      }

                      if (
                        row.schema_name !== "public" ||
                        !row.table_name.startsWith(config.partitionPrefix) ||
                        !SAFE_PARTITION_NAME.test(row.table_name)
                      ) {
                        continue;
                      }

                      const qualifiedPartition = `${quoteIdentifier(row.schema_name)}.${quoteIdentifier(row.table_name)}`;

                      if (row.is_attached) {
                        const mode = row.detach_pending
                          ? "finalize"
                          : "concurrently";

                        yield* connection.executeUnprepared(
                          `alter table "public".${quotedParent} detach partition ${qualifiedPartition} ${mode}`,
                          [],
                          undefined
                        );
                      }

                      yield* connection.executeUnprepared(
                        `drop table if exists ${qualifiedPartition}`,
                        [],
                        undefined
                      );

                      dropped += 1;
                    }

                    return dropped;
                  }).pipe(
                    Effect.ensuring(
                      connection
                        .executeUnprepared("reset lock_timeout", [], undefined)
                        .pipe(Effect.ignore)
                    )
                  ),
                () =>
                  connection
                    .execute(
                      "select pg_advisory_unlock(hashtext($1))",
                      [config.advisoryLockKey],
                      undefined
                    )
                    .pipe(Effect.ignore)
              );
            })
          );
        }).pipe(Effect.orDie),
    };
  });
