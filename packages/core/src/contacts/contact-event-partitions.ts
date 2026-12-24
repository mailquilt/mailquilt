import { Context, Effect } from "effect";

import { PARTITION_MONTHS_AHEAD } from "../delivery/delivery-events.ts";
import { EventRetention } from "../delivery/event-retention.ts";

/**
 * Port: the monthly partitions Contact Events are written into. An Event for
 * a month without one can't be written, so partitions are created ahead of
 * time and expired ones are dropped whole once older than `EVENT_RETENTION_MONTHS`.
 */
export class ContactEventPartitions extends Context.Service<
  ContactEventPartitions,
  {
    /** Makes this month's partition and the next `months`', if missing. */
    readonly createAhead: (months: number) => Effect.Effect<void>;
    /** Drops monthly partitions older than `months` months before this month, returning how many dropped. */
    readonly dropOlderThan: (months: number) => Effect.Effect<number>;
  }
>()("@repo/core/ContactEventPartitions") {}

/**
 * Makes sure Contact Events have partitions for this month and the next three.
 * Runs when the app starts so a fresh install has them before its first Event.
 */
export const createContactEventPartitions = Effect.gen(
  function* createPartitions() {
    const partitions = yield* ContactEventPartitions;

    yield* partitions.createAhead(PARTITION_MONTHS_AHEAD);
  }
);

/**
 * Daily partition maintenance for `contact_events`: creates partitions for
 * this month and the next three, then drops monthly partitions older than the
 * configured `EVENT_RETENTION_MONTHS` window (unless set to `"forever"`).
 */
export const maintainContactEventPartitions = Effect.gen(
  function* maintainPartitions() {
    const partitions = yield* ContactEventPartitions;
    const { window } = yield* EventRetention;

    yield* partitions.createAhead(PARTITION_MONTHS_AHEAD);

    if (window === "forever") {
      return 0;
    }

    const dropped = yield* partitions.dropOlderThan(window);

    if (dropped > 0) {
      yield* Effect.logInfo(
        `Dropped ${dropped} contact event partition${dropped === 1 ? "" : "s"} older than ${window} month${window === 1 ? "" : "s"}`
      );
    }

    return dropped;
  }
);
