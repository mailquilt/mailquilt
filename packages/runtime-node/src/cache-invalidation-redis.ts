import { randomUUID } from "node:crypto";

import {
  ImageCache,
  SendingDomainReadyCache,
  sendingDomainReadyCacheLayer,
  SignupPageCache,
  TrackingDomainCache,
} from "@repo/core";
import type {
  ImageCacheService,
  SendingDomainReadyCacheService,
  SignupPageCacheService,
  TrackingDomainCacheService,
} from "@repo/core";
import {
  BillingAccountIdSchema,
  ImageIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import {
  Context,
  Duration,
  Effect,
  Function as Fn,
  Layer,
  Option,
  Schema,
} from "effect";

import {
  OptionalRedisClient,
  REDIS_COMMAND_TIMEOUT_MS,
  scrubRedisError,
} from "./redis.ts";
import type { RedisConnection } from "./redis.ts";

/** Redis Pub/Sub channel for cross-replica `ImageCache` evictions. */
export const IMAGE_CACHE_EVICT_CHANNEL = "mailquilt:cache:image:evict";

/** Redis Pub/Sub channel for cross-replica `TrackingDomainCache` invalidations. */
export const TRACKING_CACHE_EVICT_CHANNEL = "mailquilt:cache:tracking:evict";

/** Redis Pub/Sub channel for cross-replica `SignupPageCache` invalidations. */
export const SIGNUP_PAGE_CACHE_EVICT_CHANNEL =
  "mailquilt:cache:signup-page:evict";

/** Redis Pub/Sub channel for cross-replica `SendingDomainReadyCache` invalidations. */
export const SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL =
  "mailquilt:cache:sending-domain-ready:evict";

/** Redis Pub/Sub channel for cross-replica Billing Account guard-cache invalidations. */
export const BILLING_GUARD_CACHE_EVICT_CHANNEL =
  "mailquilt:cache:billing-guard:evict";

/** Redis Pub/Sub channel for cross-replica Organization suppression hash key evictions (ADR 0049). */
export const SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL =
  "mailquilt:cache:suppression-hash-key:evict";

const BillingGuardEvictMessageSchema = Schema.Struct({
  billingAccountId: BillingAccountIdSchema,
  originId: Schema.String,
});

const decodeBillingGuardEvictMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(BillingGuardEvictMessageSchema)
);

const SuppressionHashKeyEvictMessageSchema = Schema.Struct({
  organizationId: OrganizationIdSchema,
  originId: Schema.String,
});

const decodeSuppressionHashKeyEvictMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(SuppressionHashKeyEvictMessageSchema)
);

const ImageEvictMessageSchema = Schema.Union([
  Schema.Struct({
    imageId: ImageIdSchema,
    orgId: OrganizationIdSchema,
    originId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("organization"),
    orgId: OrganizationIdSchema,
    originId: Schema.String,
  }),
]);

const TrackingEvictMessageSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("organization"),
    organizationId: OrganizationIdSchema,
    originId: Schema.String,
  }),
  Schema.Struct({
    hostname: Schema.String,
    kind: Schema.Literal("host"),
    originId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("clear"),
    originId: Schema.String,
  }),
]);

const SignupPageEvictMessageSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("slug"),
    originId: Schema.String,
    slug: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("organization"),
    organizationId: OrganizationIdSchema,
    originId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("clear"),
    originId: Schema.String,
  }),
]);

const SendingDomainReadyEvictMessageSchema = Schema.Union([
  Schema.Struct({
    domain: Schema.String,
    kind: Schema.Literal("domain"),
    organizationId: OrganizationIdSchema,
    originId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("organization"),
    organizationId: OrganizationIdSchema,
    originId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("clear"),
    originId: Schema.String,
  }),
]);

type CacheInvalidationPayload =
  | typeof ImageEvictMessageSchema.Type
  | typeof SendingDomainReadyEvictMessageSchema.Type
  | typeof SignupPageEvictMessageSchema.Type
  | typeof TrackingEvictMessageSchema.Type;

const decodeImageEvictMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(ImageEvictMessageSchema)
);

const decodeTrackingEvictMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(TrackingEvictMessageSchema)
);

const decodeSignupPageEvictMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(SignupPageEvictMessageSchema)
);

const decodeSendingDomainReadyEvictMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(SendingDomainReadyEvictMessageSchema)
);

const dispatchSendingDomainReadyMessage = (
  raw: string,
  originId: string,
  cache: SendingDomainReadyCacheService
) => {
  const decoded = decodeSendingDomainReadyEvictMessage(raw);

  if (Option.isNone(decoded) || decoded.value.originId === originId) {
    return;
  }

  if (decoded.value.kind === "domain") {
    cache.invalidateDomain(decoded.value.organizationId, decoded.value.domain);

    return;
  }

  if (decoded.value.kind === "organization") {
    cache.invalidateOrganization(decoded.value.organizationId);

    return;
  }

  cache.clear();
};

const makeBestEffortPublisher =
  (
    connection: RedisConnection,
    commandTimeoutMs: number,
    runFork: ReturnType<typeof Effect.runForkWith<never>>,
    isClosing: () => boolean
  ) =>
  (channel: string, payload: CacheInvalidationPayload) => {
    if (isClosing()) {
      return;
    }

    const serialized = JSON.stringify(payload);

    runFork(
      Effect.tryPromise({
        catch: (cause) => cause,
        try: (signal) => connection.publish(channel, serialized, signal),
      }).pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(commandTimeoutMs),
          orElse: () =>
            Effect.fail(
              new Error("Redis cache invalidation publish timed out")
            ),
        }),
        Effect.matchEffect({
          onFailure: (error) =>
            isClosing()
              ? Effect.void
              : Effect.logWarning(
                  "Redis cache invalidation publish failed; relying on local cache TTLs"
                ).pipe(
                  Effect.annotateLogs({
                    channel,
                    reason: scrubRedisError(error),
                  })
                ),
          onSuccess: () => Effect.void,
        })
      )
    );
  };

const wrapSendingDomainReadyCache = (
  localCache: SendingDomainReadyCacheService,
  originId: string,
  publishBestEffort: (
    channel: string,
    payload: CacheInvalidationPayload
  ) => void
) =>
  ({
    checkOrLoad: localCache.checkOrLoad,
    clear: () => {
      localCache.clear();
      publishBestEffort(SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL, {
        kind: "clear",
        originId,
      });
    },
    invalidateDomain: (organizationId, domain) => {
      localCache.invalidateDomain(organizationId, domain);
      publishBestEffort(SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL, {
        domain,
        kind: "domain",
        organizationId,
        originId,
      });
    },
    invalidateOrganization: (organizationId) => {
      localCache.invalidateOrganization(organizationId);
      publishBestEffort(SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL, {
        kind: "organization",
        organizationId,
        originId,
      });
    },
  }) satisfies SendingDomainReadyCacheService;

/** Optional settings for Redis Pub/Sub cache invalidation layers. */
export interface RedisCacheInvalidationOptions {
  readonly commandTimeoutMs?: number;
  readonly originId?: string;
  readonly publishOnly?: boolean;
}

/**
 * Wraps `ImageCache` and `TrackingDomainCache` with best-effort cross-replica
 * invalidation over Redis Pub/Sub when `OptionalRedisClient` is present.
 *
 * - When `OptionalRedisClient` is `Option.none()`, returns the underlying
 *   caches unchanged and executes zero Redis code.
 * - Messages are tagged with a per-process random `originId` so replicas ignore
 *   their own echoes.
 * - Strictly fail-open: subscribe or publish errors log scrubbed warnings and
 *   never fail requests (local TTLs remain the safety net).
 */
