import { DeliveryEventPartitions } from "@repo/core";
import { sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { Database } from "./database.ts";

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
          .execute<{ readonly dropped: number }>(
            sql`select drop_delivery_event_partitions(${months}) as dropped`
          )
          .pipe(
            Effect.map(({ rows }) => rows[0]?.dropped ?? 0),
            Effect.orDie
          ),
    };
  })
);
