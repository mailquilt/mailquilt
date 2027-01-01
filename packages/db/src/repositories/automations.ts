import { Automations, CredentialCipher } from "@repo/core";
import type { Duration } from "effect";
import { Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { makeCrudMethods } from "./automations/crud-methods.ts";
import type { CachedAutomationVersion } from "./automations/run-lifecycle.ts";
import { makeRunLifecycleMethods } from "./automations/run-lifecycle.ts";
import { makeSendMethods } from "./automations/send-methods.ts";
import { makeSimulateMethod } from "./automations/simulation.ts";
import {
  DEFAULT_STEP_COUNT_FLUSH_INTERVAL,
  makeStepCountManager,
} from "./automations/step-counts.ts";
import { makeV2StepMethods } from "./automations/v2-steps.ts";

/**
 * Builds the Core Automations Postgres repository, scoped to
 * `CurrentOrganization` (ADR 0007, ADR 0026). When `coalesceStepCounts` is
 * enabled, hot-row `automation_step_counts` increments are coalesced in memory
 * and flushed every 500ms (and on shutdown) in deterministic ascending PK order.
 */
export const makeAutomationsLive = (config?: {
  readonly coalesceStepCounts?: boolean | undefined;
  readonly flushInterval?: Duration.Duration | undefined;
}) => {
  const coalesceStepCounts = config?.coalesceStepCounts ?? false;

  const flushInterval =
    config?.flushInterval ?? DEFAULT_STEP_COUNT_FLUSH_INTERVAL;

  return Layer.effect(
    Automations,
    Effect.gen(function* automationsRepository() {
      const db = yield* Database;
      const cipher = yield* CredentialCipher;
      const random = yield* SecureRandom.SecureRandom;

      const withRandom = Effect.provideService(
        SecureRandom.SecureRandom,
        random
      );

      // WARNING: published `automation_versions` rows are immutable (ADR 0026), so caching their decoded `(trigger, steps)` avoids repeating Effect Schema decoding on every step of every Run.
      const decodedVersions = new Map<string, CachedAutomationVersion>();

      const {
        applyStepCountDelta,
        flushPendingStepCounts,
        pendingStepCounts,
        withCommittedStepCounts,
      } = yield* makeStepCountManager(db, {
        coalesceStepCounts,
        flushInterval,
      });

      return {
        ...makeCrudMethods({
          applyStepCountDelta,
          coalesceStepCounts,
          db,
          flushPendingStepCounts,
          pendingStepCounts,
          withCommittedStepCounts,
          withRandom,
        }),
        simulate: makeSimulateMethod(db, cipher),
        ...makeRunLifecycleMethods({
          applyStepCountDelta,
          db,
          decodedVersions,
          withCommittedStepCounts,
          withRandom,
        }),
        ...makeV2StepMethods({
          applyStepCountDelta,
          cipher,
          db,
          withCommittedStepCounts,
          withRandom,
        }),
        ...makeSendMethods({
          applyStepCountDelta,
          cipher,
          coalesceStepCounts,
          db,
          random,
          withCommittedStepCounts,
        }),
        flushStepCounts: flushPendingStepCounts,
      };
    })
  );
};

/** Core Automations in Postgres with immediate `automation_step_counts` writes (used in tests). */
export const AutomationsLive = makeAutomationsLive({
  coalesceStepCounts: false,
});

/** Core Automations in Postgres with 500ms coalesced `automation_step_counts` writes and clean shutdown flush. */
export const AutomationsBatchedLive = makeAutomationsLive({
  coalesceStepCounts: true,
});
