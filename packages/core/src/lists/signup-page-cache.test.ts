import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { Deferred, Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import type { PublicSignupPage } from "./signup-forms.ts";
import {
  makeSignupPageCache,
  SignupPageCache,
  signupPageCacheLayer,
} from "./signup-page-cache.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02a");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02b");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const makePage = (
  slug: string,
  organizationId: OrganizationId,
  heading = `Join ${slug}`
) =>
  ({
    challenge: { fieldName: "website", kind: "honeypot" },
    form: {
      addressCheckSettings: DEFAULT_ADDRESS_CHECK_SETTINGS,
      buttonLabel: "Subscribe",
      description: null,
      doubleOptIn: true,
      heading,
      listId: LIST_ID,
      listName: "Newsletter",
      organizationId,
      organizationName: organizationId === ORG_A ? "Acme" : "Beta",
      slug,
      successMessage: null,
    },
  }) satisfies PublicSignupPage;

describe(SignupPageCache, () => {
  it.effect(
    "caches positive hits with normalized slugs and expires them after ttlMs",
    () =>
      Effect.gen(function* testHitAndTtl() {
        const cache = yield* SignupPageCache;
        let loads = 0;

        const load = () =>
          Effect.sync(() => {
            loads += 1;

            return Option.some(makePage("weekly-news", ORG_A, `v${loads}`));
          });

        const first = yield* cache.getOrLoad("  Weekly-News  ", load);
        const second = yield* cache.getOrLoad("weekly-news", load);

        assert.strictEqual(loads, 1);
        assert.isTrue(Option.isSome(first));
        assert.deepStrictEqual(second, first);

        yield* TestClock.adjust("19 seconds");
        const beforeExpiry = yield* cache.getOrLoad("weekly-news", load);
        assert.strictEqual(loads, 1);
        assert.deepStrictEqual(beforeExpiry, first);

        yield* TestClock.adjust("1 second");
        const afterExpiry = yield* cache.getOrLoad("weekly-news", load);
        assert.strictEqual(loads, 2);
        assert.isTrue(Option.isSome(afterExpiry));

        if (Option.isSome(afterExpiry)) {
          assert.strictEqual(afterExpiry.value.form.heading, "v2");
        }
      }).pipe(
        Effect.provide(
          signupPageCacheLayer({ notFoundTtlMs: 15_000, ttlMs: 20_000 })
        )
      )
  );

  it.effect("caches negative 404 results for notFoundTtlMs", () =>
    Effect.gen(function* testNegativeTtl() {
      const cache = makeSignupPageCache({
        notFoundTtlMs: 5000,
        ttlMs: 20_000,
      });

      let loads = 0;

      const load = () =>
        Effect.sync(() => {
          loads += 1;

          return Option.none<PublicSignupPage>();
        });

      assert.isTrue(Option.isNone(yield* cache.getOrLoad("missing", load)));
      assert.isTrue(Option.isNone(yield* cache.getOrLoad("MISSING", load)));
      assert.strictEqual(loads, 1);

      yield* TestClock.adjust("5 seconds");
      assert.isTrue(Option.isNone(yield* cache.getOrLoad("missing", load)));
      assert.strictEqual(loads, 2);
    })
  );

  it.effect("evicts the least-recently-used slug when maxEntries is full", () =>
    Effect.gen(function* testLruEviction() {
      const cache = makeSignupPageCache({ maxEntries: 2, ttlMs: 60_000 });
      const loads = new Map<string, number>();

      const loadSlug = (slug: string) => () =>
        Effect.sync(() => {
          loads.set(slug, (loads.get(slug) ?? 0) + 1);

          return Option.some(makePage(slug, ORG_A));
        });

      yield* cache.getOrLoad("a", loadSlug("a"));
      yield* cache.getOrLoad("b", loadSlug("b"));
      yield* cache.getOrLoad("a", loadSlug("a"));
      yield* cache.getOrLoad("c", loadSlug("c"));

      yield* cache.getOrLoad("a", loadSlug("a"));
      yield* cache.getOrLoad("c", loadSlug("c"));
      yield* cache.getOrLoad("b", loadSlug("b"));

      assert.strictEqual(loads.get("a"), 1);
      assert.strictEqual(loads.get("c"), 1);
      assert.strictEqual(loads.get("b"), 2);
    })
  );

  it.effect(
    "coalesces concurrent loads via single-flight and retries when the leader fiber is interrupted",
    () =>
      Effect.gen(function* testSingleFlightAndInterrupt() {
        const cache = makeSignupPageCache({ ttlMs: 30_000 });
        const entered = yield* Deferred.make<undefined>();
        const release = yield* Deferred.make<undefined>();
        let loads = 0;

        const firstFiber = yield* cache
          .getOrLoad("shared", () =>
            Effect.gen(function* loadShared() {
              loads += 1;
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(release);

              return Option.some(makePage("shared", ORG_A));
            })
          )
          .pipe(Effect.forkChild);

        yield* Deferred.await(entered);

        const secondFiber = yield* cache
          .getOrLoad("shared", () =>
            Effect.sync(() => {
              loads += 1;

              return Option.some(makePage("shared", ORG_A));
            })
          )
          .pipe(Effect.forkChild);

        yield* Effect.yieldNow;
        yield* Deferred.succeed(release, undefined);

        const [firstResult, secondResult] = yield* Effect.all([
          Fiber.join(firstFiber),
          Fiber.join(secondFiber),
        ]);

        assert.strictEqual(loads, 1);
        assert.deepStrictEqual(firstResult, secondResult);

        const leaderStarted = yield* Deferred.make<undefined>();
        let retryLoads = 0;

        const leader = yield* cache
          .getOrLoad("interrupt-me", () =>
            Effect.gen(function* hungLeader() {
              retryLoads += 1;
              yield* Deferred.succeed(leaderStarted, undefined);

              return yield* Effect.never;
            })
          )
          .pipe(Effect.forkChild);

        yield* Deferred.await(leaderStarted);

        const follower = yield* cache
          .getOrLoad("interrupt-me", () =>
            Effect.sync(() => {
              retryLoads += 1;

              return Option.some(makePage("interrupt-me", ORG_A, "recovered"));
            })
          )
          .pipe(Effect.forkChild);

        yield* Effect.yieldNow;
        yield* Fiber.interrupt(leader);

        const recovered = yield* Fiber.join(follower);

        assert.strictEqual(retryLoads, 2);
        assert.isTrue(Option.isSome(recovered));

        if (Option.isSome(recovered)) {
          assert.strictEqual(recovered.value.form.heading, "recovered");
        }
      })
  );

  it.effect("bypasses caching when maxEntries is 0", () =>
    Effect.gen(function* testDisabledCache() {
      const cache = makeSignupPageCache({ maxEntries: 0, ttlMs: 30_000 });
      let loads = 0;

      const load = () =>
        Effect.sync(() => {
          loads += 1;

          return Option.some(makePage("uncached", ORG_A));
        });

      yield* cache.getOrLoad("uncached", load);
      yield* cache.getOrLoad("uncached", load);

      assert.strictEqual(loads, 2);
    })
  );

  it.effect(
    "invalidateSlug evicts cached entries and drops stale in-flight writes for that slug only",
    () =>
      Effect.gen(function* testInvalidateSlug() {
        const cache = makeSignupPageCache({ ttlMs: 30_000 });
        const entered = yield* Deferred.make<undefined>();
        const release = yield* Deferred.make<undefined>();
        let loads = 0;

        yield* cache.getOrLoad("other", () =>
          Effect.succeed(Option.some(makePage("other", ORG_B)))
        );

        const inFlightFiber = yield* cache
          .getOrLoad("target", () =>
            Effect.gen(function* staleLoad() {
              loads += 1;
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(release);

              return Option.some(makePage("target", ORG_A, "stale"));
            })
          )
          .pipe(Effect.forkChild);

        yield* Deferred.await(entered);
        cache.invalidateSlug("TARGET");
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(inFlightFiber);

        const fresh = yield* cache.getOrLoad("target", () =>
          Effect.sync(() => {
            loads += 1;

            return Option.some(makePage("target", ORG_A, "fresh"));
          })
        );

        assert.strictEqual(loads, 2);
        assert.isTrue(Option.isSome(fresh));

        if (Option.isSome(fresh)) {
          assert.strictEqual(fresh.value.form.heading, "fresh");
        }

        let otherLoads = 0;

        yield* cache.getOrLoad("other", () =>
          Effect.sync(() => {
            otherLoads += 1;

            return Option.none();
          })
        );

        assert.strictEqual(otherLoads, 0);
      })
  );

  it.effect(
    "invalidateOrganization drops stale in-flight writes for the invalidated org and 404s without disrupting another org's in-flight load",
    () =>
      Effect.gen(function* testInvalidateOrganizationIsolation() {
        const cache = makeSignupPageCache({
          notFoundTtlMs: 30_000,
          ttlMs: 30_000,
        });

        const orgAEntered = yield* Deferred.make<undefined>();
        const orgARelease = yield* Deferred.make<undefined>();
        const orgBEntered = yield* Deferred.make<undefined>();
        const orgBRelease = yield* Deferred.make<undefined>();
        const missingEntered = yield* Deferred.make<undefined>();
        const missingRelease = yield* Deferred.make<undefined>();

        let orgALoads = 0;
        let orgBLoads = 0;
        let missingLoads = 0;

        yield* cache.getOrLoad("cached-a", () =>
          Effect.succeed(Option.some(makePage("cached-a", ORG_A, "old-a")))
        );
        yield* cache.getOrLoad("cached-b", () =>
          Effect.succeed(Option.some(makePage("cached-b", ORG_B, "keep-b")))
        );

        const fiberA = yield* cache
          .getOrLoad("inflight-a", () =>
            Effect.gen(function* loadA() {
              orgALoads += 1;
              yield* Deferred.succeed(orgAEntered, undefined);
              yield* Deferred.await(orgARelease);

              return Option.some(makePage("inflight-a", ORG_A, "stale-a"));
            })
          )
          .pipe(Effect.forkChild);

        const fiberB = yield* cache
          .getOrLoad("inflight-b", () =>
            Effect.gen(function* loadB() {
              orgBLoads += 1;
              yield* Deferred.succeed(orgBEntered, undefined);
              yield* Deferred.await(orgBRelease);

              return Option.some(makePage("inflight-b", ORG_B, "valid-b"));
            })
          )
          .pipe(Effect.forkChild);

        const fiberMissing = yield* cache
          .getOrLoad("inflight-404", () =>
            Effect.gen(function* loadMissing() {
              missingLoads += 1;
              yield* Deferred.succeed(missingEntered, undefined);
              yield* Deferred.await(missingRelease);

              return Option.none<PublicSignupPage>();
            })
          )
          .pipe(Effect.forkChild);

        yield* Effect.all([
          Deferred.await(orgAEntered),
          Deferred.await(orgBEntered),
          Deferred.await(missingEntered),
        ]);

        cache.invalidateOrganization(ORG_A);

        const coalescedB = yield* cache
          .getOrLoad("inflight-b", () =>
            Effect.sync(() => {
              orgBLoads += 1;

              return Option.none();
            })
          )
          .pipe(Effect.forkChild);

        yield* Effect.yieldNow;

        yield* Effect.all([
          Deferred.succeed(orgARelease, undefined),
          Deferred.succeed(orgBRelease, undefined),
          Deferred.succeed(missingRelease, undefined),
        ]);

        yield* Effect.all([
          Fiber.join(fiberA),
          Fiber.join(fiberB),
          Fiber.join(coalescedB),
          Fiber.join(fiberMissing),
        ]);

        assert.strictEqual(orgBLoads, 1);

        const cachedInFlightB = yield* cache.getOrLoad("inflight-b", () =>
          Effect.sync(() => {
            orgBLoads += 1;

            return Option.none();
          })
        );

        assert.strictEqual(orgBLoads, 1);
        assert.isTrue(Option.isSome(cachedInFlightB));

        let cachedBReloads = 0;

        yield* cache.getOrLoad("cached-b", () =>
          Effect.sync(() => {
            cachedBReloads += 1;

            return Option.none();
          })
        );
        assert.strictEqual(cachedBReloads, 0);

        const freshA = yield* cache.getOrLoad("inflight-a", () =>
          Effect.sync(() => {
            orgALoads += 1;

            return Option.some(makePage("inflight-a", ORG_A, "fresh-a"));
          })
        );

        assert.strictEqual(orgALoads, 2);
        assert.isTrue(Option.isSome(freshA));

        if (Option.isSome(freshA)) {
          assert.strictEqual(freshA.value.form.heading, "fresh-a");
        }

        let cachedAReloads = 0;

        yield* cache.getOrLoad("cached-a", () =>
          Effect.sync(() => {
            cachedAReloads += 1;

            return Option.some(makePage("cached-a", ORG_A, "new-a"));
          })
        );
        assert.strictEqual(cachedAReloads, 1);

        const nowFound = yield* cache.getOrLoad("inflight-404", () =>
          Effect.sync(() => {
            missingLoads += 1;

            return Option.some(makePage("inflight-404", ORG_A, "published"));
          })
        );

        assert.strictEqual(missingLoads, 2);
        assert.isTrue(Option.isSome(nowFound));
      })
  );

  it.effect(
    "partitions negative not_found entries separately from positive pages so 404 floods never evict live signup forms",
    () =>
      Effect.gen(function* testNegativeCachePartition() {
        const cache = makeSignupPageCache({
          maxEntries: 2,
          maxNotFoundEntries: 2,
          notFoundTtlMs: 30_000,
          ttlMs: 30_000,
        });

        let liveLoads = 0;

        yield* cache.getOrLoad("live-a", () =>
          Effect.sync(() => {
            liveLoads += 1;

            return Option.some(makePage("live-a", ORG_A));
          })
        );
        yield* cache.getOrLoad("live-b", () =>
          Effect.sync(() => {
            liveLoads += 1;

            return Option.some(makePage("live-b", ORG_B));
          })
        );

        assert.strictEqual(liveLoads, 2);

        for (let index = 0; index < 20; index += 1) {
          assert.isTrue(
            Option.isNone(
              yield* cache.getOrLoad(`missing-${index}`, () =>
                Effect.succeed(Option.none<PublicSignupPage>())
              )
            )
          );
        }

        const cachedLiveA = yield* cache.getCached("live-a");
        const cachedLiveB = yield* cache.getCached("live-b");
        const cachedRecent404 = yield* cache.getCached("missing-19");
        const evictedOld404 = yield* cache.getCached("missing-0");

        assert.isTrue(
          Option.isSome(cachedLiveA) && Option.isSome(cachedLiveA.value)
        );
        assert.isTrue(
          Option.isSome(cachedLiveB) && Option.isSome(cachedLiveB.value)
        );
        assert.isTrue(
          Option.isSome(cachedRecent404) && Option.isNone(cachedRecent404.value)
        );
        assert.isTrue(Option.isNone(evictedOld404));

        yield* cache.getOrLoad("live-a", () =>
          Effect.sync(() => {
            liveLoads += 1;

            return Option.none();
          })
        );
        yield* cache.getOrLoad("live-b", () =>
          Effect.sync(() => {
            liveLoads += 1;

            return Option.none();
          })
        );

        assert.strictEqual(liveLoads, 2);
      })
  );
});
