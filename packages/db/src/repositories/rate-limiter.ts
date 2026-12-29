import { RateLimiter } from "@repo/core";
import type { RateLimitDecision } from "@repo/core";
import { eq, inArray, lte, sql } from "drizzle-orm";
import { Clock, Deferred, Duration, Effect, Exit, Layer } from "effect";

import { Database } from "../database.ts";
import { rateLimits } from "../schema.ts";

const EXPIRED_ROWS_DELETED_PER_SWEEP = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

const MAX_IN_FLIGHT_BUCKETS = 10_000;

const MAX_PENDING_WAITERS_PER_BUCKET = 4096;

const MAX_COALESCED_BATCH_SIZE = 512;

interface PendingRateLimitWaiter {
  cancelled: boolean;
  readonly deferred: Deferred.Deferred<RateLimitDecision>;
  readonly max: number;
}

interface KeyBatchState {
  queue: PendingRateLimitWaiter[];
}

interface UpsertBatchResult {
  readonly count: number;
  readonly remainingMs: number;
  readonly resetSeconds: number;
}

const buildRateLimitDecision = (
  myCount: number,
  max: number,
  remainingMs: number,
  resetSeconds: number
) => {
  const decision: RateLimitDecision =
    myCount <= max
      ? {
          allowed: true,
          limit: max,
          remaining: Math.max(0, max - myCount),
          resetSeconds,
        }
      : {
          allowed: false,
          limit: max,
          remaining: 0,
          resetSeconds,
          retryAfter: Duration.millis(remainingMs),
        };

  return decision;
};

const takeNextBatch = (state: KeyBatchState) => {
  const batch: PendingRateLimitWaiter[] = [];
  let index = 0;

  while (
    index < state.queue.length &&
    batch.length < MAX_COALESCED_BATCH_SIZE
  ) {
    const waiter = state.queue[index];

    index += 1;

    if (waiter !== undefined && !waiter.cancelled) {
      batch.push(waiter);
    }
  }

  state.queue = index < state.queue.length ? state.queue.slice(index) : [];

  return batch;
};

const completeBatchWaiters = (
  batch: readonly PendingRateLimitWaiter[],
  exit: Exit.Exit<UpsertBatchResult>,
  delta: number
) => {
  if (Exit.isFailure(exit)) {
    const failedExit = Exit.failCause(exit.cause);

    for (const waiter of batch) {
      Deferred.doneUnsafe(waiter.deferred, failedExit);
    }

    return;
  }

  const { count, remainingMs, resetSeconds } = exit.value;
  const base = count - delta;

  for (let index = 0; index < batch.length; index += 1) {
    const waiter = batch[index];

    if (waiter === undefined) {
      continue;
    }

    const decision = buildRateLimitDecision(
      base + index + 1,
      waiter.max,
      remainingMs,
      resetSeconds
    );

    Deferred.doneUnsafe(waiter.deferred, Exit.succeed(decision));
  }
};

/**
 * Fixed windows in Postgres on the `rate_limits` table. One atomic
 * upsert counts the request, resetting expired windows in place without any
 * per-request `DELETE`. Concurrent in-process requests for the same key and
 * window coalesce into a single atomic `count + delta` upsert while a previous
 * upsert is in flight, preserving exact multi-replica limits without
 * serializing every concurrent request behind a single row lock. Expired rows
 * are pruned periodically in the background via `pruneExpired`. A failed query
 * is a defect: the request fails rather than going through unlimited.
 */