export const makeRedisCacheInvalidationLayer = (
  options?: RedisCacheInvalidationOptions
) =>
  Layer.effectContext(
    Effect.gen(function* buildRedisCacheInvalidation() {
      const localImageCache = yield* ImageCache;
      const localTrackingCache = yield* TrackingDomainCache;
      const localSignupPageCache = yield* Effect.serviceOption(SignupPageCache);

      const localSendingDomainReadyCache = yield* Effect.serviceOption(
        SendingDomainReadyCache
      );

      const maybeRedis = yield* OptionalRedisClient;

      if (Option.isNone(maybeRedis)) {
        let passthrough = Context.make(ImageCache, localImageCache).pipe(
          Context.add(TrackingDomainCache, localTrackingCache)
        );

        if (Option.isSome(localSignupPageCache)) {
          passthrough = passthrough.pipe(
            Context.add(SignupPageCache, localSignupPageCache.value)
          );
        }

        if (Option.isSome(localSendingDomainReadyCache)) {
          passthrough = passthrough.pipe(
            Context.add(
              SendingDomainReadyCache,
              localSendingDomainReadyCache.value
            )
          );
        }

        return passthrough;
      }

      const connection = maybeRedis.value;
      const originId = options?.originId ?? randomUUID();

      const commandTimeoutMs =
        options?.commandTimeoutMs ?? REDIS_COMMAND_TIMEOUT_MS;

      const context = yield* Effect.context<never>();
      const runFork = Effect.runForkWith(context);
      let closing = false;

      const handleImageMessage = (raw: string) => {
        const decoded = decodeImageEvictMessage(raw);

        if (Option.isNone(decoded) || decoded.value.originId === originId) {
          return;
        }

        if ("kind" in decoded.value) {
          localImageCache.evictOrganization(decoded.value.orgId);

          return;
        }

        localImageCache.evict(decoded.value.orgId, decoded.value.imageId);
      };

      const handleTrackingMessage = (raw: string) => {
        const decoded = decodeTrackingEvictMessage(raw);

        if (Option.isNone(decoded) || decoded.value.originId === originId) {
          return;
        }

        if (decoded.value.kind === "organization") {
          localTrackingCache.invalidateOrganization(
            decoded.value.organizationId
          );

          return;
        }

        if (decoded.value.kind === "host") {
          localTrackingCache.invalidateHost(decoded.value.hostname);

          return;
        }

        localTrackingCache.clear();
      };

      const handleSignupPageMessage = (raw: string) => {
        if (Option.isNone(localSignupPageCache)) {
          return;
        }

        const decoded = decodeSignupPageEvictMessage(raw);

        if (Option.isNone(decoded) || decoded.value.originId === originId) {
          return;
        }

        if (decoded.value.kind === "slug") {
          localSignupPageCache.value.invalidateSlug(decoded.value.slug);

          return;
        }

        if (decoded.value.kind === "organization") {
          localSignupPageCache.value.invalidateOrganization(
            decoded.value.organizationId
          );

          return;
        }

        localSignupPageCache.value.clear();
      };

      const handleSendingDomainReadyMessage = (raw: string) => {
        if (Option.isNone(localSendingDomainReadyCache)) {
          return;
        }

        dispatchSendingDomainReadyMessage(
          raw,
          originId,
          localSendingDomainReadyCache.value
        );
      };

      const publishOnly = options?.publishOnly ?? false;

      yield* publishOnly
        ? Effect.addFinalizer(() =>
            Effect.sync(() => {
              closing = true;
            })
          )
        : Effect.acquireRelease(
            connection.openSubscriber().pipe(
              Effect.flatMap((subscriber) =>
                Effect.tryPromise({
                  catch: (cause) => cause,
                  try: async () => {
                    await subscriber.subscribe(
                      IMAGE_CACHE_EVICT_CHANNEL,
                      (message) => {
                        handleImageMessage(message);
                      }
                    );

                    await subscriber.subscribe(
                      TRACKING_CACHE_EVICT_CHANNEL,
                      (message) => {
                        handleTrackingMessage(message);
                      }
                    );

                    if (Option.isSome(localSignupPageCache)) {
                      await subscriber.subscribe(
                        SIGNUP_PAGE_CACHE_EVICT_CHANNEL,
                        (message) => {
                          handleSignupPageMessage(message);
                        }
                      );
                    }

                    if (Option.isSome(localSendingDomainReadyCache)) {
                      await subscriber.subscribe(
                        SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL,
                        (message) => {
                          handleSendingDomainReadyMessage(message);
                        }
                      );
                    }

                    return subscriber;
                  },
                }).pipe(
                  Effect.timeoutOrElse({
                    duration: Duration.millis(commandTimeoutMs),
                    orElse: () =>
                      Effect.fail(
                        new Error(
                          `Redis Pub/Sub subscribe timed out after ${commandTimeoutMs}ms`
                        )
                      ),
                  }),
                  Effect.onError(() =>
                    Effect.promise(() => subscriber.close().catch(Fn.constVoid))
                  )
                )
              ),
              Effect.map(Option.some),
              Effect.catch((error) =>
                Effect.logWarning(
                  "Redis Pub/Sub cache invalidation subscriber failed to start; falling back to local cache TTLs"
                ).pipe(
                  Effect.annotateLogs({ reason: scrubRedisError(error) }),
                  Effect.as(Option.none())
                )
              )
            ),
            (maybeSubscriber) =>
              Effect.promise(async () => {
                closing = true;

                if (Option.isSome(maybeSubscriber)) {
                  await maybeSubscriber.value.close();
                }
              }).pipe(Effect.ignore)
          );

      const publishBestEffort = makeBestEffortPublisher(
        connection,
        commandTimeoutMs,
        runFork,
        () => closing
      );

      const imageCache: ImageCacheService = {
        evict: (organizationId, imageId) => {
          localImageCache.evict(organizationId, imageId);
          publishBestEffort(IMAGE_CACHE_EVICT_CHANNEL, {
            imageId,
            orgId: organizationId,
            originId,
          });
        },
        evictOrganization: (organizationId) => {
          localImageCache.evictOrganization(organizationId);
          publishBestEffort(IMAGE_CACHE_EVICT_CHANNEL, {
            kind: "organization",
            orgId: organizationId,
            originId,
          });
        },
        get: localImageCache.get,
        getOrLoad: localImageCache.getOrLoad,
        getOrLoadMeta: localImageCache.getOrLoadMeta,
        maxBytes: localImageCache.maxBytes,
        maxItemBytes: localImageCache.maxItemBytes,
        ttlMs: localImageCache.ttlMs,
      };

      const trackingDomainCache: TrackingDomainCacheService = {
        clear: () => {
          localTrackingCache.clear();
          publishBestEffort(TRACKING_CACHE_EVICT_CHANNEL, {
            kind: "clear",
            originId,
          });
        },
        getOrLoadOrgTrackingDomain:
          localTrackingCache.getOrLoadOrgTrackingDomain,
        getOrLoadPublicPagesDomainHost: (hostname, load) =>
          localTrackingCache.getOrLoadPublicPagesDomainHost === undefined
            ? load()
            : localTrackingCache.getOrLoadPublicPagesDomainHost(hostname, load),
        getOrLoadPublicPagesDomainSnapshot: (load) =>
          localTrackingCache.getOrLoadPublicPagesDomainSnapshot === undefined
            ? load()
            : localTrackingCache.getOrLoadPublicPagesDomainSnapshot(load),
        getOrLoadTlsAllowed: localTrackingCache.getOrLoadTlsAllowed,
        getOrLoadTlsAllowedSnapshot:
          localTrackingCache.getOrLoadTlsAllowedSnapshot,
        invalidateHost: (hostname) => {
          localTrackingCache.invalidateHost(hostname);
          publishBestEffort(TRACKING_CACHE_EVICT_CHANNEL, {
            hostname,
            kind: "host",
            originId,
          });
        },
        invalidateOrganization: (organizationId) => {
          localTrackingCache.invalidateOrganization(organizationId);
          publishBestEffort(TRACKING_CACHE_EVICT_CHANNEL, {
            kind: "organization",
            organizationId,
            originId,
          });
        },
      };

      let wrapped = Context.make(ImageCache, imageCache).pipe(
        Context.add(TrackingDomainCache, trackingDomainCache)
      );

      if (Option.isSome(localSignupPageCache)) {
        const localSignup = localSignupPageCache.value;

        const signupPageCache: SignupPageCacheService = {
          clear: () => {
            localSignup.clear();
            publishBestEffort(SIGNUP_PAGE_CACHE_EVICT_CHANNEL, {
              kind: "clear",
              originId,
            });
          },
          getCached: (slug, hostKey) =>
            localSignup.getCached === undefined
              ? Effect.succeed(Option.none())
              : localSignup.getCached(slug, hostKey),
          getOrLoad: localSignup.getOrLoad,
          invalidateOrganization: (organizationId) => {
            localSignup.invalidateOrganization(organizationId);
            publishBestEffort(SIGNUP_PAGE_CACHE_EVICT_CHANNEL, {
              kind: "organization",
              organizationId,
              originId,
            });
          },
          invalidateSlug: (slug) => {
            localSignup.invalidateSlug(slug);
            publishBestEffort(SIGNUP_PAGE_CACHE_EVICT_CHANNEL, {
              kind: "slug",
              originId,
              slug,
            });
          },
        };

        wrapped = wrapped.pipe(Context.add(SignupPageCache, signupPageCache));
      }

      if (Option.isSome(localSendingDomainReadyCache)) {
        const sendingDomainReadyCache = wrapSendingDomainReadyCache(
          localSendingDomainReadyCache.value,
          originId,
          publishBestEffort
        );

        wrapped = wrapped.pipe(
          Context.add(SendingDomainReadyCache, sendingDomainReadyCache)
        );
      }

      return wrapped;
    })
  );

