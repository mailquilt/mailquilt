import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Option } from "effect";

import {
  DeliveryEventPartitions,
  maintainDeliveryEventPartitions,
  PARTITION_MONTHS_AHEAD,
} from "./delivery-events.ts";
import {
  DEFAULT_EVENT_RETENTION_MONTHS,
  EventRetention,
  EventRetentionFromEnv,
  MAX_EVENT_RETENTION_MONTHS,
  MIN_EVENT_RETENTION_MONTHS,
  parseEventRetention,
} from "./event-retention.ts";

const readRetentionFrom = (env: Record<string, string>) =>
  Effect.gen(function* readRetention() {
    return yield* EventRetention;
  }).pipe(
    Effect.provide(EventRetentionFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("Event retention", () => {
  it.each([
    [undefined, DEFAULT_EVENT_RETENTION_MONTHS],
    ["   ", DEFAULT_EVENT_RETENTION_MONTHS],
    ["1", MIN_EVENT_RETENTION_MONTHS],
    [" 24 ", 24],
    ["1200", MAX_EVENT_RETENTION_MONTHS],
    [" Forever ", "forever"],
  ] as const)("parses %o as %o", (raw, expected) => {
    assert.deepStrictEqual(parseEventRetention(raw), Option.some(expected));
  });

  it.each(["0", "1201", "13m"])(
    "rejects invalid retention window %o",
    (raw) => {
      assert.isTrue(Option.isNone(parseEventRetention(raw)));
    }
  );

  it.effect(
    "creates partitions ahead and drops ones older than the retention window",
    () =>
      Effect.gen(function* finiteWindow() {
        const calls: string[] = [];

        const partitions = Layer.succeed(DeliveryEventPartitions, {
          createAhead: (months) =>
            Effect.sync(() => {
              calls.push(`create:${months}`);
            }),
          dropOlderThan: (months) =>
            Effect.sync(() => {
              calls.push(`drop:${months}`);

              return 2;
            }),
        });

        const dropped = yield* maintainDeliveryEventPartitions.pipe(
          Effect.provide(partitions),
          Effect.provide(Layer.succeed(EventRetention, { window: 6 }))
        );

        assert.strictEqual(dropped, 2);
        assert.deepStrictEqual(calls, [
          `create:${PARTITION_MONTHS_AHEAD}`,
          "drop:6",
        ]);
      })
  );

  it.effect(
    "creates partitions ahead without dropping any when retention is forever",
    () =>
      Effect.gen(function* foreverWindow() {
        const calls: string[] = [];

        const partitions = Layer.succeed(DeliveryEventPartitions, {
          createAhead: (months) =>
            Effect.sync(() => {
              calls.push(`create:${months}`);
            }),
          dropOlderThan: (months) =>
            Effect.sync(() => {
              calls.push(`drop:${months}`);

              return 1;
            }),
        });

        const dropped = yield* maintainDeliveryEventPartitions.pipe(
          Effect.provide(partitions),
          Effect.provide(Layer.succeed(EventRetention, { window: "forever" }))
        );

        assert.strictEqual(dropped, 0);
        assert.deepStrictEqual(calls, [`create:${PARTITION_MONTHS_AHEAD}`]);
      })
  );

  it.effect(
    "reads EVENT_RETENTION_MONTHS from the environment, defaulting to 13 and dying on an invalid value",
    () =>
      Effect.gen(function* fromEnv() {
        assert.strictEqual((yield* readRetentionFrom({})).window, 13);
        assert.strictEqual(
          (yield* readRetentionFrom({ EVENT_RETENTION_MONTHS: "forever" }))
            .window,
          "forever"
        );
        assert.strictEqual(
          (yield* readRetentionFrom({ EVENT_RETENTION_MONTHS: "18" })).window,
          18
        );

        const invalid = yield* readRetentionFrom({
          EVENT_RETENTION_MONTHS: "0",
        }).pipe(Effect.exit);

        assert.strictEqual(invalid._tag, "Failure");
      })
  );
});
