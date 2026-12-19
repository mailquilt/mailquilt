import { ContactEventPartitions } from "@repo/core";
import { sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { Database } from "./database.ts";

const PARTITION_LOCK_TIMEOUT = "5s";

/**
 * Makes and drops Contact Events' monthly partitions with the functions their
 * migration defines, bounding `lock_timeout` transaction-locally on both
 * operations so DDL never queues live traffic behind an `AccessExclusiveLock`.
 */
export const contactEventPartitionsLayer = (options?: {
  readonly lockTimeout?: string;
}) =>
  Layer.effect(
    ContactEventPartitions,
    Effect.gen(function* contactEventPartitions() {
      const db = yield* Database;
      const lockTimeout = options?.lockTimeout ?? PARTITION_LOCK_TIMEOUT;

      return {
        createAhead: (months) =>
          db
            .transaction(() =>
              Effect.gen(function* createPartitionsWithLockTimeout() {
                // WARNING: bound lock_timeout so attaching a new partition fails fast instead of queueing live traffic behind an AccessExclusiveLock on contact_events.
                yield* db.execute(
                  sql`select set_config('lock_timeout', ${lockTimeout}, true)`
                );

                yield* db.execute(
                  sql`select create_contact_event_partitions(${months})`
                );
              })
            )
            .pipe(Effect.orDie, Effect.asVoid),

        dropOlderThan: (months) =>
          db
            .transaction(() =>
              Effect.gen(function* dropPartitionsWithLockTimeout() {
                // WARNING: bound lock_timeout so dropping an old partition fails fast instead of queueing live traffic behind an AccessExclusiveLock on contact_events.
                yield* db.execute(
                  sql`select set_config('lock_timeout', ${lockTimeout}, true)`
                );

                const { rows } = yield* db.execute<{
                  readonly dropped: number;
                }>(
                  sql`select drop_contact_event_partitions(${months}) as dropped`
                );

                return rows[0]?.dropped ?? 0;
              })
            )
            .pipe(Effect.orDie),
      };
    })
  );

/** Makes and drops Contact Events' monthly partitions with the default 5s lock timeout. */
export const ContactEventPartitionsLive = contactEventPartitionsLayer();