const noOpImageCache: ImageCacheService = {
  evict: Fn.constVoid,
  evictOrganization: Fn.constVoid,
  get: () => Effect.succeed(undefined),
  getOrLoad: (_orgId, _imageId, load) => load(),
  getOrLoadMeta: (_orgId, _imageId, load) => load(),
  maxBytes: 0,
  maxItemBytes: 0,
  ttlMs: 0,
};

const noOpTrackingDomainCache: TrackingDomainCacheService = {
  clear: Fn.constVoid,
  getOrLoadOrgTrackingDomain: (_orgId, load) => load(),
  getOrLoadPublicPagesDomainHost: (_host, load) => load(),
  getOrLoadPublicPagesDomainSnapshot: (load) => load(),
  getOrLoadTlsAllowed: (_host, load) => load(),
  getOrLoadTlsAllowedSnapshot: (load) => load(),
  invalidateHost: Fn.constVoid,
  invalidateOrganization: Fn.constVoid,
};

const noOpSignupPageCache: SignupPageCacheService = {
  clear: Fn.constVoid,
  getCached: () => Effect.succeed(Option.none()),
  getOrLoad: (_slug, load) => load(),
  invalidateOrganization: Fn.constVoid,
  invalidateSlug: Fn.constVoid,
};

const noOpSendingDomainReadyCache: SendingDomainReadyCacheService = {
  checkOrLoad: (_orgId, _domain, load) => load().pipe(Effect.asVoid),
  clear: Fn.constVoid,
  invalidateDomain: Fn.constVoid,
  invalidateOrganization: Fn.constVoid,
};

