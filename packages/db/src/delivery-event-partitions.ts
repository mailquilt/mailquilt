import { DeliveryEventPartitions } from "@repo/core";
import { sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { Database } from "./database.ts";

const PARTITION_DROP_LOCK_TIMEOUT = "5s";

/** Makes and drops delivery events' monthly partitions with the functions their migrations define. */
export const DeliveryEventPartitionsLive = Layer.effect(
  DeliveryEventPartitions,
  Effect.gen(function* deliveryEventPartitions() {
    const db = yield* Database;

    return {
      createAhead: (months) =>
        db
          .execute(sql`select create_delivery_event_partitions(${months})`)
          .pipe(Effect.orDie, Effect.asVoid),

      dropOlderThan: (months) =>
        db
          .transaction(() =>
            Effect.gen(function* dropPartitionsWithLockTimeout() {
              // WARNING: bound lock_timeout so dropping an old partition fails fast instead of queueing live traffic behind an AccessExclusiveLock on delivery_events.
              yield* db.execute(
                sql`select set_config('lock_timeout', ${PARTITION_DROP_LOCK_TIMEOUT}, true)`
              );

              const { rows } = yield* db.execute<{ readonly dropped: number }>(
                sql`select drop_delivery_event_partitions(${months}) as dropped`
              );

              return rows[0]?.dropped ?? 0;
            })
          )
          .pipe(Effect.orDie),
    };
  })
);
