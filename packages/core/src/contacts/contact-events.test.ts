import { assert, describe, it } from "@effect/vitest";
import type { DateTime } from "effect";
import { Effect, Layer } from "effect";

import { PARTITION_MONTHS_AHEAD } from "../delivery/delivery-events.ts";
import { EventRetention } from "../delivery/event-retention.ts";
import {
  ContactEventPartitions,
  createContactEventPartitions,
  maintainContactEventPartitions,
} from "./contact-event-partitions.ts";
import {
  ContactEvents,
  pruneExpiredContactEventIdempotencyKeys,
} from "./contact-events.ts";

describe("contact event partition maintenance and idempotency pruning", () => {
  it.effect(
    "creates partitions ahead on boot and drops partitions older than a finite retention window during daily maintenance",
    () =>
      Effect.gen(function* finiteRetention() {
        const calls: string[] = [];

        const partitions = Layer.succeed(ContactEventPartitions, {
          createAhead: (months) =>
            Effect.sync(() => {
              calls.push(`createAhead:${months}`);
            }),
          dropOlderThan: (months) =>
            Effect.sync(() => {
              calls.push(`dropOlderThan:${months}`);

              return 2;
            }),
        });

        yield* createContactEventPartitions.pipe(Effect.provide(partitions));

        const dropped = yield* maintainContactEventPartitions.pipe(
          Effect.provide(partitions),
          Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
        );

        assert.strictEqual(dropped, 2);
        assert.deepStrictEqual(calls, [
          `createAhead:${PARTITION_MONTHS_AHEAD}`,
          `createAhead:${PARTITION_MONTHS_AHEAD}`,
          "dropOlderThan:13",
        ]);
      })
  );

  it.effect(
    "skips dropping contact event partitions when retention is set to forever",
    () =>
      Effect.gen(function* foreverRetention() {
        const calls: string[] = [];

        const partitions = Layer.succeed(ContactEventPartitions, {
          createAhead: (months) =>
            Effect.sync(() => {
              calls.push(`createAhead:${months}`);
            }),
          dropOlderThan: (months) =>
            Effect.sync(() => {
              calls.push(`dropOlderThan:${months}`);

              return 99;
            }),
        });

        const dropped = yield* maintainContactEventPartitions.pipe(
          Effect.provide(partitions),
          Effect.provide(Layer.succeed(EventRetention, { window: "forever" }))
        );

        assert.strictEqual(dropped, 0);
        assert.deepStrictEqual(calls, [
          `createAhead:${PARTITION_MONTHS_AHEAD}`,
        ]);
      })
  );

  it.effect("prunes expired idempotency keys using the current clock", () =>
    Effect.gen(function* pruneKeys() {
      const seenCutoffs: DateTime.Utc[] = [];

      const events = Layer.mock(ContactEvents, {
        pruneExpiredIdempotencyKeys: (now) =>
          Effect.sync(() => {
            seenCutoffs.push(now);

            return 7;
          }),
      });

      const pruned = yield* pruneExpiredContactEventIdempotencyKeys.pipe(
        Effect.provide(events)
      );

      assert.strictEqual(pruned, 7);
      assert.strictEqual(seenCutoffs.length, 1);
    })
  );
});
