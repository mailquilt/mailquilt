import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { RateLimiter } from "@repo/core";
import { sql } from "drizzle-orm";
import { EffectLogger } from "drizzle-orm/effect-core";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Duration, Effect, Exit, Fiber, Layer, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { Database, DatabaseLive } from "../src/database.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive } from "./postgres.ts";

layer(PostgresLive, { timeout: "2 minutes" })(
  "RateLimiterLive concurrent in-flight coalescing",
  (test) => {
    test.effect(
      "enforces exact window caps and monotonically decreasing remaining counts across concurrent bursts while coalescing upserts",
      () =>
        Effect.gen(function* verifyCoalescedRateLimiter() {
          const url = yield* migratedDatabase;
          const pg = PgClient.layer({ url: Redacted.make(url) });
          const loggedQueries: string[] = [];

          const countingDbLayer = Layer.effect(Database, PgDrizzle.make()).pipe(
            Layer.provide(
              EffectLogger.layerFromDrizzle({
                logQuery: (query) => {
                  loggedQueries.push(query);
                },
              })
            ),
            Layer.provide(pg)
          );

          const limiterLayer = RateLimiterLive.pipe(
            Layer.provide(countingDbLayer)
          );

          yield* Effect.gen(function* runBurstChecks() {
            const limiter = yield* RateLimiter;
            const rule = { max: 10, window: Duration.minutes(1) };

            loggedQueries.length = 0;

            const decisions = yield* Effect.all(
              Array.from({ length: 25 }, () =>
                limiter.consume("coalesce:burst:1", rule)
              ),
              { concurrency: "unbounded" }
            );

            const allowed = decisions.filter((decision) => decision.allowed);
            const rejected = decisions.filter((decision) => !decision.allowed);

            assert.strictEqual(allowed.length, 10);
            assert.strictEqual(rejected.length, 15);
            assert.deepStrictEqual(
              allowed
                .map((decision) => decision.remaining)
                .toSorted((left, right) => left - right),
              [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
            );
            assert.isBelow(
              loggedQueries.length,
              25,
              `Expected concurrent burst to coalesce into fewer than 25 SQL upserts, got ${loggedQueries.length}`
            );

            yield* TestClock.adjust(Duration.seconds(61));

            const afterReset = yield* Effect.all(
              Array.from({ length: 12 }, () =>
                limiter.consume("coalesce:burst:1", rule)
              ),
              { concurrency: "unbounded" }
            );

            assert.strictEqual(
              afterReset.filter((decision) => decision.allowed).length,
              10
            );
            assert.strictEqual(
              afterReset.filter((decision) => !decision.allowed).length,
              2
            );
          }).pipe(Effect.provide(limiterLayer));
        })
    );

    test.effect(
      "splits boundary bursts accurately, respects per-waiter max limits, survives waiter interruption, and fails closed on database errors",
      () =>
        Effect.gen(function* verifyCoalescingEdgeCases() {
          const url = yield* migratedDatabase;
          const pg = PgClient.layer({ url: Redacted.make(url) });

          const dbLayer = DatabaseLive.pipe(Layer.provide(pg));

          const limiterLayer = RateLimiterLive.pipe(Layer.provide(dbLayer));

          yield* Effect.gen(function* runEdgeCases() {
            const limiter = yield* RateLimiter;
            const oneMinute = Duration.minutes(1);

            for (let index = 0; index < 9; index += 1) {
              const decision = yield* limiter.consume("coalesce:boundary:1", {
                max: 10,
                window: oneMinute,
              });

              assert.isTrue(decision.allowed);
            }

            const boundaryBurst = yield* Effect.all(
              Array.from({ length: 5 }, () =>
                limiter.consume("coalesce:boundary:1", {
                  max: 10,
                  window: oneMinute,
                })
              ),
              { concurrency: "unbounded" }
            );

            const boundaryAllowed = boundaryBurst.filter(
              (decision) => decision.allowed
            );

            const boundaryRejected = boundaryBurst.filter(
              (decision) => !decision.allowed
            );

            assert.strictEqual(boundaryAllowed.length, 1);
            assert.strictEqual(boundaryAllowed[0]?.remaining, 0);
            assert.strictEqual(boundaryRejected.length, 4);

            for (const decision of boundaryRejected) {
              assert.strictEqual(decision.remaining, 0);
              assert.isAbove(Duration.toMillis(decision.retryAfter), 0);
            }

            const mixedRules = yield* Effect.all(
              [
                limiter.consume("coalesce:mixed-max:1", {
                  max: 1,
                  window: oneMinute,
                }),
                limiter.consume("coalesce:mixed-max:1", {
                  max: 5,
                  window: oneMinute,
                }),
                limiter.consume("coalesce:mixed-max:1", {
                  max: 1,
                  window: oneMinute,
                }),
                limiter.consume("coalesce:mixed-max:1", {
                  max: 5,
                  window: oneMinute,
                }),
              ],
              { concurrency: "unbounded" }
            );

            const strictDecisions = mixedRules.filter(
              (decision) => decision.limit === 1
            );

            const lenientDecisions = mixedRules.filter(
              (decision) => decision.limit === 5
            );

            assert.strictEqual(strictDecisions.length, 2);
            assert.strictEqual(lenientDecisions.length, 2);
            assert.isAtMost(
              strictDecisions.filter((decision) => decision.allowed).length,
              1
            );
            assert.strictEqual(
              lenientDecisions.filter((decision) => decision.allowed).length,
              2
            );

            const interruptedFiber = yield* Effect.forkChild(
              limiter.consume("coalesce:interrupt:1", {
                max: 5,
                window: oneMinute,
              })
            );

            const survivorFibers = yield* Effect.all(
              Array.from({ length: 4 }, () =>
                Effect.forkChild(
                  limiter.consume("coalesce:interrupt:1", {
                    max: 5,
                    window: oneMinute,
                  })
                )
              )
            );

            yield* Fiber.interrupt(interruptedFiber);

            const survivorDecisions = yield* Effect.all(
              survivorFibers.map((fiber) => Fiber.join(fiber))
            );

            assert.strictEqual(survivorDecisions.length, 4);
            assert.isTrue(
              survivorDecisions.every((decision) => decision.allowed)
            );

            const afterInterrupt = yield* limiter.consume(
              "coalesce:interrupt:1",
              { max: 10, window: oneMinute }
            );

            assert.isTrue(afterInterrupt.allowed);

            const db = yield* Database;

            yield* db.execute(sql`
              create or replace function fail_rate_limit_insert()
              returns trigger
              language plpgsql
              as $$
              begin
                if new.key = 'coalesce:fail-closed:1' then
                  raise exception 'simulated postgres outage';
                end if;
                return new;
              end;
              $$
            `);

            yield* db.execute(sql`
              create trigger fail_rate_limit_insert_trg
              before insert or update on rate_limits
              for each row execute function fail_rate_limit_insert()
            `);

            const exits = yield* Effect.all(
              Array.from({ length: 6 }, () =>
                Effect.exit(
                  limiter.consume("coalesce:fail-closed:1", {
                    max: 10,
                    window: oneMinute,
                  })
                )
              ),
              { concurrency: "unbounded" }
            );

            assert.strictEqual(exits.length, 6);
            assert.isTrue(exits.every((exit) => Exit.isFailure(exit)));

            yield* db.execute(sql`
              drop trigger fail_rate_limit_insert_trg on rate_limits
            `);
            yield* db.execute(sql`
              drop function fail_rate_limit_insert()
            `);

            const recovered = yield* limiter.consume("coalesce:fail-closed:1", {
              max: 10,
              window: oneMinute,
            });

            assert.isTrue(recovered.allowed);
            assert.strictEqual(recovered.remaining, 9);
          }).pipe(Effect.provide(Layer.merge(limiterLayer, dbLayer)));
        })
    );
  }
);
