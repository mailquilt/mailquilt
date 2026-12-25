import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { Connection } from "effect/sql/SqlConnection";

const PARTITION_LOCK_TIMEOUT = "5s";

const ADVISORY_LOCK_RETRY_MS = 50;

const SAFE_PARTITION_NAME = /^(?:contact_events|delivery_events)_\d{4}_\d{2}$/u;

const quoteIdentifier = (identifier: string) =>
  `"${identifier.replaceAll('"', '""')}"`;

const isAdvisoryLockRow = (
  value: unknown
): value is { readonly acquired: boolean } =>
  typeof value === "object" &&
  value !== null &&
  "acquired" in value &&
  typeof value.acquired === "boolean";

const sleepWallClock = (ms: number) =>
  Effect.callback<undefined>((resume) => {
    const timer = setTimeout(() => {
      resume(Effect.succeed(undefined));
    }, ms);

    return Effect.sync(() => {
      clearTimeout(timer);
    });
  });

const withPartitionAdvisoryLock = <A, E, R>(
  connection: Connection,
  advisoryLockKey: string,
  use: Effect.Effect<A, E, R>
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* pollAndRunUnderPartitionLock() {
      for (;;) {
        // WARNING: poll pg_try_advisory_lock interruptibly instead of blocking inside pg_advisory_lock or pg_advisory_xact_lock under lock_timeout, so waiting replicas never abort on lock_timeout during multi-second DETACH/DROP runs and exit promptly on SIGTERM.
        const rows = yield* connection.execute(
          "select pg_try_advisory_lock(hashtext($1)) as acquired",
          [advisoryLockKey],
          undefined
        );

        if (
          rows[0] !== undefined &&
          isAdvisoryLockRow(rows[0]) &&
          rows[0].acquired
        ) {
          return yield* Effect.ensuring(
            Effect.suspend(() => restore(use)),
            connection
              .execute(
                "select pg_advisory_unlock(hashtext($1))",
                [advisoryLockKey],
                undefined
              )
              .pipe(Effect.ignore)
          );
        }

        yield* restore(sleepWallClock(ADVISORY_LOCK_RETRY_MS));
      }
    })
  );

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
    const sqlClient = yield* SqlClient.SqlClient;
    const lockTimeout = options?.lockTimeout ?? PARTITION_LOCK_TIMEOUT;
    const partitionRegex = `^${config.partitionPrefix}[0-9]{4}_[0-9]{2}$`;
    const suffixStart = config.partitionPrefix.length + 1;
    const quotedParent = quoteIdentifier(config.parentTable);

    const createSql =
      config.createFunction === "create_delivery_event_partitions"
        ? "select create_delivery_event_partitions($1)"
        : "select create_contact_event_partitions($1)";

    return {
      createAhead: (months: number) =>
        Effect.scoped(
          Effect.gen(function* createPartitionsWithReservedConnection() {
            const connection = yield* sqlClient.reserve;

            return yield* withPartitionAdvisoryLock(
              connection,
              config.advisoryLockKey,
              Effect.gen(function* runCreatePartitions() {
                // WARNING: set lock_timeout only after acquiring the session advisory lock so a booting replica waiting on dropOlderThan never aborts with lock_timeout, while attaching a new partition still fails fast behind an AccessExclusiveLock on the parent table.
                yield* connection.execute(
                  "select set_config('lock_timeout', $1, false)",
                  [lockTimeout],
                  undefined
                );

                yield* connection.execute(createSql, [months], undefined);
              }).pipe(
                Effect.ensuring(
                  connection
                    .executeUnprepared("reset lock_timeout", [], undefined)
                    .pipe(Effect.ignore)
                )
              )
            );
          })
        ).pipe(Effect.orDie, Effect.asVoid),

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

              return yield* withPartitionAdvisoryLock(
                connection,
                config.advisoryLockKey,
                Effect.gen(function* runDetachAndDrop() {
                  // WARNING: DETACH PARTITION CONCURRENTLY cannot run inside a transaction block; clear statement_timeout and set session lock_timeout on the reserved connection, resetting both before releasing back to the pool.
                  yield* connection.executeUnprepared(
                    "set statement_timeout = 0",
                    [],
                    undefined
                  );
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
                    Effect.all(
                      [
                        connection
                          .executeUnprepared(
                            "reset lock_timeout",
                            [],
                            undefined
                          )
                          .pipe(Effect.ignore),
                        connection
                          .executeUnprepared(
                            "reset statement_timeout",
                            [],
                            undefined
                          )
                          .pipe(Effect.ignore),
                      ],
                      { discard: true }
                    )
                  )
                )
              );
            })
          );
        }).pipe(Effect.orDie),
    };
  });