/**
 * Default Redis Pub/Sub cache invalidation layer for `all` and `api` replicas.
 */
export const RedisCacheInvalidationLive = makeRedisCacheInvalidationLayer();

const makePublishOnlyInvalidationLayer = () =>
  Layer.effectContext(
    Effect.gen(function* buildPublishOnly() {
      const base = yield* Layer.build(
        makeRedisCacheInvalidationLayer({ publishOnly: true }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(ImageCache, noOpImageCache),
              Layer.succeed(
                SendingDomainReadyCache,
                noOpSendingDomainReadyCache
              ),
              Layer.succeed(TrackingDomainCache, noOpTrackingDomainCache),
              Layer.succeed(SignupPageCache, noOpSignupPageCache)
            )
          )
        )
      );

      return Context.make(ImageCache, Context.get(base, ImageCache)).pipe(
        Context.add(
          TrackingDomainCache,
          Context.get(base, TrackingDomainCache)
        ),
        Context.add(
          SignupPageCache,
          Option.getOrElse(
            Context.getOption(base, SignupPageCache),
            () => noOpSignupPageCache
          )
        ),
        Context.add(
          SendingDomainReadyCache,
          Option.getOrElse(
            Context.getOption(base, SendingDomainReadyCache),
            () => noOpSendingDomainReadyCache
          )
        )
      );
    })
  );

/**
 * Wraps `SendingDomainReadyCache` with best-effort cross-replica invalidation
 * subscribed only to `SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL`.
 */
