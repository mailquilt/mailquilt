import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import {
  consumeRateLimit,
  makeRateLimiterMemoryLive,
  makeRateLimiterPrunerLive,
  parseRateLimiterBackend,
  parseRedisUrl,
  pruneExpiredRateLimits,
  RateLimiter,
  RateLimiterConfigFromEnv,
  readRateLimiterBackend,
  readRedisUrl,
} from "./rate-limiter.ts";

const readRateLimiterBackendWith = (env: Record<string, string>) =>
  readRateLimiterBackend.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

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

        const { peek } = limiter;

        assert.isDefined(peek);

        if (peek !== undefined) {
          const peekAfterFirst = yield* peek("ip:1", rule);
          assert.isTrue(peekAfterFirst.allowed);
          assert.strictEqual(peekAfterFirst.remaining, 1);
        }

        yield* TestClock.adjust("15 seconds");

        const second = yield* limiter.consume("ip:1", rule);
        assert.isTrue(second.allowed);
        assert.strictEqual(second.remaining, 0);
        assert.strictEqual(second.resetSeconds, 45);

        if (peek !== undefined) {
          const peekAtLimit = yield* peek("ip:1", rule);
          assert.isFalse(peekAtLimit.allowed);
          assert.strictEqual(peekAtLimit.remaining, 0);
        }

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

  it.effect("clamps rate-limit retryAfterSeconds to at least 1 second", () =>
    Effect.gen(function* clampsZeroRetryAfter() {
      const zeroLimiter = Layer.succeed(RateLimiter, {
        consume: () =>
          Effect.succeed({
            allowed: false as const,
            limit: 10,
            remaining: 0 as const,
            resetSeconds: 0,
            retryAfter: Duration.zero,
          }),
      });

      const error = yield* consumeRateLimit("test-email:user:u1", {
        max: 10,
        window: Duration.minutes(10),
      }).pipe(Effect.provide(zeroLimiter), Effect.flip);

      assert.strictEqual(error._tag, "RateLimited");
      assert.strictEqual(error.retryAfterSeconds, 1);
    })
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
    "validates REDIS_URL and RATE_LIMITER_BACKEND precedence without leaking credentials",
    () =>
      Effect.gen(function* testConfig() {
        assert.isTrue(Option.isNone(yield* parseRedisUrl(undefined)));
        assert.isTrue(Option.isNone(yield* parseRedisUrl("   ")));

        const plainRedis = yield* parseRedisUrl("redis://localhost:6379/0");
        assert.isTrue(Option.isSome(plainRedis));

        if (Option.isSome(plainRedis)) {
          assert.strictEqual(
            Redacted.value(plainRedis.value),
            "redis://localhost:6379/0"
          );
        }

        const tlsRedis = yield* parseRedisUrl(
          " rediss://default:secret_pw_123@valkey.internal:6380/2 "
        );

        assert.isTrue(Option.isSome(tlsRedis));

        if (Option.isSome(tlsRedis)) {
          assert.strictEqual(
            Redacted.value(tlsRedis.value),
            "rediss://default:secret_pw_123@valkey.internal:6380/2"
          );
        }

        for (const badUrl of [
          "http://user:topsecret@localhost:6379",
          "https://user:topsecret@valkey.internal:6380",
          "redis://",
          "redis://:topsecret@",
          "redis://user:topsecret@host:99999",
          "redis://localhost:6379/0 extra",
          "not-a-url-topsecret",
        ]) {
          const exit = yield* Effect.exit(parseRedisUrl(badUrl));
          assert.isTrue(Exit.isFailure(exit), `Expected ${badUrl} to fail`);

          if (Exit.isFailure(exit)) {
            const rendered = Cause.pretty(exit.cause);
            assert.include(rendered, "REDIS_URL");
            assert.notInclude(rendered, "topsecret");
          }
        }

        assert.strictEqual(
          yield* parseRateLimiterBackend(undefined),
          "postgres"
        );
        assert.strictEqual(yield* parseRateLimiterBackend(""), "postgres");
        assert.strictEqual(
          yield* parseRateLimiterBackend("", { hasRedisUrl: true }),
          "redis"
        );
        assert.strictEqual(
          yield* parseRateLimiterBackend("POSTGRES", { hasRedisUrl: true }),
          "postgres"
        );
        assert.strictEqual(
          yield* parseRateLimiterBackend(" memory ", { hasRedisUrl: true }),
          "memory"
        );
        assert.strictEqual(
          yield* parseRateLimiterBackend("REDIS", { hasRedisUrl: true }),
          "redis"
        );

        assert.strictEqual(yield* readRateLimiterBackendWith({}), "postgres");
        assert.strictEqual(
          yield* readRateLimiterBackendWith({ RATE_LIMITER_BACKEND: "memory" }),
          "memory"
        );
        assert.strictEqual(
          yield* readRateLimiterBackendWith({
            REDIS_URL: "redis://127.0.0.1:6379",
          }),
          "redis"
        );
        assert.strictEqual(
          yield* readRateLimiterBackendWith({
            RATE_LIMITER_BACKEND: "redis",
            REDIS_URL: "rediss://default:pw@valkey.internal:6380",
          }),
          "redis"
        );
        assert.strictEqual(
          yield* readRateLimiterBackendWith({
            RATE_LIMITER_BACKEND: "postgres",
            REDIS_URL: "redis://127.0.0.1:6379",
          }),
          "postgres"
        );
        assert.strictEqual(
          yield* readRateLimiterBackendWith({
            RATE_LIMITER_BACKEND: "memory",
            REDIS_URL: "redis://127.0.0.1:6379",
          }),
          "memory"
        );

        const redisFromEnv = yield* readRedisUrl.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: { REDIS_URL: "redis://127.0.0.1:6379/1" },
              })
            )
          )
        );

        assert.isTrue(Option.isSome(redisFromEnv));

        const redisWithoutUrl = yield* Effect.exit(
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

        assert.isTrue(Exit.isFailure(redisWithoutUrl));

        if (Exit.isFailure(redisWithoutUrl)) {
          assert.include(
            Cause.pretty(redisWithoutUrl.cause),
            "RATE_LIMITER_BACKEND=redis requires REDIS_URL to be set."
          );
        }

        const invalidBackend = yield* Effect.exit(
          readRateLimiterBackendWith({ RATE_LIMITER_BACKEND: "sqlite" })
        );

        assert.isTrue(Exit.isFailure(invalidBackend));

        const badRedisWithMemory = yield* Effect.exit(
          Effect.void.pipe(
            Effect.provide(RateLimiterConfigFromEnv),
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    RATE_LIMITER_BACKEND: "memory",
                    REDIS_URL: "http://user:leaked_secret@127.0.0.1:6379",
                  },
                })
              )
            )
          )
        );

        assert.isTrue(Exit.isFailure(badRedisWithMemory));

        if (Exit.isFailure(badRedisWithMemory)) {
          assert.notInclude(
            Cause.pretty(badRedisWithMemory.cause),
            "leaked_secret"
          );
        }

        const validDbPaths = [
          "redis://127.0.0.1:6379",
          "redis://127.0.0.1:6379/",
          "redis://127.0.0.1:6379/0",
          "rediss://default:good%25pw@valkey.internal:6380/12",
        ];

        for (const validUrl of validDbPaths) {
          assert.isTrue(Option.isSome(yield* parseRedisUrl(validUrl)));
        }

        const invalidRedisUrls = [
          "redis://default:bad%ZZpw@127.0.0.1:6379",
          "redis://bad%ZZuser:pw@127.0.0.1:6379",
          "redis://default:pw@127.0.0.1:6379/notadb",
          "redis://default:pw@127.0.0.1:6379/-1",
          "redis://default:pw@127.0.0.1:6379/1.5",
          "redis://default:pw@127.0.0.1:6379/01",
          "redis://default:pw@127.0.0.1:6379/1/extra",
        ];

        for (const invalidUrl of invalidRedisUrls) {
          const invalidExit = yield* Effect.exit(parseRedisUrl(invalidUrl));

          assert.isTrue(Exit.isFailure(invalidExit));

          if (Exit.isFailure(invalidExit)) {
            assert.notInclude(Cause.pretty(invalidExit.cause), "bad%ZZ");
          }
        }
      })
  );
});
