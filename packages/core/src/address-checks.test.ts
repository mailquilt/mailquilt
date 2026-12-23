import { assert, describe, it } from "@effect/vitest";
import type { AddressCheckSettings } from "@repo/domain";
import { DEFAULT_ADDRESS_CHECK_SETTINGS } from "@repo/domain";
import { Duration, Effect } from "effect";
import { TestClock } from "effect/testing";

import {
  checkContactEmail,
  checkDomainMx,
  evaluateEmailAddress,
  evaluateEmailAddressBatch,
  makeDomainMxCache,
} from "./address-checks.ts";
import {
  aaaaRecord,
  aRecord,
  DnsZone,
  mxRecord,
  ScriptedDnsLive,
  txtRecord,
} from "./scripted-dns.ts";

const settings = (overrides: Partial<AddressCheckSettings> = {}) =>
  ({
    ...DEFAULT_ADDRESS_CHECK_SETTINGS,
    ...overrides,
  }) satisfies AddressCheckSettings;

describe("built-in address checks in core", () => {
  describe("DNS MX check with RFC 5321 A/AAAA fallback and fail-open", () => {
    it.effect("accepts a domain with MX records", () =>
      Effect.gen(function* validMx() {
        const zone = yield* DnsZone;
        yield* zone.set("valid.example", [mxRecord("mail.valid.example")]);

        assert.isTrue(yield* checkDomainMx("valid.example"));
        assert.strictEqual(yield* zone.lookupCount("valid.example", "MX"), 1);
        assert.strictEqual(yield* zone.lookupCount("valid.example", "A"), 0);
      }).pipe(Effect.provide(ScriptedDnsLive))
    );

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

    it.effect("falls back to A records when no MX records exist", () =>
      Effect.gen(function* fallbackA() {
        const zone = yield* DnsZone;
        yield* zone.set("a-only.example", [aRecord("198.51.100.20")]);

        assert.isTrue(yield* checkDomainMx("a-only.example"));
        assert.strictEqual(yield* zone.lookupCount("a-only.example", "MX"), 1);
        assert.strictEqual(yield* zone.lookupCount("a-only.example", "A"), 1);
        assert.strictEqual(
          yield* zone.lookupCount("a-only.example", "AAAA"),
          0
        );
      }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect("falls back to AAAA records when neither MX nor A exist", () =>
      Effect.gen(function* fallbackAaaa() {
        const zone = yield* DnsZone;
        yield* zone.set("aaaa-only.example", [aaaaRecord("2001:db8::1")]);

        assert.isTrue(yield* checkDomainMx("aaaa-only.example"));
        assert.strictEqual(
          yield* zone.lookupCount("aaaa-only.example", "MX"),
          1
        );
        assert.strictEqual(
          yield* zone.lookupCount("aaaa-only.example", "A"),
          1
        );
        assert.strictEqual(
          yield* zone.lookupCount("aaaa-only.example", "AAAA"),
          1
        );
      }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect(
      "rejects a domain with no MX, A, or AAAA records (even if TXT exists)",
      () =>
        Effect.gen(function* noMailHost() {
          const zone = yield* DnsZone;
          yield* zone.set("txt-only.example", [txtRecord("v=spf1 -all")]);

          assert.isFalse(yield* checkDomainMx("txt-only.example"));
        }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect("treats NotFound across MX/A/AAAA as no mail host", () =>
      Effect.gen(function* notFound() {
        const zone = yield* DnsZone;
        yield* zone.fail("missing.example", "NotFound");

        assert.isFalse(yield* checkDomainMx("missing.example"));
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
    it.effect(
      "applies disposableSignup on signup and disposableImport on import/API",
      () =>
        Effect.gen(function* policySources() {
          const zone = yield* DnsZone;
          yield* zone.set("mailinator.com", [mxRecord("mx.mailinator.com")]);

          const defaults = settings();

          const signupResult = yield* evaluateEmailAddress(
            "ada@mailinator.com",
            defaults,
            "signup"
          );

          assert.deepStrictEqual(signupResult, {
            reason: "disposable",
            status: "blocked",
          });

          const importResult = yield* evaluateEmailAddress(
            "ada@mailinator.com",
            defaults,
            "import"
          );

          assert.deepStrictEqual(importResult, {
            flags: ["disposable"],
            status: "allowed",
          });

          const apiFlags = yield* checkContactEmail(
            "sales@mailinator.com",
            defaults,
            "api"
          );

          assert.deepStrictEqual(apiFlags, ["disposable", "role"]);
        }).pipe(Effect.provide(ScriptedDnsLive))
    );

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

    it.effect("blocks API write with typed AddressBlocked error", () =>
      Effect.gen(function* apiBlock() {
        const error = yield* checkContactEmail(
          "ada@nomx.example",
          settings({ mx: "block" }),
          "api"
        ).pipe(Effect.flip);

        assert.strictEqual(error._tag, "AddressBlocked");
        assert.strictEqual(error.reason, "no_mx");
      }).pipe(Effect.provide(ScriptedDnsLive))
    );

    it.effect(
      "deduplicates MX lookups per domain across a batch of many rows",
      () =>
        Effect.gen(function* batchDeduplication() {
          const zone = yield* DnsZone;
          yield* zone.set("gmail.com", [
            mxRecord("gmail-smtp-in.l.google.com"),
          ]);
          yield* zone.set("dead.example", []);

          const emails = [
            ...Array.from(
              { length: 250 },
              (_, index) => `person${index}@gmail.com`
            ),
            ...Array.from(
              { length: 50 },
              (_, index) => `user${index}@dead.example`
            ),
            "sales@gmail.com",
          ];

          const cache = new Map<string, boolean>();

          const outcomes = yield* evaluateEmailAddressBatch(
            emails,
            settings({ mx: "block", role: "flag" }),
            "import",
            cache
          );

          assert.strictEqual(yield* zone.lookupCount("gmail.com", "MX"), 1);
          assert.strictEqual(yield* zone.lookupCount("dead.example", "MX"), 1);
          assert.deepStrictEqual(outcomes.get("person0@gmail.com"), {
            flags: [],
            status: "allowed",
          });
          assert.deepStrictEqual(outcomes.get("sales@gmail.com"), {
            flags: ["role"],
            status: "allowed",
          });
          assert.deepStrictEqual(outcomes.get("user0@dead.example"), {
            reason: "no_mx",
            status: "blocked",
          });

          yield* evaluateEmailAddressBatch(
            ["another@gmail.com", "second@dead.example"],
            settings({ mx: "block", role: "flag" }),
            "import",
            cache
          );

          assert.strictEqual(yield* zone.lookupCount("gmail.com", "MX"), 1);
          assert.strictEqual(yield* zone.lookupCount("dead.example", "MX"), 1);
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
            yield* zone.fail("transient.example", "Timeout");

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
  });
});
