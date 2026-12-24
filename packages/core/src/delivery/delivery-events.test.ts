import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Layer,
  Logger,
  Option,
} from "effect";
import { TestClock } from "effect/testing";

import {
  Campaigns,
  pruneExpiredCampaignRecipients,
} from "../campaigns/campaigns.ts";
import {
  DeliveryEventPartitions,
  maintainDeliveryEventPartitions,
  PARTITION_MONTHS_AHEAD,
} from "./delivery-events.ts";
import {
  DEFAULT_EVENT_RETENTION_MONTHS,
  EventRetention,
  eventRetentionCutoff,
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

  it.each([
    ["2026-12-24T11:37:51Z", 13, "2025-11-01T00:00:00.000Z"],
    ["2026-03-31T23:59:59Z", 1, "2026-02-01T00:00:00.000Z"],
    ["2024-03-31T12:00:00Z", 1, "2024-02-01T00:00:00.000Z"],
    ["2026-01-15T00:00:00Z", 1, "2025-12-01T00:00:00.000Z"],
    ["2026-12-24T11:37:51Z", 1200, "1926-12-01T00:00:00.000Z"],
  ] as const)(
    "computes UTC start-of-month cutoff for %s minus %d months as %s",
    (nowIso, months, expectedIso) => {
      const cutoff = eventRetentionCutoff(DateTime.makeUnsafe(nowIso), months);

      assert.strictEqual(DateTime.formatIso(cutoff), expectedIso);
    }
  );

  it.effect(
    "skips pruning campaign_recipients completely when EVENT_RETENTION_MONTHS is forever",
    () =>
      Effect.gen(function* foreverCampaignRecipients() {
        let called = false;

        const campaigns = Layer.mock(Campaigns, {
          pruneExpiredRecipients: () =>
            Effect.sync(() => {
              called = true;

              return { deleted: 99, reachedLimit: false };
            }),
        });

        const deleted = yield* pruneExpiredCampaignRecipients.pipe(
          Effect.provide(campaigns),
          Effect.provide(Layer.succeed(EventRetention, { window: "forever" }))
        );

        assert.strictEqual(deleted, 0);
        assert.isFalse(called);
      })
  );

  it.effect(
    "prunes campaign_recipients with the exact UTC month cutoff and logs a warning when the per-run chunk cap is hit",
    () =>
      Effect.gen(function* finiteCampaignRecipients() {
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-24T03:00:00Z"))
        );

        const cutoffs: string[] = [];
        const logs: { readonly level: string; readonly message: string }[] = [];

        const loggerLayer = Logger.layer([
          Logger.make(({ logLevel, message }) => {
            logs.push({ level: logLevel, message: String(message) });
          }),
        ]);

        const campaignsNormal = Layer.mock(Campaigns, {
          pruneExpiredRecipients: (before) =>
            Effect.sync(() => {
              cutoffs.push(DateTime.formatIso(before));

              return { deleted: 42, reachedLimit: false };
            }),
        });

        const deletedNormal = yield* pruneExpiredCampaignRecipients.pipe(
          Effect.provide(campaignsNormal),
          Effect.provide(Layer.succeed(EventRetention, { window: 13 })),
          Effect.provide(loggerLayer)
        );

        assert.strictEqual(deletedNormal, 42);
        assert.deepStrictEqual(cutoffs, ["2025-11-01T00:00:00.000Z"]);
        assert.strictEqual(logs.length, 1);
        assert.strictEqual(logs[0]?.level, "Info");

        const campaignsCapped = Layer.mock(Campaigns, {
          pruneExpiredRecipients: (before) =>
            Effect.sync(() => {
              cutoffs.push(DateTime.formatIso(before));

              return { deleted: 1_000_000, reachedLimit: true };
            }),
        });

        const deletedCapped = yield* pruneExpiredCampaignRecipients.pipe(
          Effect.provide(campaignsCapped),
          Effect.provide(Layer.succeed(EventRetention, { window: 13 })),
          Effect.provide(loggerLayer)
        );

        assert.strictEqual(deletedCapped, 1_000_000);
        assert.strictEqual(logs.length, 2);
        assert.strictEqual(logs[1]?.level, "Warn");
        assert.include(logs[1]?.message ?? "", "chunk cap");
      })
  );
});