export const makeRedisSendingDomainReadyCacheInvalidationLayer = (
  options?: RedisCacheInvalidationOptions
) =>
  Layer.effect(
    SendingDomainReadyCache,
    Effect.gen(function* buildSendingDomainReadyInvalidation() {
      const localCache = yield* SendingDomainReadyCache;
      const maybeRedis = yield* OptionalRedisClient;

      if (Option.isNone(maybeRedis)) {
        return localCache;
      }

      const connection = maybeRedis.value;
      const originId = options?.originId ?? randomUUID();

      const commandTimeoutMs =
        options?.commandTimeoutMs ?? REDIS_COMMAND_TIMEOUT_MS;

      const context = yield* Effect.context<never>();
      const runFork = Effect.runForkWith(context);
      let closing = false;

      const publishOnly = options?.publishOnly ?? false;

      yield* publishOnly
        ? Effect.addFinalizer(() =>
            Effect.sync(() => {
              closing = true;
            })
          )
        : Effect.acquireRelease(
            connection.openSubscriber().pipe(
              Effect.flatMap((subscriber) =>
                Effect.tryPromise({
                  catch: (cause) => cause,
                  try: async () => {
                    await subscriber.subscribe(
                      SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL,
                      (message) => {
                        dispatchSendingDomainReadyMessage(
                          message,
                          originId,
                          localCache
                        );
                      }
                    );

                    return subscriber;
                  },
                }).pipe(
                  Effect.timeoutOrElse({
                    duration: Duration.millis(commandTimeoutMs),
                    orElse: () =>
                      Effect.fail(
                        new Error(
                          `Redis Pub/Sub subscribe timed out after ${commandTimeoutMs}ms`
                        )
                      ),
                  }),
                  Effect.onError(() =>
                    Effect.promise(() => subscriber.close().catch(Fn.constVoid))
                  )
                )
              ),
              Effect.map(Option.some),
              Effect.catch((error) =>
                Effect.logWarning(
                  "Redis Pub/Sub sending domain readiness invalidation subscriber failed to start; falling back to local cache TTLs"
                ).pipe(
                  Effect.annotateLogs({ reason: scrubRedisError(error) }),
                  Effect.as(Option.none())
                )
              )
            ),
            (maybeSubscriber) =>
              Effect.promise(async () => {
                closing = true;

                if (Option.isSome(maybeSubscriber)) {
                  await maybeSubscriber.value.close();
                }
              }).pipe(Effect.ignore)
          );

      const publishBestEffort = makeBestEffortPublisher(
        connection,
        commandTimeoutMs,
        runFork,
        () => closing
      );

      return wrapSendingDomainReadyCache(
        localCache,
        originId,
        publishBestEffort
      );
    })
  );

/**
 * Publish-only Redis Pub/Sub cache invalidation layer for `worker` replicas.
 * Never opens a Pub/Sub subscriber socket or caches entries in memory, while
 * letting background maintenance jobs (`maintainBillingLifecycle`) broadcast
 * `read_only` and purge invalidations to all HTTP-serving replicas.
 */
export const RedisCacheInvalidationPublisherLive =
  makePublishOnlyInvalidationLayer();

const makeWorkerInvalidationLayer = () =>
  Layer.effectContext(
    Effect.gen(function* buildWorkerInvalidation() {
      const base = yield* Layer.build(
        makeRedisCacheInvalidationLayer({ publishOnly: true }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(ImageCache, noOpImageCache),
              Layer.succeed(TrackingDomainCache, noOpTrackingDomainCache),
              Layer.succeed(SignupPageCache, noOpSignupPageCache)
            )
          )
        )
      );

      const sendingDomainReady = yield* Layer.build(
        makeRedisSendingDomainReadyCacheInvalidationLayer().pipe(
          Layer.provideMerge(sendingDomainReadyCacheLayer())
        )
      );

      return Context.make(ImageCache, Context.get(base, ImageCache)).pipe(
        Context.add(
          TrackingDomainCache,
          Context.get(base, TrackingDomainCache)
        ),
        Context.add(
          SignupPageCache,
          Option.getOrElse(
            Context.getOption(base, SignupPageCache),
            () => noOpSignupPageCache
          )
        ),
        Context.add(
          SendingDomainReadyCache,
          Context.get(sendingDomainReady, SendingDomainReadyCache)
        )
      );
    })
  );