export const RateLimiterLive = Layer.effect(
  RateLimiter,
  Effect.gen(function* rateLimiter() {
    const db = yield* Database;
    const inFlightByBucket = new Map<string, KeyBatchState>();

    const executeUpsert = (key: string, windowMs: number, delta: number) =>
      Effect.gen(function* upsertCounter() {
        const now = yield* Clock.currentTimeMillis;
        const nextReset = new Date(now + windowMs);
        const windowEnded = sql`${rateLimits.resetAt} <= ${new Date(now).toISOString()}::timestamptz`;

        const [counted] = yield* db
          .insert(rateLimits)
          .values({ count: delta, key, resetAt: nextReset })
          .onConflictDoUpdate({
            set: {
              count: sql`case when ${windowEnded} then ${delta} else ${rateLimits.count} + ${delta} end`,
              resetAt: sql`case when ${windowEnded} then ${nextReset.toISOString()}::timestamptz else ${rateLimits.resetAt} end`,
            },
            target: rateLimits.key,
          })
          .returning({
            count: rateLimits.count,
            resetAt: rateLimits.resetAt,
          });

        const resetAtMs =
          counted === undefined
            ? nextReset.getTime()
            : counted.resetAt.getTime();

        const remainingMs = Math.max(0, resetAtMs - now);

        return {
          count: counted?.count ?? delta,
          remainingMs,
          resetSeconds: Math.ceil(remainingMs / 1000),
        } satisfies UpsertBatchResult;
      }).pipe(Effect.orDie);

    const consumeDirect = (key: string, windowMs: number, max: number) =>
      Effect.map(executeUpsert(key, windowMs, 1), (result) =>
        buildRateLimitDecision(
          result.count,
          max,
          result.remainingMs,
          result.resetSeconds
        )
      );

    const pumpBucket = (
      bucketKey: string,
      key: string,
      windowMs: number,
      state: KeyBatchState
    ) => {
      let activeBatch: PendingRateLimitWaiter[] = [];

      return Effect.uninterruptible(
        Effect.gen(function* runBucketPump() {
          while (true) {
            const batch = takeNextBatch(state);

            if (batch.length === 0) {
              inFlightByBucket.delete(bucketKey);

              return;
            }

            activeBatch = batch;

            const delta = batch.length;

            const exit = yield* Effect.exit(
              executeUpsert(key, windowMs, delta)
            );

            activeBatch = [];

            if (state.queue.length === 0) {
              inFlightByBucket.delete(bucketKey);
              completeBatchWaiters(batch, exit, delta);

              return;
            }

            completeBatchWaiters(batch, exit, delta);
          }
        })
      ).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (inFlightByBucket.get(bucketKey) === state) {
              inFlightByBucket.delete(bucketKey);
            }

            const leftover = [...activeBatch, ...state.queue];

            activeBatch = [];
            state.queue = [];

            if (leftover.length === 0) {
              return;
            }

            const failExit = Exit.isFailure(exit)
              ? Exit.failCause(exit.cause)
              : Exit.die(
                  new Error("Rate limiter pump exited with pending waiters.")
                );

            for (const waiter of leftover) {
              Deferred.doneUnsafe(waiter.deferred, failExit);
            }
          })
        )
      );
    };

    return {
      consume: (key, rule) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* consume() {
            const windowMs = Duration.toMillis(rule.window);
            const bucketKey = `${key}\0${windowMs}`;
            const existing = inFlightByBucket.get(bucketKey);

            if (
              (existing === undefined &&
                inFlightByBucket.size >= MAX_IN_FLIGHT_BUCKETS) ||
              (existing !== undefined &&
                existing.queue.length >= MAX_PENDING_WAITERS_PER_BUCKET)
            ) {
              return yield* restore(consumeDirect(key, windowMs, rule.max));
            }

            const waiter: PendingRateLimitWaiter = {
              cancelled: false,
              deferred: Deferred.makeUnsafe<RateLimitDecision>(),
              max: rule.max,
            };

            if (existing === undefined) {
              const state: KeyBatchState = { queue: [waiter] };

              inFlightByBucket.set(bucketKey, state);
              yield* Effect.forkDetach(
                pumpBucket(bucketKey, key, windowMs, state),
                { uninterruptible: true }
              );
            } else {
              existing.queue.push(waiter);
            }

            return yield* restore(Deferred.await(waiter.deferred)).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  waiter.cancelled = true;
                })
              )
            );
          })
        ),

      peek: (key, rule) =>
        Effect.gen(function* peek() {
          const now = yield* Clock.currentTimeMillis;
          const windowMs = Duration.toMillis(rule.window);

          const [row] = yield* db
            .select({
              count: rateLimits.count,
              resetAt: rateLimits.resetAt,
            })
            .from(rateLimits)
            .where(eq(rateLimits.key, key))
            .limit(1);

          if (row === undefined || row.resetAt.getTime() <= now) {
            return {
              allowed: true,
              limit: rule.max,
              remaining: rule.max,
              resetSeconds: Math.ceil(windowMs / 1000),
            } as const;
          }

          const remainingMs = Math.max(0, row.resetAt.getTime() - now);
          const resetSeconds = Math.ceil(remainingMs / 1000);

          if (row.count < rule.max) {
            return {
              allowed: true,
              limit: rule.max,
              remaining: row.count >= 0 ? rule.max - row.count : rule.max,
              resetSeconds,
            } as const;
          }

          return {
            allowed: false,
            limit: rule.max,
            remaining: 0,
            resetSeconds,
            retryAfter: Duration.millis(remainingMs),
          } as const;
        }).pipe(Effect.orDie),

      pruneExpired: Effect.gen(function* pruneExpiredRateLimitRows() {
        const cutoff = new Date(yield* Clock.currentTimeMillis);
        let totalDeleted = 0;

        for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
          const deleted = yield* db
            .delete(rateLimits)
            .where(
              inArray(
                rateLimits.key,
                db
                  .select({ key: rateLimits.key })
                  .from(rateLimits)
                  .where(lte(rateLimits.resetAt, cutoff))
                  .limit(EXPIRED_ROWS_DELETED_PER_SWEEP)
                  .for("update", { skipLocked: true })
              )
            )
            .returning({ key: rateLimits.key });

          totalDeleted += deleted.length;

          if (deleted.length < EXPIRED_ROWS_DELETED_PER_SWEEP) {
            break;
          }
        }

        return totalDeleted;
      }).pipe(Effect.orDie),
    };
  })
);
