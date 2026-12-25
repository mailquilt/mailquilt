import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { PARTITION_MONTHS_AHEAD } from "../delivery/delivery-events.ts";
import { EventRetention } from "../delivery/event-retention.ts";
import {
  ContactEventPartitions,
  maintainContactEventPartitions,
} from "./contact-event-partitions.ts";

describe("contact event partition maintenance", () => {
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
});
