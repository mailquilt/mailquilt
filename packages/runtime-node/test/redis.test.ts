import { setTimeout as delay } from "node:timers/promises";

import { PgClient } from "@effect/sql-pg";
import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import { createClient } from "@redis/client";
import type { RedisClientType } from "@redis/client";
import {
  ImageCache,
  imageCacheLayer,
  pruneExpiredRateLimits,
  ProviderConnections,
  RateLimiter,
  SendingDomainReadyCache,
  sendingDomainReadyCacheLayer,
  SignupPageCache,
  signupPageCacheLayer,
  TrackingDomainCache,
  trackingDomainCacheLayer,
} from "@repo/core";
import type { CurrentOrganization } from "@repo/core";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import {
  ImageIdSchema,
  newImageId,
  newOrganizationId,
  newProviderConnectionId,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  UserIdSchema,
} from "@repo/domain";
import {
  Cause,
  Clock,
  ConfigProvider,
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Function as Fn,
  Layer,
  Logger,
  Option,
  Redacted,
  Scope,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { GenericContainer, Wait } from "testcontainers";

import {
  BILLING_GUARD_CACHE_EVICT_CHANNEL,
  IMAGE_CACHE_EVICT_CHANNEL,
  makeRedisBillingGuardInvalidation,
  makeRedisCacheInvalidationLayer,
  makeRedisSendingDomainReadyCacheInvalidationLayer,
  RedisCacheInvalidationPublisherLive,
  RedisWorkerCacheInvalidationLive,
  SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL,
  SIGNUP_PAGE_CACHE_EVICT_CHANNEL,
  TRACKING_CACHE_EVICT_CHANNEL,
} from "../src/cache-invalidation-redis.ts";
import { migrateOnBoot } from "../src/migrate.ts";
import { makePostgresPortsLive, PostgresPortsLive } from "../src/postgres.ts";
import {
  makeRateLimiterRedis,
  RATE_LIMIT_KEY_PREFIX,
  RateLimiterRedisLive,
} from "../src/rate-limiter-redis.ts";
import {
  makeRedisClientLive,
  OptionalRedisClient,
  RedisClientFromEnv,
  scrubRedisError,
} from "../src/redis.ts";
import type { RedisConnection, RedisSubscriberHandle } from "../src/redis.ts";
import {
  SEND_SLOT_KEY_PREFIX,
  wrapProviderConnectionsWithRedisSendSlots,
} from "../src/send-slots-redis.ts";

const VALKEY_IMAGE = "valkey/valkey:8-alpine";
const VALKEY_PORT = 6379;
const TEST_ENCRYPTION_KEYS = "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const IMG_A = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const withRawRedis = <T>(
  url: string,
  run: (
    client: Pick<RedisClientType, "get" | "pTTL" | "scriptFlush" | "set">
  ) => Promise<T>
) =>
  Effect.promise(async () => {
    const client = createClient({ url });

    await client.connect();

    try {
      return await run(client);
    } finally {
      await client.close();
    }
  });

const withOrg = (organizationId: typeof ORG_A) =>
  Context.makeUnsafe<CurrentOrganization>(
    new Map([["@repo/core/CurrentOrganization", { id: organizationId }]])
  );

const captureWarnings = () => {
  const logs: string[] = [];

  const logger = Logger.make((options) => {
    logs.push(Logger.formatJson.log(options));
  });

  return {
    layer: Logger.layer([logger]),
    logs,
  };
};

const sleepRealMs = (ms: number) => Effect.promise(() => delay(ms));

const futureReadyDomainExpiresAt = () =>
  Clock.currentTimeMillis.pipe(Effect.map((now) => now + 60_000));

const envFor = (url: string, extraEnv?: Record<string, string>) =>
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: {
        DATABASE_URL: url,
        ENCRYPTION_KEYS: TEST_ENCRYPTION_KEYS,
        ...extraEnv,
      },
    })
  );

const waitUntil = (check: () => Effect.Effect<boolean>, timeoutMs = 3000) =>
  Effect.gen(function* pollCondition() {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (yield* check()) {
        return true;
      }

      yield* sleepRealMs(15);
    }

    return yield* check();
  });

class ValkeyUrl extends Context.Service<ValkeyUrl, string>()(
  "test/ValkeyUrl"
) {}

const startValkeyContainer = () =>
  new GenericContainer(VALKEY_IMAGE)
    .withExposedPorts(VALKEY_PORT)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/u))
    .start();

const valkeyUrlOf = (container: {
  readonly getHost: () => string;
  readonly getMappedPort: (port: number) => number;
}) => {
  const host = container.getHost();
  const safeHost = host === "localhost" ? "127.0.0.1" : host;

  return `redis://${safeHost}:${container.getMappedPort(VALKEY_PORT)}`;
};

const ValkeyLive = Layer.effect(
  ValkeyUrl,
  Effect.acquireRelease(
    Effect.promise(() => startValkeyContainer()),
    (container) => Effect.promise(() => container.stop())
  ).pipe(Effect.map(valkeyUrlOf))
);

