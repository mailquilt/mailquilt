import { assert, describe, it } from "@effect/vitest";
import type { AddressCheckSettings } from "@repo/domain";
import { DEFAULT_ADDRESS_CHECK_SETTINGS } from "@repo/domain";
import { Deferred, Duration, Effect, Fiber, Layer } from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import {
  aRecord,
  DnsZone,
  mxRecord,
  ScriptedDnsLive,
} from "../sending-domains/scripted-dns.ts";
import {
  checkDomainMx,
  evaluateEmailAddress,
  evaluateEmailAddressBatch,
  makeDomainMxCache,
} from "./address-checks.ts";

const settings = (overrides: Partial<AddressCheckSettings> = {}) =>
  ({
    ...DEFAULT_ADDRESS_CHECK_SETTINGS,
    ...overrides,
  }) satisfies AddressCheckSettings;

describe("built-in address checks in core", () => {
  describe("DNS MX check with RFC 5321 A/AAAA fallback and fail-open", () => {
    it.effect(
      "rejects RFC 7505 null MX (.) without falling back to A or AAAA",
      () =>
        Effect.gen(function* nullMx() {
          const zone = yield* DnsZone;
          yield* zone.set("nullmx.example", [
            mxRecord("."),
            aRecord("198.51.100.10"),
          ]);

          assert.isFalse(yield* checkDomainMx("nullmx.example"));
          assert.strictEqual(
            yield* zone.lookupCount("nullmx.example", "MX"),
            1
          );
          assert.strictEqual(yield* zone.lookupCount("nullmx.example", "A"), 0);
        }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect(
      "fails open on transient DNS failures (Timeout, ServerFailure, Temporary, Refused)",
      () =>
        Effect.gen(function* transientFailures() {
          const zone = yield* DnsZone;

          const reasons = [
            "Timeout",
            "ServerFailure",
            "Temporary",
            "Refused",
          ] as const;

          for (const reason of reasons) {
            const domain = `${reason.toLowerCase()}.example`;
            yield* zone.fail(domain, reason);
            assert.isTrue(
              yield* checkDomainMx(domain),
              `Expected ${reason} to fail open`
            );
          }
        }).pipe(Effect.provide(ScriptedDnsLive))
    );
  });

  describe("policy enforcement across signup, import, and API", () => {
    it.effect("skips DNS lookup when mx policy is off", () =>
      Effect.gen(function* mxOff() {
        const zone = yield* DnsZone;

        const outcome = yield* evaluateEmailAddress(
          "ada@nomx.example",
          settings({ mx: "off" }),
          "api"
        );

        assert.deepStrictEqual(outcome, { flags: [], status: "allowed" });
        assert.strictEqual(yield* zone.lookupCount("nomx.example"), 0);
      }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect("flags no_mx when mx policy is flag", () =>
      Effect.gen(function* mxFlag() {
        const outcome = yield* evaluateEmailAddress(
          "ada@nomx.example",
          settings({ mx: "flag" }),
          "api"
        );

        assert.deepStrictEqual(outcome, {
          flags: ["no_mx"],
          status: "allowed",
        });
      }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect(
      "caches definite MX lookups per Dns instance for 10 minutes via TestClock without caching transient failures or leaking across instances",
      () =>
        Effect.gen(function* testMxTtlCache() {
          yield* Effect.gen(function* firstInstance() {
            const zone = yield* DnsZone;

            yield* zone.set("cached.example", [
              mxRecord("mail.cached.example"),
            ]);
            yield* zone.fail("transient.example", "ServerFailure");
            yield* zone.fail("timed-out.example", "Timeout");

            assert.isTrue(yield* checkDomainMx("cached.example"));
            assert.isTrue(yield* checkDomainMx("cached.example"));
            assert.strictEqual(
              yield* zone.lookupCount("cached.example", "MX"),
              1
            );

            yield* TestClock.adjust(Duration.minutes(9));
            assert.isTrue(yield* checkDomainMx("cached.example"));
            assert.strictEqual(
              yield* zone.lookupCount("cached.example", "MX"),
              1
            );

            yield* TestClock.adjust(Duration.minutes(2));
            assert.isTrue(yield* checkDomainMx("cached.example"));
            assert.strictEqual(
              yield* zone.lookupCount("cached.example", "MX"),
              2
            );

            assert.isTrue(yield* checkDomainMx("transient.example"));
            assert.isTrue(yield* checkDomainMx("transient.example"));
            assert.strictEqual(
              yield* zone.lookupCount("transient.example", "MX"),
              2
            );

            assert.isTrue(yield* checkDomainMx("timed-out.example"));
            assert.isTrue(yield* checkDomainMx("timed-out.example"));
            assert.strictEqual(
              yield* zone.lookupCount("timed-out.example", "MX"),
              1
            );

            yield* TestClock.adjust(Duration.seconds(31));
            assert.isTrue(yield* checkDomainMx("timed-out.example"));
            assert.strictEqual(
              yield* zone.lookupCount("timed-out.example", "MX"),
              2
            );
          }).pipe(Effect.provide(ScriptedDnsLive));

          yield* Effect.gen(function* secondInstance() {
            const zone = yield* DnsZone;

            yield* zone.set("cached.example", []);
            assert.isFalse(yield* checkDomainMx("cached.example"));
            assert.strictEqual(
              yield* zone.lookupCount("cached.example", "MX"),
              1
            );
          }).pipe(Effect.provide(ScriptedDnsLive));
        })
    );

    it("evicts least-recently-used domains when the MX TTL cache reaches capacity", () => {
      const cache = makeDomainMxCache({ maxEntries: 2, ttlMs: 60_000 });

      cache.set("a.example", true, 1000);
      cache.set("b.example", false, 1000);
      assert.isTrue(cache.get("a.example", 2000));

      cache.set("c.example", true, 2000);
      assert.strictEqual(cache.size(), 2);
      assert.isTrue(cache.get("a.example", 3000));
      assert.isUndefined(cache.get("b.example", 3000));
      assert.isTrue(cache.get("c.example", 3000));
      assert.isUndefined(cache.get("a.example", 61_000));
    });

    it.effect(
      "coalesces concurrent MX lookups via single-flight and fails open within budgetMs with 30s timeout caching",
      () =>
        Effect.gen(function* testSingleFlightAndBudget() {
          let lookups = 0;
          const entered = yield* Deferred.make<undefined>();
          const release = yield* Deferred.make<undefined>();

          const slowDns = Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.succeed([]),
              resolve: (name, type) =>
                Effect.gen(function* slowResolve() {
                  lookups += 1;

                  if (name === "coalesce.example") {
                    if (lookups === 1) {
                      yield* Deferred.succeed(entered, undefined);
                      yield* Deferred.await(release);
                    }

                    return type === "MX"
                      ? [mxRecord("mail.coalesce.example")]
                      : [];
                  }

                  yield* Effect.sleep(Duration.seconds(10));

                  return type === "MX" ? [mxRecord("mail.tarpit.example")] : [];
                }),
            })
          );

          yield* Effect.gen(function* runChecks() {
            const fibers = yield* Effect.all(
              Array.from({ length: 4 }, () =>
                checkDomainMx("coalesce.example").pipe(Effect.forkChild)
              )
            );

            yield* Deferred.await(entered);
            yield* Effect.yieldNow;
            yield* Deferred.succeed(release, undefined);

            const results = yield* Effect.all(fibers.map(Fiber.join));

            assert.deepStrictEqual(results, [true, true, true, true]);
            assert.strictEqual(lookups, 1);

            const tarpitFiber = yield* evaluateEmailAddress(
              "ada@tarpit.example",
              settings({ mx: "block" }),
              "signup"
            ).pipe(Effect.forkChild);

            yield* Effect.yieldNow;
            yield* TestClock.adjust(Duration.millis(2500));

            const outcome = yield* Fiber.join(tarpitFiber);

            assert.strictEqual(outcome.status, "allowed");
            assert.strictEqual(lookups, 2);

            const cachedRepeat = yield* checkDomainMx(
              "tarpit.example",
              undefined,
              { budgetMs: 2500 }
            );

            assert.isTrue(cachedRepeat);
            assert.strictEqual(lookups, 2);
          }).pipe(Effect.provide(slowDns));
        })
    );

    it.effect(
      "enforces per-domain and overall wall-clock budgets in evaluateEmailAddressBatch and fails open cleanly when exhausted",
      () =>
        Effect.gen(function* testBatchBudgets() {
          let lookups = 0;

          const tarpitDns = Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.succeed([]),
              resolve: () =>
                Effect.gen(function* slowLookup() {
                  lookups += 1;
                  yield* Effect.sleep(Duration.seconds(60));

                  return [];
                }),
            })
          );

          const emails = Array.from(
            { length: 40 },
            (_, idx) => `person@tarpit-${idx}.example`
          );

          yield* Effect.gen(function* runBoundedBatch() {
            const batchFiber = yield* evaluateEmailAddressBatch(
              emails,
              settings({ mx: "block" }),
              "import"
            ).pipe(Effect.forkChild);

            for (let step = 0; step < 5; step += 1) {
              yield* Effect.yieldNow;
              yield* TestClock.adjust(Duration.millis(2500));
            }

            const outcomes = yield* Fiber.join(batchFiber);

            assert.strictEqual(outcomes.size, 40);

            for (const email of emails) {
              assert.deepStrictEqual(outcomes.get(email), {
                flags: [],
                status: "allowed",
              });
            }

            assert.isBelow(lookups, 40);
          }).pipe(Effect.provide(tarpitDns));
        })
    );
  });
});
