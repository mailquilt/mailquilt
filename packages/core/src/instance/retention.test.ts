import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import {
  EventRetention,
  eventRetentionCutoff,
} from "../delivery/event-retention.ts";
import {
  OPERATIONAL_RETENTION_FIXED_DAYS,
  OperationalRetention,
  pruneOperationalRetention,
} from "./retention.ts";
import type {
  OperationalRetentionPruneInput,
  OperationalRetentionPruneResult,
} from "./retention.ts";

const EMPTY_RESULT: OperationalRetentionPruneResult = {
  automationDeliveries: 0,
  automationRunSteps: 0,
  billingWebhookEvents: 0,
  campaignRecipientLinkClicks: 0,
  confirmationDeliveries: 0,
  contactImportSkippedRows: 0,
  reachedLimit: false,
  sessions: 0,
  transactionalMessages: 0,
  verifications: 0,
};

describe(pruneOperationalRetention, () => {
  it.effect(
    "passes null eventRetentionCutoff on forever retention while still pruning 90-day fixed-TTL tables",
    () =>
      Effect.gen(function* testForeverRetention() {
        const now = DateTime.makeUnsafe("2026-12-24T03:00:00.000Z");

        yield* TestClock.setTime(DateTime.toEpochMillis(now));

        const seen: OperationalRetentionPruneInput[] = [];

        const retentionLayer = Layer.succeed(OperationalRetention, {
          prune: (input) =>
            Effect.sync(() => {
              seen.push(input);

              return EMPTY_RESULT;
            }),
        });

        yield* pruneOperationalRetention({
          chunkSize: 1000,
          maxChunksPerTable: 50,
        }).pipe(
          Effect.provide(retentionLayer),
          Effect.provide(Layer.succeed(EventRetention, { window: "forever" }))
        );

        assert.lengthOf(seen, 1);

        const [input] = seen;

        assert.isDefined(input);

        if (input !== undefined) {
          assert.isNull(input.eventRetentionCutoff);
          assert.strictEqual(
            DateTime.formatIso(input.fixedRetentionCutoff),
            DateTime.formatIso(
              DateTime.subtract(now, {
                days: OPERATIONAL_RETENTION_FIXED_DAYS,
              })
            )
          );
          assert.strictEqual(
            DateTime.formatIso(input.now),
            DateTime.formatIso(now)
          );
          assert.strictEqual(input.chunkSize, 1000);
          assert.strictEqual(input.maxChunksPerTable, 50);
        }
      })
  );

  it.effect(
    "passes both UTC start-of-month eventRetentionCutoff and 90-day fixedRetentionCutoff for finite windows",
    () =>
      Effect.gen(function* testFiniteRetention() {
        const now = DateTime.makeUnsafe("2026-12-24T03:00:00.000Z");

        yield* TestClock.setTime(DateTime.toEpochMillis(now));

        const seen: OperationalRetentionPruneInput[] = [];

        const retentionLayer = Layer.succeed(OperationalRetention, {
          prune: (input) =>
            Effect.sync(() => {
              seen.push(input);

              return EMPTY_RESULT;
            }),
        });

        yield* pruneOperationalRetention().pipe(
          Effect.provide(retentionLayer),
          Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
        );

        assert.lengthOf(seen, 1);

        const [input] = seen;

        assert.isDefined(input);

        if (input !== undefined) {
          assert.isNotNull(input.eventRetentionCutoff);

          if (input.eventRetentionCutoff !== null) {
            assert.strictEqual(
              DateTime.formatIso(input.eventRetentionCutoff),
              DateTime.formatIso(eventRetentionCutoff(now, 13))
            );
          }

          assert.strictEqual(
            DateTime.formatIso(input.fixedRetentionCutoff),
            DateTime.formatIso(
              DateTime.subtract(now, {
                days: OPERATIONAL_RETENTION_FIXED_DAYS,
              })
            )
          );
        }
      })
  );
});