/**
 * Cache invalidation layer for `worker` replicas: keeps `ImageCache`,
 * `TrackingDomainCache`, and `SignupPageCache` publish-only/no-op while
 * running a real `SendingDomainReadyCache` subscribed only to
 * `SENDING_DOMAIN_READY_CACHE_EVICT_CHANNEL` when `OptionalRedisClient` is present.
 */
export const RedisWorkerCacheInvalidationLive = makeWorkerInvalidationLayer();

const logBillingGuardSubscribeFailure = (reason: string) =>
  Effect.logWarning(
    "Redis Pub/Sub billing guard invalidation subscriber failed to start; relying on local cache TTL"
  ).pipe(Effect.annotateLogs({ reason }), Effect.as(Option.none()));

const decodeBillingGuardInvalidationMessage = (
  message: string,
  originId: string,
  invalidateLocal: (billingAccountId: string) => void
) => {
  const decoded = decodeBillingGuardEvictMessage(message);

  if (Option.isNone(decoded) || decoded.value.originId === originId) {
    return;
  }

  invalidateLocal(decoded.value.billingAccountId);
};

/**
 * Builds best-effort Redis Pub/Sub invalidation hooks for the per-process
 * `BillingAccounts` guard cache. Messages are tagged with `originId` so
 * replicas ignore their own echoes, and subscribe/publish failures fail open
 * to the local guard cache TTL.
 */
export const makeRedisBillingGuardInvalidation = (
  connection: RedisConnection,
  options?: RedisCacheInvalidationOptions
) => {
  const originId = options?.originId ?? randomUUID();

  const commandTimeoutMs =
    options?.commandTimeoutMs ?? REDIS_COMMAND_TIMEOUT_MS;

  return Effect.gen(function* buildBillingGuardInvalidation() {
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);
    let closing = false;

    const registerRemoteInvalidator = (
      invalidateLocal: (billingAccountId: string) => void
    ) =>
      Effect.acquireRelease(
        connection.openSubscriber().pipe(
          Effect.flatMap((subscriber) =>
            Effect.tryPromise({
              catch: (cause) => cause,
              try: async () => {
                await subscriber.subscribe(
                  BILLING_GUARD_CACHE_EVICT_CHANNEL,
                  (message) => {
                    decodeBillingGuardInvalidationMessage(
                      message,
                      originId,
                      invalidateLocal
                    );
                  }
                );

                return subscriber;
              },
            }).pipe(
              Effect.timeoutOrElse({
                duration: Duration.millis(commandTimeoutMs),
                orElse: () =>
                  Effect.fail(
                    new Error(
                      `Redis Pub/Sub subscribe timed out after ${commandTimeoutMs}ms`
                    )
                  ),
              }),
              Effect.onError(() =>
                Effect.promise(() => subscriber.close().catch(Fn.constVoid))
              )
            )
          ),
          Effect.map(Option.some),
          Effect.mapError(scrubRedisError),
          Effect.catch(logBillingGuardSubscribeFailure)
        ),
        (maybeSubscriber) =>
          Effect.promise(async () => {
            closing = true;

            if (Option.isSome(maybeSubscriber)) {
              await maybeSubscriber.value.close();
            }
          }).pipe(Effect.ignore)
      ).pipe(Effect.asVoid);

    const onInvalidateAccount = (billingAccountId: string) => {
      if (closing) {
        return;
      }

      const serialized = JSON.stringify({ billingAccountId, originId });

      runFork(
        Effect.tryPromise({
          catch: (cause) => cause,
          try: (signal) =>
            connection.publish(
              BILLING_GUARD_CACHE_EVICT_CHANNEL,
              serialized,
              signal
            ),
        }).pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(commandTimeoutMs),
            orElse: () =>
              Effect.fail(
                new Error("Redis billing guard invalidation publish timed out")
              ),
          }),
          Effect.matchEffect({
            onFailure: (error) =>
              closing
                ? Effect.void
                : Effect.logWarning(
                    "Redis billing guard invalidation publish failed; relying on local cache TTL"
                  ).pipe(
                    Effect.annotateLogs({
                      channel: BILLING_GUARD_CACHE_EVICT_CHANNEL,
                      reason: scrubRedisError(error),
                    })
                  ),
            onSuccess: () => Effect.void,
          })
        )
      );
    };

    return { onInvalidateAccount, registerRemoteInvalidator };
  });
};

