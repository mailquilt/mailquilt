import { Context, Effect } from "effect";

import { EventRetention } from "./event-retention.ts";

/** How many months ahead of this one delivery events always have a partition. */
export const PARTITION_MONTHS_AHEAD = 3;

/**
 * Port: the monthly partitions delivery events are written into. An event
 * for a month without one can't be written, so they're made ahead of time,
 * and expired ones are dropped whole once older than the retention window.
 */
export class DeliveryEventPartitions extends Context.Service<
  DeliveryEventPartitions,
  {
    /** Makes this month's partition and the next `months`', if missing. */
    readonly createAhead: (months: number) => Effect.Effect<void>;
    /** Drops monthly partitions older than `months` months before this month, returning how many dropped. */
    readonly dropOlderThan: (months: number) => Effect.Effect<number>;
  }
>()("@repo/core/DeliveryEventPartitions") {}

/**
 * Makes sure delivery events have partitions for this month and the next
 * three. Runs when the app starts so a fresh install has them before its
 * first send.
 */
export const createDeliveryEventPartitions = Effect.gen(
  function* createPartitions() {
    const partitions = yield* DeliveryEventPartitions;

    yield* partitions.createAhead(PARTITION_MONTHS_AHEAD);
  }
);

/**
 * Daily partition maintenance: creates partitions for this month and the
 * next three, then drops monthly partitions older than the configured
 * retention window (unless set to `"forever"`). Campaign totals and Contact
 * engagement summaries live in separate tables and survive the drop.
 */
export const maintainDeliveryEventPartitions = Effect.gen(
  function* maintainPartitions() {
    const partitions = yield* DeliveryEventPartitions;
    const { window } = yield* EventRetention;

    yield* partitions.createAhead(PARTITION_MONTHS_AHEAD);

    if (window === "forever") {
      return 0;
    }

    const dropped = yield* partitions.dropOlderThan(window);

    if (dropped > 0) {
      yield* Effect.logInfo(
        `Dropped ${dropped} delivery event partition${dropped === 1 ? "" : "s"} older than ${window} month${window === 1 ? "" : "s"}`
      );
    }

    return dropped;
  }
);