describe("Redis client, rate limiter, send_slots, and cache invalidation unit guards", () => {
  vitestIt.effect(
    "scrubs redis(s):// URLs, credentials, tokens, and AggregateError inner causes",
    () =>
      Effect.sync(() => {
        const scrubbedUrl = scrubRedisError(
          new Error(
            "connect ECONNREFUSED rediss://default:s3cr3t_pw@valkey.internal:6380/1 for alice@example.com"
          )
        );

        assert.include(scrubbedUrl, "[redacted-redis-url]");
        assert.notInclude(scrubbedUrl, "s3cr3t_pw");
        assert.notInclude(scrubbedUrl, "valkey.internal");
        assert.notInclude(scrubbedUrl, "alice@example.com");

        const emptyAggregate = new AggregateError(
          [
            new Error("ECONNREFUSED redis://:pw_inner@10.0.0.5:6379"),
            new Error("ETIMEDOUT"),
          ],
          "connect failed"
        );

        emptyAggregate.message = "";

        const scrubbedAggregate = scrubRedisError(emptyAggregate);

        assert.include(scrubbedAggregate, "ECONNREFUSED");
        assert.include(scrubbedAggregate, "ETIMEDOUT");
        assert.notInclude(scrubbedAggregate, "pw_inner");
      })
  );

  vitestIt.live(
    "executes zero Redis code when REDIS_URL is unset and fails fast on unreachable Redis without leaking credentials",
    () =>
      Effect.gen(function* testClientLifecycle() {
        const unsetResult = yield* OptionalRedisClient.pipe(
          Effect.provide(
            RedisClientFromEnv.pipe(
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))
              )
            )
          )
        );

        assert.isTrue(Option.isNone(unsetResult));

        const unreachableExit = yield* Layer.build(
          makeRedisClientLive(
            Redacted.make("redis://default:hidden_pw_999@127.0.0.1:1"),
            {
              connectTimeoutMs: 250,
              initialConnectRetries: 0,
            }
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(unreachableExit));

        if (Exit.isFailure(unreachableExit)) {
          const pretty = Cause.pretty(unreachableExit.cause);
          assert.include(pretty, "Failed to connect to Redis");
          assert.notInclude(pretty, "hidden_pw_999");
        }
      })
  );

  vitestIt.live(
    "RateLimiterRedis fails closed on Redis error, command timeout, and malformed replies with scrubbed warnings",
    () =>
      Effect.gen(function* testRateLimiterFailClosed() {
        const rule = { max: 10, window: Duration.seconds(60) };
        const captured = captureWarnings();

        const errorConnection: RedisConnection = {
          eval: () =>
            Promise.reject(
              new Error(
                "Connection lost to rediss://default:secret_rl_pw@valkey.internal:6380"
              )
            ),
          evalSha: () =>
            Promise.reject(
              new Error(
                "Connection lost to rediss://default:secret_rl_pw@valkey.internal:6380"
              )
            ),
          openSubscriber: () => Effect.fail(new Error("unused")),
          publish: () => Promise.reject(new Error("unused")),
        };

        const errorLimiter = makeRateLimiterRedis(errorConnection);

        const onError = yield* errorLimiter
          .consume("ip:1", rule)
          .pipe(Effect.provide(captured.layer));

        assert.isFalse(onError.allowed);
        assert.strictEqual(onError.limit, 10);
        assert.strictEqual(onError.remaining, 0);
        assert.strictEqual(onError.resetSeconds, 1);

        if (!onError.allowed) {
          assert.strictEqual(Duration.toMillis(onError.retryAfter), 1000);
        }

        assert.isAbove(captured.logs.length, 0);
        assert.notInclude(captured.logs.join("\n"), "secret_rl_pw");
        assert.include(captured.logs.join("\n"), "[redacted-redis-url]");

        let capturedSignal: AbortSignal | undefined;

        const timeoutConnection: RedisConnection = {
          eval: async (_script, _options, signal) => {
            capturedSignal = signal;
            await delay(5000, undefined, { signal });

            return [1, 1000];
          },
          evalSha: async (_script, _options, signal) => {
            capturedSignal = signal;
            await delay(5000, undefined, { signal });

            return [1, 1000];
          },
          openSubscriber: () => Effect.fail(new Error("unused")),
          publish: () => Promise.reject(new Error("unused")),
        };

        const timeoutLimiter = makeRateLimiterRedis(timeoutConnection, {
          commandTimeoutMs: 40,
        });

        const onTimeout = yield* timeoutLimiter
          .consume("ip:2", rule)
          .pipe(Effect.provide(captured.layer));

        assert.isFalse(onTimeout.allowed);
        assert.isTrue(capturedSignal?.aborted);

        const badReplyConnection: RedisConnection = {
          eval: () => Promise.resolve(["not-a-number", 1000]),
          evalSha: () => Promise.resolve(["not-a-number", 1000]),
          openSubscriber: () => Effect.fail(new Error("unused")),
          publish: () => Promise.reject(new Error("unused")),
        };

        const onBadReply = yield* makeRateLimiterRedis(badReplyConnection)
          .consume("ip:3", rule)
          .pipe(Effect.provide(captured.layer));

        assert.isFalse(onBadReply.allowed);
        assert.strictEqual(
          yield* pruneExpiredRateLimits.pipe(
            Effect.provideService(RateLimiter, errorLimiter)
          ),
          0
        );
      })
  );

  vitestIt.live(
    "RateLimiterRedis Lua script repairs missing TTL only when PTTL == -1 and resets the counter when PTTL <= 0",
    () =>
      Effect.gen(function* testLuaWindowReset() {
        let capturedScript = "";

        const captureConnection: RedisConnection = {
          eval: () => Promise.resolve([1, 60_000]),
          evalSha: (script) => {
            capturedScript = script;

            return Promise.resolve([1, 60_000]);
          },
          openSubscriber: () => Effect.fail(new Error("unused")),
          publish: () => Promise.reject(new Error("unused")),
        };

        const limiter = makeRateLimiterRedis(captureConnection);

        yield* limiter.consume("ip:reset", {
          max: 5,
          window: Duration.seconds(60),
        });

        assert.include(capturedScript, "if ttl == -1 then");
        assert.include(capturedScript, "elseif ttl <= 0 then");
        assert.include(
          capturedScript,
          "redis.call('SET', KEYS[1], 1, 'PX', ARGV[1])"
        );
      })
  );

  vitestIt.live(
    "Redis send_slots falls back to underlying Postgres implementation on Redis error or timeout",
    () =>
      Effect.gen(function* testSendSlotsFallback() {
        const captured = captureWarnings();
        const baseTime = DateTime.makeUnsafe("2026-12-24T12:00:00.000Z");
        const fallbackSingle = DateTime.makeUnsafe("2026-12-24T12:00:05.000Z");
        const fallbackBatch = DateTime.makeUnsafe("2026-12-24T12:00:10.000Z");
        let singleFallbacks = 0;
        let batchFallbacks = 0;

        const dummyConnection = {
          bounceMailbox: null,
          createdAt: baseTime,
          defaultForCampaigns: false,
          defaultForTransactional: false,
          emailsPerMinute: 60,
          from: { email: "news@example.com", name: null },
          id: CONN_A,
          name: "Test",
          organizationId: ORG_A,
          provider: "smtp" as const,
          ratePerMinute: 60,
          signsIn: false,
          smtp: {
            host: "smtp.example.com",
            port: 587,
            security: "starttls" as const,
          },
          updatedAt: baseTime,
          webhookConfigured: false,
        };

        const underlying = {
          extraMethod: () => "preserved",
          get: () => Effect.succeed(dummyConnection),
          takeSendSlot: () => {
            singleFallbacks += 1;

            return Effect.succeed(Option.some(fallbackSingle));
          },
          takeSendSlots: (
            _id: typeof CONN_A,
            _interval: Duration.Duration,
            count: number
          ) => {
            batchFallbacks += 1;

            return Effect.succeed(
              Option.some({
                count: Math.max(1, Math.trunc(count)),
                firstSlot: fallbackBatch,
              })
            );
          },
        };

        const failingConnection: RedisConnection = {
          eval: () =>
            Promise.reject(
              new Error(
                "ECONNRESET redis://default:slot_secret@valkey.internal:6379"
              )
            ),
          evalSha: () =>
            Promise.reject(
              new Error(
                "ECONNRESET redis://default:slot_secret@valkey.internal:6379"
              )
            ),
          openSubscriber: () => Effect.fail(new Error("unused")),
          publish: () => Promise.reject(new Error("unused")),
        };

        const wrapped = wrapProviderConnectionsWithRedisSendSlots(
          underlying,
          failingConnection
        );

        assert.strictEqual(wrapped.extraMethod(), "preserved");

        const single = yield* wrapped
          .takeSendSlot(CONN_A, Duration.millis(100), baseTime)
          .pipe(Effect.provide(withOrg(ORG_A)), Effect.provide(captured.layer));

        const batch = yield* wrapped
          .takeSendSlots(CONN_A, Duration.millis(100), 4, baseTime)
          .pipe(Effect.provide(withOrg(ORG_A)), Effect.provide(captured.layer));

        assert.strictEqual(singleFallbacks, 1);
        assert.strictEqual(batchFallbacks, 1);
        assert.isTrue(Option.isSome(single));
        assert.isTrue(Option.isSome(batch));

        if (Option.isSome(single) && Option.isSome(batch)) {
          assert.strictEqual(
            DateTime.toEpochMillis(single.value),
            DateTime.toEpochMillis(fallbackSingle)
          );
          assert.strictEqual(batch.value.count, 4);
          assert.strictEqual(
            DateTime.toEpochMillis(batch.value.firstSlot),
            DateTime.toEpochMillis(fallbackBatch)
          );
        }

        assert.notInclude(captured.logs.join("\n"), "slot_secret");
        assert.include(captured.logs.join("\n"), "[redacted-redis-url]");
      })
  );

  vitestIt.effect(
    "wrapProviderConnectionsWithRedisSendSlots returns Option.none() without calling Redis when connection is deleted or foreign",
    () =>
      Effect.gen(function* rejectsMissingConnection() {
        const baseTime = DateTime.makeUnsafe("2026-12-20T00:00:00Z");
        let evalCalls = 0;

        const missingUnderlying = {
          get: () => Effect.fail(new ProviderConnectionNotFound()),
          takeSendSlot: () => Effect.die("must not fall back"),
          takeSendSlots: () => Effect.die("must not fall back"),
        };

        const connection: RedisConnection = {
          eval: () => {
            evalCalls += 1;

            return Promise.resolve("0");
          },
          evalSha: () => {
            evalCalls += 1;

            return Promise.resolve("0");
          },
          openSubscriber: () => Effect.fail(new Error("unused")),
          publish: () => Promise.resolve(0),
        };

        const wrapped = wrapProviderConnectionsWithRedisSendSlots(
          missingUnderlying,
          connection
        );

        const single = yield* wrapped
          .takeSendSlot(CONN_A, Duration.millis(100), baseTime)
          .pipe(Effect.provide(withOrg(ORG_A)));

        const batch = yield* wrapped
          .takeSendSlots(CONN_A, Duration.millis(100), 5, baseTime)
          .pipe(Effect.provide(withOrg(ORG_A)));

        assert.isTrue(Option.isNone(single));
        assert.isTrue(Option.isNone(batch));
        assert.strictEqual(evalCalls, 0);
      })
  );

  vitestIt.effect(
    "RedisCacheInvalidationPublisherLive publishes invalidations without opening a subscriber socket",
    () =>
      Effect.gen(function* verifiesPublishOnlyMode() {
        let subscriberOpened = false;

        const published: { readonly channel: string; readonly body: string }[] =
          [];

        const redisConn: RedisConnection = {
          eval: () => Promise.resolve("0"),
          evalSha: () => Promise.resolve("0"),
          openSubscriber: () => {
            subscriberOpened = true;

            return Effect.fail(new Error("must not subscribe"));
          },
          publish: (channel, body) => {
            published.push({ body, channel });

            return Promise.resolve(1);
          },
        };

        yield* Effect.scoped(
          Effect.gen(function* runPublisher() {
            const images = yield* ImageCache;
            const tracking = yield* TrackingDomainCache;
            const signup = yield* SignupPageCache;

            images.evictOrganization(ORG_A);
            tracking.invalidateOrganization(ORG_A);
            signup.invalidateOrganization(ORG_A);

            yield* Effect.promise(() => delay(15));
          }).pipe(
            Effect.provide(
              RedisCacheInvalidationPublisherLive.pipe(
                Layer.provide(
                  Layer.succeed(OptionalRedisClient, Option.some(redisConn))
                )
              )
            )
          )
        );

        assert.isFalse(subscriberOpened);
        assert.deepStrictEqual(
          published.map((item) => item.channel).toSorted(),
          [
            IMAGE_CACHE_EVICT_CHANNEL,
            SIGNUP_PAGE_CACHE_EVICT_CHANNEL,
            TRACKING_CACHE_EVICT_CHANNEL,
          ].toSorted()
        );
      })
  );

  vitestIt.live(
    "RedisWorkerCacheInvalidationLive subscribes only to sending-domain readiness and caches checkOrLoad while keeping other caches publish-only",
    () =>
      Effect.gen(function* verifiesWorkerInvalidationMode() {
        const subscribedChannels: string[] = [];

        const listeners = new Map<
          string,
          ((message: string, channel: string) => void)[]
        >();

        const published: { readonly channel: string; readonly body: string }[] =
          [];

        const makeHubConnection = () =>
          ({
            eval: () => Promise.resolve("0"),
            evalSha: () => Promise.resolve("0"),
            openSubscriber: () =>
              Effect.succeed({
                close: () => Promise.resolve(),
                subscribe: (channel, listener) => {
                  subscribedChannels.push(channel);
                  const list = listeners.get(channel) ?? [];
                  list.push(listener);
                  listeners.set(channel, list);

                  return Promise.resolve();
                },
              }),
            publish: (channel, body) => {
              published.push({ body, channel });

              for (const listener of listeners.get(channel) ?? []) {
                listener(body, channel);
              }

              return Promise.resolve(1);
            },
          }) satisfies RedisConnection;

        const orgB = yield* newOrganizationId.pipe(
          Effect.provide(SecureRandom.layerWebCrypto)
        );

        const passthroughLoads = { count: 0 };

        const loadPassthrough = () =>
          Effect.sync(() => {
            passthroughLoads.count += 1;
          }).pipe(Effect.andThen(futureReadyDomainExpiresAt()));

        yield* Effect.gen(function* checkPassthrough() {
          const cache = yield* SendingDomainReadyCache;

          yield* cache.checkOrLoad(ORG_A, "news.example", loadPassthrough);
          yield* cache.checkOrLoad(ORG_A, "news.example", loadPassthrough);
        }).pipe(
          Effect.provide(
            makeRedisSendingDomainReadyCacheInvalidationLayer().pipe(
              Layer.provideMerge(sendingDomainReadyCacheLayer()),
              Layer.provide(Layer.succeed(OptionalRedisClient, Option.none()))
            )
          )
        );

        assert.strictEqual(passthroughLoads.count, 1);

        const workerScope = yield* Scope.make();
        const replicaScope = yield* Scope.make();

        try {
          const workerCtx = yield* Layer.build(
            RedisWorkerCacheInvalidationLive.pipe(
              Layer.provide(
                Layer.succeed(
                  OptionalRedisClient,
                  Option.some(makeHubConnection())
                )
              )
            )
          ).pipe(Scope.provide(workerScope));

          const replicaCtx = yield* Layer.build(
            makeRedisSendingDomainReadyCacheInvalidationLayer({
              originId: "replica-b",
            }).pipe(
              Layer.provideMerge(sendingDomainReadyCacheLayer()),
              Layer.provide(
                Layer.succeed(
                  OptionalRedisClient,
                  Option.some(makeHubConnection())
                )
              )
            )
          ).pipe(Scope.provide(replicaScope));

          assert.deepStrictEqual(subscribedChannels, [
            SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL,
            SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL,
          ]);

          const workerImages = Context.get(workerCtx, ImageCache);
          const workerTracking = Context.get(workerCtx, TrackingDomainCache);
          const workerSignup = Context.get(workerCtx, SignupPageCache);

          const workerReady = Context.get(workerCtx, SendingDomainReadyCache);
          const replicaReady = Context.get(replicaCtx, SendingDomainReadyCache);

          workerImages.evictOrganization(ORG_A);
          workerTracking.invalidateOrganization(ORG_A);
          workerSignup.invalidateOrganization(ORG_A);

          let workerDomain1Loads = 0;
          let workerDomain2Loads = 0;
          let workerOrgBLoads = 0;
          let replicaDomain1Loads = 0;

          const loadWorkerDomain1 = () =>
            workerReady.checkOrLoad(ORG_A, "one.example", () =>
              Effect.sync(() => {
                workerDomain1Loads += 1;
              }).pipe(Effect.andThen(futureReadyDomainExpiresAt()))
            );

          const loadWorkerDomain2 = () =>
            workerReady.checkOrLoad(ORG_A, "two.example", () =>
              Effect.sync(() => {
                workerDomain2Loads += 1;
              }).pipe(Effect.andThen(futureReadyDomainExpiresAt()))
            );

          const loadWorkerOrgB = () =>
            workerReady.checkOrLoad(orgB, "other.example", () =>
              Effect.sync(() => {
                workerOrgBLoads += 1;
              }).pipe(Effect.andThen(futureReadyDomainExpiresAt()))
            );

          const loadReplicaDomain1 = () =>
            replicaReady.checkOrLoad(ORG_A, "one.example", () =>
              Effect.sync(() => {
                replicaDomain1Loads += 1;
              }).pipe(Effect.andThen(futureReadyDomainExpiresAt()))
            );

          yield* loadWorkerDomain1();
          yield* loadWorkerDomain1();
          yield* loadWorkerDomain2();
          yield* loadWorkerOrgB();
          yield* loadReplicaDomain1();

          assert.strictEqual(workerDomain1Loads, 1);
          assert.strictEqual(workerDomain2Loads, 1);
          assert.strictEqual(workerOrgBLoads, 1);
          assert.strictEqual(replicaDomain1Loads, 1);

          for (const listener of listeners.get(
            SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL
          ) ?? []) {
            listener("bad json {{{", SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL);
            listener(
              JSON.stringify({
                domain: "one.example",
                kind: "domain",
                organizationId: ORG_A,
                originId: "replica-b",
              }),
              SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL
            );
          }

          yield* loadReplicaDomain1();
          assert.strictEqual(replicaDomain1Loads, 1);

          yield* loadWorkerDomain1();
          assert.strictEqual(workerDomain1Loads, 2);

          yield* loadWorkerDomain2();
          assert.strictEqual(workerDomain2Loads, 1);

          replicaReady.invalidateOrganization(ORG_A);

          const orgInvalidated = yield* waitUntil(() =>
            Effect.gen(function* checkOrgInvalidation() {
              yield* loadWorkerDomain2();

              return workerDomain2Loads === 2;
            })
          );

          assert.isTrue(orgInvalidated);

          yield* loadWorkerOrgB();
          assert.strictEqual(workerOrgBLoads, 1);

          replicaReady.clear();

          const cleared = yield* waitUntil(() =>
            Effect.gen(function* checkClear() {
              yield* loadWorkerOrgB();

              return workerOrgBLoads === 2;
            })
          );

          assert.isTrue(cleared);

          const allChannelsPublished = yield* waitUntil(() =>
            Effect.sync(() => {
              const publishedChannels = new Set(
                published.map((item) => item.channel)
              );

              return (
                publishedChannels.has(IMAGE_CACHE_EVICT_CHANNEL) &&
                publishedChannels.has(TRACKING_CACHE_EVICT_CHANNEL) &&
                publishedChannels.has(SIGNUP_PAGE_CACHE_EVICT_CHANNEL) &&
                publishedChannels.has(SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL)
              );
            })
          );

          assert.isTrue(allChannelsPublished);
        } finally {
          yield* Scope.close(workerScope, Exit.void);
          yield* Scope.close(replicaScope, Exit.void);
        }
      })
  );

  vitestIt.live(
    "Redis cache invalidation passes through when unset, fails open on subscribe/publish errors, and filters own echoes",
    () =>
      Effect.gen(function* testCacheInvalidationGuards() {
        const captured = captureWarnings();

        const passthrough = yield* Effect.gen(function* checkPassthrough() {
          const images = yield* ImageCache;
          const tracking = yield* TrackingDomainCache;

          images.evict(ORG_A, IMG_A);
          tracking.invalidateOrganization(ORG_A);
          tracking.invalidateHost("track.example.com");
          tracking.clear();

          return true;
        }).pipe(
          Effect.provide(
            makeRedisCacheInvalidationLayer().pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  imageCacheLayer(),
                  trackingDomainCacheLayer(),
                  Layer.succeed(OptionalRedisClient, Option.none())
                )
              )
            )
          )
        );

        assert.isTrue(passthrough);

        const listeners = new Map<
          string,
          (message: string, ch: string) => void
        >();

        const subscriberHandle: RedisSubscriberHandle = {
          close: () => Promise.resolve(),
          subscribe: (channel, listener) => {
            listeners.set(channel, listener);

            return Promise.resolve();
          },
        };

        const failingPublishConnection: RedisConnection = {
          eval: () => Promise.reject(new Error("unused")),
          evalSha: () => Promise.reject(new Error("unused")),
          openSubscriber: () => Effect.succeed(subscriberHandle),
          publish: () =>
            Promise.reject(
              new Error(
                "ClientOfflineError redis://default:pubsub_secret@valkey:6379"
              )
            ),
        };

        const scope = yield* Scope.make();

        const context = yield* Layer.build(
          makeRedisCacheInvalidationLayer({ originId: "origin-local" }).pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                imageCacheLayer(),
                trackingDomainCacheLayer(),
                signupPageCacheLayer(),
                Layer.succeed(
                  OptionalRedisClient,
                  Option.some(failingPublishConnection)
                )
              )
            ),
            Layer.provide(captured.layer)
          )
        ).pipe(Scope.provide(scope));

        const imageCache = Context.get(context, ImageCache);
        const trackingCache = Context.get(context, TrackingDomainCache);
        const signupPageCache = Context.get(context, SignupPageCache);

        let imageLoads = 0;

        yield* imageCache.getOrLoad(ORG_A, IMG_A, () => {
          imageLoads += 1;

          return Effect.succeed({
            image: {
              body: new Uint8Array([1, 2, 3]),
              byteSize: 3,
              contentType: "image/png" as const,
              filename: "logo.png",
            },
            kind: "buffered" as const,
          });
        });

        assert.strictEqual(imageLoads, 1);

        const imageListener = listeners.get(IMAGE_CACHE_EVICT_CHANNEL);
        const trackingListener = listeners.get(TRACKING_CACHE_EVICT_CHANNEL);
        const signupListener = listeners.get(SIGNUP_PAGE_CACHE_EVICT_CHANNEL);

        assert.isDefined(imageListener);
        assert.isDefined(trackingListener);
        assert.isDefined(signupListener);

        imageListener?.("not valid json {{{", IMAGE_CACHE_EVICT_CHANNEL);
        imageListener?.(
          JSON.stringify({ imageId: "bad", orgId: "bad", originId: "other" }),
          IMAGE_CACHE_EVICT_CHANNEL
        );
        imageListener?.(
          JSON.stringify({
            imageId: IMG_A,
            orgId: ORG_A,
            originId: "origin-local",
          }),
          IMAGE_CACHE_EVICT_CHANNEL
        );

        assert.isDefined(yield* imageCache.get(ORG_A, IMG_A));

        imageCache.evict(ORG_A, IMG_A);
        assert.isUndefined(yield* imageCache.get(ORG_A, IMG_A));

        const loggedPublishFailure = yield* waitUntil(() =>
          Effect.sync(() =>
            captured.logs.some((line) =>
              line.includes("Redis cache invalidation publish failed")
            )
          )
        );

        assert.isTrue(loggedPublishFailure);
        assert.notInclude(captured.logs.join("\n"), "pubsub_secret");

        trackingCache.invalidateOrganization(ORG_A);
        trackingListener?.("invalid-json", TRACKING_CACHE_EVICT_CHANNEL);

        let signupLoads = 0;

        yield* signupPageCache.getOrLoad("acme-news", () =>
          Effect.sync(() => {
            signupLoads += 1;

            return Option.none();
          })
        );
        assert.strictEqual(signupLoads, 1);

        signupListener?.(
          JSON.stringify({
            kind: "slug",
            originId: "origin-remote",
            slug: "acme-news",
          }),
          SIGNUP_PAGE_CACHE_EVICT_CHANNEL
        );

        yield* signupPageCache.getOrLoad("acme-news", () =>
          Effect.sync(() => {
            signupLoads += 1;

            return Option.none();
          })
        );
        assert.strictEqual(signupLoads, 2);

        yield* Scope.close(scope, Exit.void);

        const failingSubscribeConnection: RedisConnection = {
          eval: () => Promise.reject(new Error("unused")),
          evalSha: () => Promise.reject(new Error("unused")),
          openSubscriber: () =>
            Effect.fail(
              new Error("ECONNREFUSED redis://default:sub_secret@valkey:6379")
            ),
          publish: () => Promise.resolve(0),
        };

        const openSubCaptured = captureWarnings();

        yield* Effect.gen(function* verifyFailOpenSubscriber() {
          const images = yield* ImageCache;
          images.evict(ORG_A, IMG_A);
        }).pipe(
          Effect.provide(
            makeRedisCacheInvalidationLayer().pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  imageCacheLayer(),
                  trackingDomainCacheLayer(),
                  Layer.succeed(
                    OptionalRedisClient,
                    Option.some(failingSubscribeConnection)
                  )
                )
              )
            )
          ),
          Effect.provide(openSubCaptured.layer)
        );

        assert.isAbove(openSubCaptured.logs.length, 0);
        assert.notInclude(openSubCaptured.logs.join("\n"), "sub_secret");
      })
  );

  vitestIt.live(
    "Redis billing guard invalidation ignores own echoes and malformed payloads, forwards remote invalidations, and fails open on publish errors",
    () =>
      Effect.gen(function* testBillingGuardInvalidation() {
        const captured = captureWarnings();
        const listeners = new Map<string, (message: string) => void>();

        const published: { readonly channel: string; readonly msg: string }[] =
          [];

        const subscriberHandle: RedisSubscriberHandle = {
          close: () => Promise.resolve(),
          subscribe: (channel, listener) => {
            listeners.set(channel, (msg) => {
              listener(msg, channel);
            });

            return Promise.resolve();
          },
        };

        const connection: RedisConnection = {
          eval: () => Promise.reject(new Error("unused")),
          evalSha: () => Promise.reject(new Error("unused")),
          openSubscriber: () => Effect.succeed(subscriberHandle),
          publish: (channel, msg) => {
            published.push({ channel, msg });

            return Promise.resolve(1);
          },
        };

        const invalidated: string[] = [];
        const scope = yield* Scope.make();

        const hooks = yield* makeRedisBillingGuardInvalidation(connection, {
          originId: "origin-a",
        }).pipe(Effect.provide(captured.layer), Scope.provide(scope));

        yield* hooks.registerRemoteInvalidator((id) => {
          invalidated.push(id);
        });

        const listener = listeners.get(BILLING_GUARD_CACHE_EVICT_CHANNEL);
        assert.isDefined(listener);

        const accountId = "bac_01jq8m4k9v2x7m3n5p8q1r2s3t";

        listener?.("not-json");
        listener?.(
          JSON.stringify({ billingAccountId: "bad", originId: "origin-b" })
        );
        listener?.(
          JSON.stringify({ billingAccountId: accountId, originId: "origin-a" })
        );

        assert.deepStrictEqual(invalidated, []);

        listener?.(
          JSON.stringify({ billingAccountId: accountId, originId: "origin-b" })
        );

        assert.deepStrictEqual(invalidated, [accountId]);

        hooks.onInvalidateAccount(accountId);

        const didPublish = yield* waitUntil(() =>
          Effect.sync(() => published.length === 1)
        );

        assert.isTrue(didPublish);
        assert.strictEqual(
          published[0]?.channel,
          BILLING_GUARD_CACHE_EVICT_CHANNEL
        );
        assert.include(published[0]?.msg ?? "", accountId);
        assert.include(published[0]?.msg ?? "", "origin-a");

        yield* Scope.close(scope, Exit.void);

        const failCaptured = captureWarnings();
        const failScope = yield* Scope.make();

        const failingConnection: RedisConnection = {
          eval: () => Promise.reject(new Error("unused")),
          evalSha: () => Promise.reject(new Error("unused")),
          openSubscriber: () => Effect.succeed(subscriberHandle),
          publish: () =>
            Promise.reject(new Error("redis://user:pub_secret@valkey:6379")),
        };

        const failHooks = yield* makeRedisBillingGuardInvalidation(
          failingConnection,
          { originId: "origin-c" }
        ).pipe(Effect.provide(failCaptured.layer), Scope.provide(failScope));

        failHooks.onInvalidateAccount(accountId);

        const logged = yield* waitUntil(() =>
          Effect.sync(() =>
            failCaptured.logs.some((line) =>
              line.includes("Redis billing guard invalidation publish failed")
            )
          )
        );

        assert.isTrue(logged);
        assert.notInclude(failCaptured.logs.join("\n"), "pub_secret");

        yield* Scope.close(failScope, Exit.void);
      })
  );

  vitestIt.live(
    "Redis billing guard invalidation honors commandTimeoutMs and closes the subscriber socket on subscribe timeout or failure",
    () =>
      Effect.gen(function* testBillingGuardSubscriberCleanup() {
        const captured = captureWarnings();
        let timeoutCloses = 0;

        const timeoutSubscriber: RedisSubscriberHandle = {
          close: () => {
            timeoutCloses += 1;

            return Promise.resolve();
          },
          subscribe: async () => {
            await delay(500);
          },
        };

        const timeoutConnection: RedisConnection = {
          eval: () => Promise.reject(new Error("unused")),
          evalSha: () => Promise.reject(new Error("unused")),
          openSubscriber: () => Effect.succeed(timeoutSubscriber),
          publish: () => Promise.resolve(0),
        };

        const timeoutScope = yield* Scope.make();

        const timeoutHooks = yield* makeRedisBillingGuardInvalidation(
          timeoutConnection,
          { commandTimeoutMs: 40, originId: "origin-timeout" }
        ).pipe(Effect.provide(captured.layer), Scope.provide(timeoutScope));

        yield* timeoutHooks
          .registerRemoteInvalidator(Fn.constVoid)
          .pipe(Effect.provide(captured.layer));

        assert.strictEqual(timeoutCloses, 1);
        assert.isTrue(
          captured.logs.some((line) => line.includes("timed out after 40ms"))
        );

        yield* Scope.close(timeoutScope, Exit.void);

        const failCaptured = captureWarnings();
        let failCloses = 0;

        const failingSubscriber: RedisSubscriberHandle = {
          close: () => {
            failCloses += 1;

            return Promise.resolve();
          },
          subscribe: () =>
            Promise.reject(
              new Error("SUBSCRIBE failed redis://user:sub_leak@valkey:6379")
            ),
        };

        const failConnection: RedisConnection = {
          eval: () => Promise.reject(new Error("unused")),
          evalSha: () => Promise.reject(new Error("unused")),
          openSubscriber: () => Effect.succeed(failingSubscriber),
          publish: () => Promise.resolve(0),
        };

        const failScope = yield* Scope.make();

        const failHooks = yield* makeRedisBillingGuardInvalidation(
          failConnection,
          { commandTimeoutMs: 100, originId: "origin-fail" }
        ).pipe(Effect.provide(failCaptured.layer), Scope.provide(failScope));

        yield* failHooks
          .registerRemoteInvalidator(Fn.constVoid)
          .pipe(Effect.provide(failCaptured.layer));

        assert.strictEqual(failCloses, 1);
        assert.notInclude(failCaptured.logs.join("\n"), "sub_leak");

        yield* Scope.close(failScope, Exit.void);
      })
  );
});

