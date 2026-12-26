import { RateLimiter } from "@repo/core";
import { eq, inArray, lte, sql } from "drizzle-orm";
import { Clock, Duration, Effect, Layer } from "effect";

import { Database } from "../database.ts";
import { rateLimits } from "../schema.ts";

const EXPIRED_ROWS_DELETED_PER_SWEEP = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

/**
 * Fixed windows in Postgres on the `rate_limits` table. One atomic
 * upsert counts the request, resetting expired windows in place without any
 * per-request `DELETE`. Expired rows are pruned periodically in the background
 * via `pruneExpired`. A failed query is a defect: the request fails rather
 * than going through unlimited.
 */
export const RateLimiterLive = Layer.effect(
  RateLimiter,
  Effect.gen(function* rateLimiter() {
    const db = yield* Database;

    return {
      consume: (key, rule) =>
        Effect.gen(function* consume() {
          const now = yield* Clock.currentTimeMillis;
          const nextReset = new Date(now + Duration.toMillis(rule.window));
          const windowEnded = sql`${rateLimits.resetAt} <= ${new Date(now).toISOString()}::timestamptz`;

          const [counted] = yield* db
            .insert(rateLimits)
            .values({ count: 1, key, resetAt: nextReset })
            .onConflictDoUpdate({
              set: {
                count: sql`case when ${windowEnded} then 1 else ${rateLimits.count} + 1 end`,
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
          const resetSeconds = Math.ceil(remainingMs / 1000);

          if (counted === undefined || counted.count <= rule.max) {
            return {
              allowed: true,
              limit: rule.max,
              remaining: Math.max(0, rule.max - (counted?.count ?? 1)),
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
