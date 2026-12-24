import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Duration, Effect, Exit, Layer, Scope } from "effect";
import { TestClock } from "effect/testing";

import {
  consumeRateLimit,
  makeRateLimiterMemoryLive,
  makeRateLimiterPrunerLive,
  parseRateLimiterBackend,
  pruneExpiredRateLimits,
  RateLimiter,
  RateLimiterConfigFromEnv,
  readRateLimiterBackend,
} from "./rate-limiter.ts";

describe("rate limiter memory backend and config", () => {
  it.effect(
    "enforces fixed windows, Retry-After, and TestClock resets in memory",
    () =>
      Effect.gen(function* testMemoryWindow() {
        const rule = { max: 2, window: Duration.seconds(60) };
        const limiter = yield* RateLimiter;

        const first = yield* limiter.consume("ip:1", rule);
        assert.isTrue(first.allowed);
        assert.strictEqual(first.remaining, 1);
        assert.strictEqual(first.resetSeconds, 60);

        yield* TestClock.adjust("15 seconds");

        const second = yield* limiter.consume("ip:1", rule);
        assert.isTrue(second.allowed);
        assert.strictEqual(second.remaining, 0);
        assert.strictEqual(second.resetSeconds, 45);

        const third = yield* limiter.consume("ip:1", rule);
        assert.isFalse(third.allowed);

        if (!third.allowed) {
          assert.strictEqual(third.remaining, 0);
          assert.strictEqual(third.resetSeconds, 45);
          assert.strictEqual(Duration.toMillis(third.retryAfter), 45_000);
        }

        const limitedError = yield* consumeRateLimit("ip:1", rule).pipe(
          Effect.flip
        );

        assert.strictEqual(limitedError._tag, "RateLimited");
        assert.strictEqual(limitedError.retryAfterSeconds, 45);

        yield* TestClock.adjust("45 seconds");

        const reset = yield* limiter.consume("ip:1", rule);
        assert.isTrue(reset.allowed);
        assert.strictEqual(reset.remaining, 1);
        assert.strictEqual(reset.resetSeconds, 60);
      }).pipe(Effect.provide(makeRateLimiterMemoryLive()))
  );

  it.effect(
    "evicts expired and oldest entries under key floods and prunes expired keys on schedule",
    () =>
      Effect.gen(function* testBoundedEvictionAndPruner() {
        const rule = { max: 1, window: Duration.seconds(30) };

        const scope = yield* Scope.make();

        const context = yield* Layer.build(
          makeRateLimiterPrunerLive(Duration.seconds(60)).pipe(
            Layer.provideMerge(makeRateLimiterMemoryLive({ maxKeys: 3 }))
          )
        ).pipe(Scope.provide(scope));

        const limiter = yield* Effect.succeed(RateLimiter).pipe(
          Effect.flatMap((tag) => tag),
          Effect.provide(context)
        );

        yield* limiter.consume("k1", rule);
        yield* limiter.consume("k2", rule);
        yield* limiter.consume("k3", rule);

        assert.isFalse((yield* limiter.consume("k1", rule)).allowed);

        yield* limiter.consume("k4", rule);
        assert.isTrue((yield* limiter.consume("k1", rule)).allowed);

        yield* TestClock.adjust("31 seconds");

        const prunedManually = yield* pruneExpiredRateLimits.pipe(
          Effect.provide(context)
        );

        assert.strictEqual(prunedManually, 3);

        yield* limiter.consume("k5", rule);
        yield* TestClock.adjust("90 seconds");

        const remainingAfterSweep = yield* pruneExpiredRateLimits.pipe(
          Effect.provide(context)
        );

        assert.strictEqual(remainingAfterSweep, 0);
        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "validates RATE_LIMITER_BACKEND (defaults to postgres, accepts memory, dies on invalid)",
    () =>
      Effect.gen(function* testConfig() {
        assert.strictEqual(
          yield* parseRateLimiterBackend(undefined),
          "postgres"
        );
        assert.strictEqual(yield* parseRateLimiterBackend(""), "postgres");
        assert.strictEqual(
          yield* parseRateLimiterBackend("POSTGRES"),
          "postgres"
        );
        assert.strictEqual(
          yield* parseRateLimiterBackend(" memory "),
          "memory"
        );

        const fromDefault = yield* readRateLimiterBackend.pipe(
          Effect.provide(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))
          )
        );

        assert.strictEqual(fromDefault, "postgres");

        const fromMemory = yield* readRateLimiterBackend.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: { RATE_LIMITER_BACKEND: "memory" },
              })
            )
          )
        );

        assert.strictEqual(fromMemory, "memory");

        const invalid = yield* Effect.exit(
          Effect.void.pipe(
            Effect.provide(RateLimiterConfigFromEnv),
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { RATE_LIMITER_BACKEND: "redis" },
                })
              )
            )
          )
        );

        assert.isTrue(Exit.isFailure(invalid));
      })
  );
});