const logSuppressionHashKeySubscribeFailure = (reason: string) =>
  Effect.logWarning(
    "Redis Pub/Sub suppression hash key eviction subscriber failed to start; relying on local cache TTL"
  ).pipe(Effect.annotateLogs({ reason }), Effect.as(Option.none()));

const decodeSuppressionHashKeyInvalidationMessage = (
  message: string,
  originId: string,
  evictLocal: (organizationId: OrganizationId) => void
) => {
  const decoded = decodeSuppressionHashKeyEvictMessage(message);

  if (Option.isNone(decoded) || decoded.value.originId === originId) {
    return;
  }

  evictLocal(decoded.value.organizationId);
};

/**
 * Builds best-effort Redis Pub/Sub eviction hooks for per-Organization cached
 * suppression hash keys (ADR 0049). Messages are tagged with `originId` so
 * replicas ignore their own echoes, and subscribe/publish failures fail open
 * to the bounded local cache TTL.
 */
export const makeRedisSuppressionHashKeyInvalidation = (
  connection: RedisConnection,
  options?: RedisCacheInvalidationOptions
) => {
  const originId = options?.originId ?? randomUUID();

  const commandTimeoutMs =
    options?.commandTimeoutMs ?? REDIS_COMMAND_TIMEOUT_MS;

  return Effect.gen(function* buildSuppressionHashKeyInvalidation() {
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);
    let closing = false;

    const registerRemoteEvictor = (
      evictLocal: (organizationId: OrganizationId) => void
    ) =>
      Effect.acquireRelease(
        connection.openSubscriber().pipe(
          Effect.flatMap((subscriber) =>
            Effect.tryPromise({
              catch: (cause) => cause,
              try: async () => {
                await subscriber.subscribe(
                  SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL,
                  (message) => {
                    decodeSuppressionHashKeyInvalidationMessage(
                      message,
                      originId,
                      evictLocal
                    );
                  }
                );

                return subscriber;
              },
            }).pipe(
              Effect.timeoutOrElse({
                duration: Duration.millis(commandTimeoutMs),
                orElse: () =>
                  Effect.fail(
                    new Error(
                      `Redis Pub/Sub subscribe timed out after ${commandTimeoutMs}ms`
                    )
                  ),
              }),
              Effect.onError(() =>
                Effect.promise(() => subscriber.close().catch(Fn.constVoid))
              )
            )
          ),
          Effect.map(Option.some),
          Effect.mapError(scrubRedisError),
          Effect.catch(logSuppressionHashKeySubscribeFailure)
        ),
        (maybeSubscriber) =>
          Effect.promise(async () => {
            closing = true;

            if (Option.isSome(maybeSubscriber)) {
              await maybeSubscriber.value.close();
            }
          }).pipe(Effect.ignore)
      ).pipe(Effect.asVoid);

    const onEvictOrganization = (organizationId: OrganizationId) => {
      if (closing) {
        return;
      }

      const serialized = JSON.stringify({ organizationId, originId });

      runFork(
        Effect.tryPromise({
          catch: (cause) => cause,
          try: (signal) =>
            connection.publish(
              SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL,
              serialized,
              signal
            ),
        }).pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(commandTimeoutMs),
            orElse: () =>
              Effect.fail(
                new Error(
                  "Redis suppression hash key eviction publish timed out"
                )
              ),
          }),
          Effect.matchEffect({
            onFailure: (error) =>
              closing
                ? Effect.void
                : Effect.logWarning(
                    "Redis suppression hash key eviction publish failed; relying on local cache TTL"
                  ).pipe(
                    Effect.annotateLogs({
                      channel: SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL,
                      reason: scrubRedisError(error),
                    })
                  ),
            onSuccess: () => Effect.void,
          })
        )
      );
    };

    return { onEvictOrganization, registerRemoteEvictor };
  });
};