const IntegrationDepsLive = Layer.mergeAll(PostgresLive, ValkeyLive);

layer(IntegrationDepsLive, { timeout: "2 minutes" })(
  "Redis backend integration against real Valkey and Postgres",
  (it) => {
    it.effect(
      "enforces atomic fixed-window rate limits, concurrent bursts, window resets, and immortal-key TTL healing",
      () =>
        Effect.gen(function* testRealRateLimiter() {
          const redisUrl = yield* ValkeyUrl;

          const rateLimiterLayer = RateLimiterRedisLive.pipe(
            Layer.provide(makeRedisClientLive(Redacted.make(redisUrl)))
          );

          yield* Effect.gen(function* runRateLimiterChecks() {
            const limiter = yield* RateLimiter;
            const rule = { max: 2, window: Duration.seconds(60) };
            const key = `basic:${Date.now()}`;

            const first = yield* limiter.consume(key, rule);
            assert.isTrue(first.allowed);
            assert.strictEqual(first.limit, 2);
            assert.strictEqual(first.remaining, 1);
            assert.isAbove(first.resetSeconds, 0);
            assert.isAtMost(first.resetSeconds, 60);

            const second = yield* limiter.consume(key, rule);
            assert.isTrue(second.allowed);
            assert.strictEqual(second.remaining, 0);

            const third = yield* limiter.consume(key, rule);
            assert.isFalse(third.allowed);

            if (!third.allowed) {
              assert.strictEqual(third.remaining, 0);
              assert.isAbove(third.resetSeconds, 0);
              assert.isAtMost(third.resetSeconds, 60);
              assert.isAbove(Duration.toMillis(third.retryAfter), 0);
              assert.isAtMost(Duration.toMillis(third.retryAfter), 60_000);
            }

            const burstKey = `burst:${Date.now()}`;
            const burstRule = { max: 5, window: Duration.seconds(60) };

            const burstResults = yield* Effect.all(
              Array.from({ length: 20 }, () =>
                limiter.consume(burstKey, burstRule)
              ),
              { concurrency: "unbounded" }
            );

            const allowedCount = burstResults.filter(
              (result) => result.allowed
            ).length;

            assert.strictEqual(allowedCount, 5);

            const resetKey = `reset:${Date.now()}`;
            const shortRule = { max: 1, window: Duration.millis(250) };

            assert.isTrue(
              (yield* limiter.consume(resetKey, shortRule)).allowed
            );
            assert.isFalse(
              (yield* limiter.consume(resetKey, shortRule)).allowed
            );

            yield* sleepRealMs(320);

            const afterReset = yield* limiter.consume(resetKey, shortRule);
            assert.isTrue(afterReset.allowed);
            assert.strictEqual(afterReset.remaining, 0);

            const immortalKey = `immortal:${Date.now()}`;

            const beforeTtl = yield* withRawRedis(redisUrl, async (raw) => {
              await raw.set(`${RATE_LIMIT_KEY_PREFIX}${immortalKey}`, "1");

              return raw.pTTL(`${RATE_LIMIT_KEY_PREFIX}${immortalKey}`);
            });

            assert.strictEqual(beforeTtl, -1);

            const healed = yield* limiter.consume(immortalKey, {
              max: 5,
              window: Duration.seconds(30),
            });

            assert.isTrue(healed.allowed);
            assert.strictEqual(healed.remaining, 3);

            const healedTtl = yield* withRawRedis(redisUrl, (raw) =>
              raw.pTTL(`${RATE_LIMIT_KEY_PREFIX}${immortalKey}`)
            );

            assert.isAbove(healedTtl, 0);
            assert.isAtMost(healedTtl, 30_000);

            yield* withRawRedis(redisUrl, (raw) => raw.scriptFlush());

            const afterScriptFlush = yield* limiter.consume(
              `noscript:${Date.now()}`,
              { max: 2, window: Duration.seconds(30) }
            );

            assert.isTrue(afterScriptFlush.allowed);
            assert.strictEqual(afterScriptFlush.remaining, 1);

            assert.strictEqual(yield* pruneExpiredRateLimits, 0);
          }).pipe(Effect.provide(rateLimiterLayer));
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- exercises real Valkey container including 250ms fixed-window expiry.
      30_000
    );

    it.effect(
      "paces concurrent send_slots with exact Postgres math parity, sets bounded PX TTLs, and honors RATE_LIMITER_BACKEND overrides in PostgresPortsLive",
      () =>
        Effect.gen(function* testSendSlotsAndPostgresPorts() {
          const pgUrl = yield* emptyDatabase;
          const redisUrl = yield* ValkeyUrl;

          yield* migrateOnBoot.pipe(Effect.provide(envFor(pgUrl)));

          const seeded = yield* Effect.gen(function* seedOrgAndConnection() {
            const sql = yield* SqlClient.SqlClient;
            const orgId = yield* newOrganizationId;
            const otherOrgId = yield* newOrganizationId;
            const connId = yield* newProviderConnectionId;
            const connBatchId = yield* newProviderConnectionId;
            const fractionalConnId = yield* newProviderConnectionId;
            const foreignConnId = yield* newProviderConnectionId;
            const unseededConnId = yield* newProviderConnectionId;
            const userId = UserIdSchema.make("usr_redis_send_slots_test");

            yield* sql`
              insert into users (id, name, email, email_verified)
              values (${userId}, 'Ada', 'ada@example.com', true)
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${orgId}, 'Acme'), (${otherOrgId}, 'Other Org')
            `;
            yield* sql`
              insert into provider_connections (
                id, organization_id, name, provider, from_email, settings, emails_per_minute
              )
              values
                (
                  ${connId}, ${orgId}, 'SMTP', 'smtp', 'news@example.com',
                  '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb,
                  600
                ),
                (
                  ${connBatchId}, ${orgId}, 'SMTP Batch', 'smtp', 'batch@example.com',
                  '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb,
                  600
                ),
                (
                  ${fractionalConnId}, ${orgId}, 'SMTP Fractional', 'smtp', 'frac@example.com',
                  '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb,
                  700
                ),
                (
                  ${foreignConnId}, ${otherOrgId}, 'Foreign SMTP', 'smtp', 'foreign@example.com',
                  '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb,
                  600
                )
            `;

            return {
              connBatchId,
              connId,
              foreignConnId,
              fractionalConnId,
              orgId,
              unseededConnId,
            };
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                PgClient.layer({ url: Redacted.make(pgUrl) }),
                SecureRandom.layerWebCrypto
              )
            )
          );

          const baseTime = DateTime.makeUnsafe("2026-12-24T10:00:00.000Z");

          const autoRedisResult = yield* Effect.gen(
            function* verifyAutoRedisPorts() {
              const limiter = yield* RateLimiter;
              const connections = yield* ProviderConnections;
              const sql = yield* SqlClient.SqlClient;

              const rl1 = yield* limiter.consume("auto:rl", {
                max: 1,
                window: Duration.seconds(60),
              });

              const rl2 = yield* limiter.consume("auto:rl", {
                max: 1,
                window: Duration.seconds(60),
              });

              const concurrentSlots = yield* Effect.all(
                Array.from({ length: 10 }, () =>
                  connections.takeSendSlot(
                    seeded.connId,
                    Duration.millis(100),
                    baseTime
                  )
                ),
                { concurrency: "unbounded" }
              ).pipe(Effect.provide(withOrg(seeded.orgId)));

              const lease1 = yield* connections
                .takeSendSlots(
                  seeded.connBatchId,
                  Duration.millis(100),
                  4,
                  baseTime
                )
                .pipe(Effect.provide(withOrg(seeded.orgId)));

              const lease2 = yield* connections
                .takeSendSlots(
                  seeded.connBatchId,
                  Duration.millis(100),
                  3,
                  baseTime
                )
                .pipe(Effect.provide(withOrg(seeded.orgId)));

              const fractionalStep = Duration.millis(60_000 / 700);
              const fractionalSlots: number[] = [];

              for (let idx = 0; idx < 7; idx += 1) {
                const slot = yield* connections
                  .takeSendSlot(
                    seeded.fractionalConnId,
                    fractionalStep,
                    baseTime
                  )
                  .pipe(Effect.provide(withOrg(seeded.orgId)));

                if (Option.isSome(slot)) {
                  fractionalSlots.push(
                    DateTime.toEpochMillis(slot.value) -
                      DateTime.toEpochMillis(baseTime)
                  );
                }
              }

              const missingSingle = yield* connections
                .takeSendSlot(
                  seeded.unseededConnId,
                  Duration.millis(100),
                  baseTime
                )
                .pipe(Effect.provide(withOrg(seeded.orgId)));

              const missingBatch = yield* connections
                .takeSendSlots(
                  seeded.unseededConnId,
                  Duration.millis(100),
                  2,
                  baseTime
                )
                .pipe(Effect.provide(withOrg(seeded.orgId)));

              const foreignSingle = yield* connections
                .takeSendSlot(
                  seeded.foreignConnId,
                  Duration.millis(100),
                  baseTime
                )
                .pipe(Effect.provide(withOrg(seeded.orgId)));

              const foreignBatch = yield* connections
                .takeSendSlots(
                  seeded.foreignConnId,
                  Duration.millis(100),
                  2,
                  baseTime
                )
                .pipe(Effect.provide(withOrg(seeded.orgId)));

              const [rlRow] = yield* sql<{ readonly count: number }>`
                select count(*)::int as count from rate_limits
              `;

              const [slotRow] = yield* sql<{ readonly count: number }>`
                select count(*)::int as count from send_slots
              `;

              return {
                connBatchId: seeded.connBatchId,
                concurrentSlots,
                foreignBatch,
                foreignConnId: seeded.foreignConnId,
                foreignSingle,
                fractionalSlots,
                lease1,
                lease2,
                missingBatch,
                missingSingle,
                pgRateLimitRows: rlRow?.count ?? -1,
                pgSendSlotRows: slotRow?.count ?? -1,
                rl1Allowed: rl1.allowed,
                rl2Allowed: rl2.allowed,
                unseededConnId: seeded.unseededConnId,
              };
            }
          ).pipe(
            Effect.provide(
              PostgresPortsLive.pipe(
                Layer.provide(envFor(pgUrl, { REDIS_URL: redisUrl }))
              )
            )
          );

          assert.isTrue(autoRedisResult.rl1Allowed);
          assert.isFalse(autoRedisResult.rl2Allowed);
          assert.strictEqual(autoRedisResult.pgRateLimitRows, 0);
          assert.strictEqual(autoRedisResult.pgSendSlotRows, 0);
          assert.isTrue(Option.isNone(autoRedisResult.missingSingle));
          assert.isTrue(Option.isNone(autoRedisResult.missingBatch));
          assert.isTrue(Option.isNone(autoRedisResult.foreignSingle));
          assert.isTrue(Option.isNone(autoRedisResult.foreignBatch));

          const rejectedKeys = yield* withRawRedis(redisUrl, async (raw) => [
            await raw.get(
              `${SEND_SLOT_KEY_PREFIX}${autoRedisResult.unseededConnId}`
            ),
            await raw.get(
              `${SEND_SLOT_KEY_PREFIX}${autoRedisResult.foreignConnId}`
            ),
          ]);

          assert.deepStrictEqual(rejectedKeys, [null, null]);

          const sortedOffsets = autoRedisResult.concurrentSlots
            .flatMap((slot) =>
              Option.isSome(slot)
                ? [
                    DateTime.toEpochMillis(slot.value) -
                      DateTime.toEpochMillis(baseTime),
                  ]
                : []
            )
            .toSorted((left, right) => left - right);

          assert.deepStrictEqual(
            sortedOffsets,
            [0, 100, 200, 300, 400, 500, 600, 700, 800, 900]
          );

          assert.isTrue(Option.isSome(autoRedisResult.lease1));
          assert.isTrue(Option.isSome(autoRedisResult.lease2));

          if (
            Option.isSome(autoRedisResult.lease1) &&
            Option.isSome(autoRedisResult.lease2)
          ) {
            assert.strictEqual(autoRedisResult.lease1.value.count, 4);
            assert.strictEqual(
              DateTime.toEpochMillis(autoRedisResult.lease1.value.firstSlot),
              DateTime.toEpochMillis(baseTime)
            );
            assert.strictEqual(autoRedisResult.lease2.value.count, 3);
            assert.strictEqual(
              DateTime.toEpochMillis(autoRedisResult.lease2.value.firstSlot),
              DateTime.toEpochMillis(baseTime) + 400
            );
          }

          assert.strictEqual(autoRedisResult.fractionalSlots.length, 7);
          assert.strictEqual(autoRedisResult.fractionalSlots[0], 0);
          assert.strictEqual(
            autoRedisResult.fractionalSlots[6],
            Math.floor((60_000 / 700) * 6)
          );

          const ttl = yield* withRawRedis(redisUrl, (raw) =>
            raw.pTTL(`${SEND_SLOT_KEY_PREFIX}${autoRedisResult.connBatchId}`)
          );

          assert.isAbove(ttl, 55_000);
          assert.isAtMost(ttl, 65_000);

          const explicitPostgresRows = yield* Effect.gen(
            function* checkExplicitPostgresRateLimiter() {
              const limiter = yield* RateLimiter;
              const sql = yield* SqlClient.SqlClient;

              yield* limiter.consume("explicit:pg", {
                max: 5,
                window: Duration.seconds(60),
              });

              const [row] = yield* sql<{ readonly count: number }>`
                select count(*)::int as count from rate_limits where key = 'explicit:pg'
              `;

              return row?.count ?? 0;
            }
          ).pipe(
            Effect.provide(
              PostgresPortsLive.pipe(
                Layer.provide(
                  envFor(pgUrl, {
                    RATE_LIMITER_BACKEND: "postgres",
                    REDIS_URL: redisUrl,
                  })
                )
              )
            )
          );

          assert.strictEqual(explicitPostgresRows, 1);

          const explicitMemoryCheck = yield* Effect.gen(
            function* checkExplicitMemoryRateLimiter() {
              const limiter = yield* RateLimiter;
              const sql = yield* SqlClient.SqlClient;

              yield* limiter.consume("explicit:mem", {
                max: 1,
                window: Duration.seconds(60),
              });

              const denied = yield* limiter.consume("explicit:mem", {
                max: 1,
                window: Duration.seconds(60),
              });

              const [row] = yield* sql<{ readonly count: number }>`
                select count(*)::int as count from rate_limits where key = 'explicit:mem'
              `;

              return { denied: !denied.allowed, pgRows: row?.count ?? -1 };
            }
          ).pipe(
            Effect.provide(
              PostgresPortsLive.pipe(
                Layer.provide(
                  envFor(pgUrl, {
                    RATE_LIMITER_BACKEND: "memory",
                    REDIS_URL: redisUrl,
                  })
                )
              )
            )
          );

          assert.isTrue(explicitMemoryCheck.denied);
          assert.strictEqual(explicitMemoryCheck.pgRows, 0);

          const memRedisVal = yield* withRawRedis(redisUrl, (raw) =>
            raw.get(`${RATE_LIMIT_KEY_PREFIX}explicit:mem`)
          );

          assert.isNull(memRedisVal);
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- runs Postgres migrations and concurrent Valkey integration assertions.
      30_000
    );

    it.effect(
      "broadcasts ImageCache and TrackingDomainCache invalidations across independent replicas over Redis Pub/Sub",
      () =>
        Effect.gen(function* testCrossReplicaPubSub() {
          const redisUrl = yield* ValkeyUrl;
          const scopeA = yield* Scope.make();
          const scopeB = yield* Scope.make();

          const buildReplica = (originId: string) =>
            makeRedisCacheInvalidationLayer({ originId }).pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  imageCacheLayer(),
                  trackingDomainCacheLayer(),
                  makeRedisClientLive(Redacted.make(redisUrl))
                )
              )
            );

          try {
            const replicaA = yield* Layer.build(buildReplica("replica-a")).pipe(
              Scope.provide(scopeA)
            );

            const replicaB = yield* Layer.build(buildReplica("replica-b")).pipe(
              Scope.provide(scopeB)
            );

            const imageA = Context.get(replicaA, ImageCache);
            const imageB = Context.get(replicaB, ImageCache);
            const trackingA = Context.get(replicaA, TrackingDomainCache);
            const trackingB = Context.get(replicaB, TrackingDomainCache);

            const orgId = yield* newOrganizationId.pipe(
              Effect.provide(SecureRandom.layerWebCrypto)
            );

            const imageId = yield* newImageId.pipe(
              Effect.provide(SecureRandom.layerWebCrypto)
            );

            const sampleImage = {
              image: {
                body: new Uint8Array([9, 8, 7]),
                byteSize: 3,
                contentType: "image/png" as const,
                filename: "banner.png",
              },
              kind: "buffered" as const,
            };

            yield* imageA.getOrLoad(orgId, imageId, () =>
              Effect.succeed(sampleImage)
            );
            yield* imageB.getOrLoad(orgId, imageId, () =>
              Effect.succeed(sampleImage)
            );

            assert.isDefined(yield* imageA.get(orgId, imageId));
            assert.isDefined(yield* imageB.get(orgId, imageId));

            imageA.evict(orgId, imageId);
            assert.isUndefined(yield* imageA.get(orgId, imageId));

            yield* imageA.getOrLoad(orgId, imageId, () =>
              Effect.succeed(sampleImage)
            );

            const evictedOnB = yield* waitUntil(() =>
              imageB
                .get(orgId, imageId)
                .pipe(Effect.map((v) => v === undefined))
            );

            assert.isTrue(evictedOnB);
            assert.isDefined(yield* imageA.get(orgId, imageId));

            let orgBLoads = 0;
            let host1BLoads = 0;
            let host2BLoads = 0;

            const loadOrgB = () =>
              trackingB.getOrLoadOrgTrackingDomain(orgId, () =>
                Effect.sync(() => {
                  orgBLoads += 1;

                  return Option.some({
                    domain: "track.replica.example",
                    verifiedAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
                  });
                })
              );

            const loadHost1B = () =>
              trackingB.getOrLoadTlsAllowed("host1.replica.example", () =>
                Effect.sync(() => {
                  host1BLoads += 1;

                  return true;
                })
              );

            const loadHost2B = () =>
              trackingB.getOrLoadTlsAllowed("host2.replica.example", () =>
                Effect.sync(() => {
                  host2BLoads += 1;

                  return true;
                })
              );

            yield* loadOrgB();
            yield* loadHost1B();
            yield* loadHost2B();
            assert.strictEqual(orgBLoads, 1);
            assert.strictEqual(host1BLoads, 1);
            assert.strictEqual(host2BLoads, 1);

            trackingA.invalidateHost("host1.replica.example");

            const host1EvictedOnB = yield* waitUntil(() =>
              Effect.gen(function* probeHost1() {
                const before = host1BLoads;
                yield* loadHost1B();

                return host1BLoads > before;
              })
            );

            assert.isTrue(host1EvictedOnB);

            const host2BeforeCheck = host2BLoads;
            yield* loadHost2B();
            assert.strictEqual(host2BLoads, host2BeforeCheck);

            trackingA.invalidateOrganization(orgId);

            const orgEvictedOnB = yield* waitUntil(() =>
              Effect.gen(function* probeOrg() {
                const before = orgBLoads;
                yield* loadOrgB();

                return orgBLoads > before;
              })
            );

            assert.isTrue(orgEvictedOnB);

            const host2BeforeClear = host2BLoads;
            yield* loadHost2B();
            assert.isAbove(host2BLoads, host2BeforeClear);

            yield* loadOrgB();
            const orgCountBeforeClear = orgBLoads;
            trackingA.clear();

            const clearedOnB = yield* waitUntil(() =>
              Effect.gen(function* probeClear() {
                yield* loadOrgB();

                return orgBLoads > orgCountBeforeClear;
              })
            );

            assert.isTrue(clearedOnB);
          } finally {
            yield* Scope.close(scopeA, Exit.void);
            yield* Scope.close(scopeB, Exit.void);
          }
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- exercises two independent Pub/Sub replica connections against Valkey.
      30_000
    );

    it.effect(
      "fails closed on rate limits, falls back to Postgres send_slots, and shuts down cleanly during a live Valkey outage",
      () =>
        Effect.gen(function* testLiveOutage() {
          const pgUrl = yield* emptyDatabase;

          yield* migrateOnBoot.pipe(Effect.provide(envFor(pgUrl)));

          const seeded = yield* Effect.gen(function* seedConnection() {
            const sql = yield* SqlClient.SqlClient;
            const orgId = yield* newOrganizationId;
            const connId = yield* newProviderConnectionId;

            yield* sql`
              insert into organizations (id, name)
              values (${orgId}, 'Outage Org')
            `;
            yield* sql`
              insert into provider_connections (
                id, organization_id, name, provider, from_email, settings, emails_per_minute
              )
              values (
                ${connId}, ${orgId}, 'SMTP', 'smtp', 'ops@example.com',
                '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb,
                600
              )
            `;

            return { connId, orgId };
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                PgClient.layer({ url: Redacted.make(pgUrl) }),
                SecureRandom.layerWebCrypto
              )
            )
          );

          const ephemeralValkey = yield* Effect.promise(() =>
            startValkeyContainer()
          );

          const ephemeralUrl = valkeyUrlOf(ephemeralValkey);
          const scope = yield* Scope.make();
          let stopped = false;

          try {
            const context = yield* Layer.build(
              PostgresPortsLive.pipe(
                Layer.provide(envFor(pgUrl, { REDIS_URL: ephemeralUrl }))
              )
            ).pipe(Scope.provide(scope));

            const limiter = Context.get(context, RateLimiter);
            const connections = Context.get(context, ProviderConnections);
            const sql = Context.get(context, SqlClient.SqlClient);

            const healthyDecision = yield* limiter.consume("outage:key", {
              max: 5,
              window: Duration.seconds(60),
            });

            assert.isTrue(healthyDecision.allowed);

            yield* Effect.promise(() => ephemeralValkey.stop());
            stopped = true;

            const outageDecision = yield* limiter.consume("outage:key", {
              max: 5,
              window: Duration.seconds(60),
            });

            assert.isFalse(outageDecision.allowed);

            if (!outageDecision.allowed) {
              assert.strictEqual(
                Duration.toMillis(outageDecision.retryAfter),
                1000
              );
            }

            const now = DateTime.makeUnsafe("2026-12-24T12:30:00.000Z");

            const fallbackSlot = yield* connections
              .takeSendSlot(seeded.connId, Duration.millis(100), now)
              .pipe(Effect.provide(withOrg(seeded.orgId)));

            assert.isTrue(Option.isSome(fallbackSlot));

            if (Option.isSome(fallbackSlot)) {
              assert.strictEqual(
                DateTime.toEpochMillis(fallbackSlot.value),
                DateTime.toEpochMillis(now)
              );
            }

            const [pgSlotRow] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count from send_slots
            `;

            assert.strictEqual(pgSlotRow?.count, 1);

            const closeStart = Date.now();
            yield* Scope.close(scope, Exit.void);
            assert.isBelow(Date.now() - closeStart, 5000);
          } finally {
            yield* Scope.close(scope, Exit.void).pipe(Effect.ignore);

            if (!stopped) {
              yield* Effect.promise(() => ephemeralValkey.stop()).pipe(
                Effect.ignore
              );
            }
          }
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- starts and stops a dedicated Valkey container mid-test to verify live outage behavior.
      45_000
    );

    it.effect(
      "keeps the main Redis command client alive across idle windows longer than socketTimeout via pingInterval",
      () =>
        Effect.gen(function* testIdleKeepalive() {
          const redisUrl = yield* ValkeyUrl;
          const captured = captureWarnings();

          const decision = yield* Effect.gen(function* runIdleCheck() {
            const limiter = yield* RateLimiter;

            const first = yield* limiter.consume("idle:keepalive", {
              max: 5,
              window: Duration.seconds(60),
            });

            assert.isTrue(first.allowed);

            yield* Effect.promise(() => delay(550));

            return yield* limiter.consume("idle:keepalive", {
              max: 5,
              window: Duration.seconds(60),
            });
          }).pipe(
            Effect.provide(
              RateLimiterRedisLive.pipe(
                Layer.provide(
                  makeRedisClientLive(Redacted.make(redisUrl), {
                    socketTimeoutMs: 200,
                  })
                )
              )
            ),
            Effect.provide(captured.layer)
          );

          assert.isTrue(decision.allowed);
          assert.strictEqual(decision.remaining, 3);
          assert.deepStrictEqual(captured.logs, []);
        })
    );

    it.effect(
      "wires OptionalRedisClient into BillingAccountsBatchedOverrideLive inside makePostgresPortsLive({ batchedBillingAccounts: true })",
      () =>
        Effect.gen(function* testPostgresPortsLiveBillingGuardWiring() {
          const pgUrl = yield* emptyDatabase;
          const redisUrl = yield* ValkeyUrl;

          yield* migrateOnBoot.pipe(Effect.provide(envFor(pgUrl)));

          const readNumSub = () =>
            Effect.promise(async () => {
              const client = createClient({ url: redisUrl });
              await client.connect();

              try {
                const reply = await client.sendCommand([
                  "PUBSUB",
                  "NUMSUB",
                  BILLING_GUARD_CACHE_EVICT_CHANNEL,
                ]);

                if (Array.isArray(reply)) {
                  return Number(reply[1] ?? 0);
                }

                return 0;
              } finally {
                await client.close();
              }
            });

          const baseline = yield* readNumSub();
          const scope = yield* Scope.make();

          try {
            const ctx = yield* Layer.build(
              makePostgresPortsLive({ batchedBillingAccounts: true }).pipe(
                Layer.provide(envFor(pgUrl, { REDIS_URL: redisUrl }))
              )
            ).pipe(Scope.provide(scope));

            const maybeRedis = Context.get(ctx, OptionalRedisClient);
            assert.isTrue(Option.isSome(maybeRedis));

            const subscribed = yield* waitUntil(() =>
              readNumSub().pipe(Effect.map((count) => count > baseline))
            );

            assert.isTrue(subscribed);
          } finally {
            yield* Scope.close(scope, Exit.void);
          }

          const afterClose = yield* waitUntil(() =>
            readNumSub().pipe(Effect.map((count) => count <= baseline))
          );

          assert.isTrue(afterClose);
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- boots PostgresPortsLive against migrated Postgres and subscribes/unsubscribes on Valkey Pub/Sub.
      30_000
    );
  }
);
