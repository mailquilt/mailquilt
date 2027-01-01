import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_SECURITY_LOG_RETENTION_DAYS,
  MAX_SECURITY_LOG_RETENTION_DAYS,
  MIN_SECURITY_LOG_RETENTION_DAYS,
  OrganizationIdSchema,
} from "@repo/domain";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
} from "effect";
import { TestClock } from "effect/testing";

import {
  parseSecurityLogRetention,
  SecurityLogRetention,
  SecurityLogRetentionFromEnv,
} from "../security/security-log-retention.ts";
import {
  ConsentManager,
  consentManagerReceiptId,
  processSignedConsentManagerWithdrawal,
  verifyConsentManagerSignature,
} from "./consent-manager.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const SECRET = Redacted.make("cmsec_test_signing_secret_0123456789abcdef");

const signBody = (timestamp: string, rawBody: string, secret: string) =>
  createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf-8")
    .digest("hex");

describe("security log retention parser", () => {
  it("defaults unset or blank values to 365 days and validates 90..3650", () => {
    assert.deepStrictEqual(
      parseSecurityLogRetention(undefined),
      Option.some(DEFAULT_SECURITY_LOG_RETENTION_DAYS)
    );
    assert.deepStrictEqual(parseSecurityLogRetention("   "), Option.some(365));
    assert.deepStrictEqual(
      parseSecurityLogRetention(String(MIN_SECURITY_LOG_RETENTION_DAYS)),
      Option.some(90)
    );
    assert.deepStrictEqual(
      parseSecurityLogRetention(String(MAX_SECURITY_LOG_RETENTION_DAYS)),
      Option.some(3650)
    );
    assert.deepStrictEqual(parseSecurityLogRetention("89"), Option.none());
    assert.deepStrictEqual(parseSecurityLogRetention("3651"), Option.none());
    assert.deepStrictEqual(parseSecurityLogRetention("0"), Option.none());
    assert.deepStrictEqual(parseSecurityLogRetention("365.5"), Option.none());
    assert.deepStrictEqual(parseSecurityLogRetention("forever"), Option.none());
  });

  it.effect(
    "reads SECURITY_LOG_RETENTION_DAYS from the environment and dies on invalid values",
    () =>
      Effect.gen(function* testEnvLayer() {
        const defaulted = yield* Effect.gen(function* readDefault() {
          return (yield* SecurityLogRetention).days;
        }).pipe(
          Effect.provide(SecurityLogRetentionFromEnv),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({})))
        );

        assert.strictEqual(defaulted, 365);

        const configured = yield* Effect.gen(function* readConfigured() {
          return (yield* SecurityLogRetention).days;
        }).pipe(
          Effect.provide(SecurityLogRetentionFromEnv),
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ SECURITY_LOG_RETENTION_DAYS: "730" })
            )
          )
        );

        assert.strictEqual(configured, 730);

        const failed = yield* Effect.exit(
          Effect.gen(function* readInvalid() {
            return (yield* SecurityLogRetention).days;
          }).pipe(
            Effect.provide(SecurityLogRetentionFromEnv),
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  SECURITY_LOG_RETENTION_DAYS: "30",
                })
              )
            )
          )
        );

        assert.strictEqual(failed._tag, "Failure");
      })
  );
});

describe("Consent Manager helpers", () => {
  it("computes deterministic, order-independent receipt IDs", () => {
    const first = consentManagerReceiptId({
      consentManagerId: "sahamati",
      contactIds: ["cnt_b", "cnt_a"],
      externalRef: "ref_123",
      organizationId: ORG_A,
      withdrawalId: "wd_1",
    });

    const reordered = consentManagerReceiptId({
      consentManagerId: "sahamati",
      contactIds: ["cnt_a", "cnt_b"],
      externalRef: "ref_123",
      organizationId: ORG_A,
      withdrawalId: "wd_1",
    });

    const otherOrg = consentManagerReceiptId({
      consentManagerId: "sahamati",
      contactIds: ["cnt_a", "cnt_b"],
      externalRef: "ref_123",
      organizationId: ORG_B,
      withdrawalId: "wd_1",
    });

    assert.strictEqual(first, reordered);
    assert.isTrue(first.startsWith("cmr_"));
    assert.notStrictEqual(first, otherOrg);
  });

  it.effect(
    "verifies v1 and raw HMAC-SHA256 signatures and rejects stale, altered, or malformed headers",
    () =>
      Effect.gen(function* testHmacVerification() {
        const now = DateTime.makeUnsafe("2027-01-01T12:00:00.000Z");
        const ts = String(Math.floor(DateTime.toEpochMillis(now) / 1000));

        const rawBody = JSON.stringify({
          consentManagerId: "cm_one",
          externalRef: "ext_99",
        });

        const sig = signBody(ts, rawBody, Redacted.value(SECRET));

        assert.isTrue(
          yield* verifyConsentManagerSignature({
            headers: {
              "x-mailquilt-signature": `v1=${sig}`,
              "x-mailquilt-timestamp": ts,
            },
            now,
            rawBody,
            secret: SECRET,
          })
        );

        assert.isTrue(
          yield* verifyConsentManagerSignature({
            headers: {
              "x-mailquilt-signature": sig,
              "x-mailquilt-timestamp": ts,
            },
            now,
            rawBody,
            secret: SECRET,
          })
        );

        const staleTs = String(Number(ts) - 301);
        const staleSig = signBody(staleTs, rawBody, Redacted.value(SECRET));

        assert.isFalse(
          yield* verifyConsentManagerSignature({
            headers: {
              "x-mailquilt-signature": `v1=${staleSig}`,
              "x-mailquilt-timestamp": staleTs,
            },
            now,
            rawBody,
            secret: SECRET,
          })
        );

        assert.isFalse(
          yield* verifyConsentManagerSignature({
            headers: {
              "x-mailquilt-signature": `v1=${sig}`,
              "x-mailquilt-timestamp": ts,
            },
            now,
            rawBody: `${rawBody} `,
            secret: SECRET,
          })
        );

        assert.isFalse(
          yield* verifyConsentManagerSignature({
            headers: {
              "x-mailquilt-signature": "v1=not-hex",
              "x-mailquilt-timestamp": ts,
            },
            now,
            rawBody,
            secret: SECRET,
          })
        );
      })
  );

  it.effect(
    "verifies HMAC once before parsing and rejects far-future occurredAt",
    () =>
      Effect.gen(function* testSignedWithdrawalGuards() {
        const now = DateTime.makeUnsafe("2027-01-01T12:00:00.000Z");

        yield* TestClock.setTime(DateTime.toEpochMillis(now));
        const ts = String(Math.floor(DateTime.toEpochMillis(now) / 1000));
        const rawBody = JSON.stringify({ email: "priya@acme.example" });
        const sig = signBody(ts, rawBody, Redacted.value(SECRET));
        let openCalls = 0;
        let parseCalls = 0;
        let withdrawCalls = 0;

        const mockCm = Layer.succeed(ConsentManager, {
          openSecret: () => {
            openCalls += 1;

            return Effect.succeed(Option.some(SECRET));
          },
          rotateSecret: Effect.die("unused"),
          secretStatus: Effect.die("unused"),
          withdraw: () => {
            withdrawCalls += 1;

            return Effect.die("unexpected withdraw");
          },
        });

        const invalid = yield* processSignedConsentManagerWithdrawal({
          headers: {
            "x-mailquilt-signature": `v1=${"0".repeat(64)}`,
            "x-mailquilt-timestamp": ts,
          },
          organizationId: ORG_A,
          parsePayload: () => {
            parseCalls += 1;

            return Option.none();
          },
          rawBody,
        }).pipe(Effect.provide(mockCm));

        assert.deepStrictEqual(invalid, { _tag: "InvalidSignature" });
        assert.strictEqual(openCalls, 1);
        assert.strictEqual(parseCalls, 0);

        const future = yield* processSignedConsentManagerWithdrawal({
          headers: {
            "x-mailquilt-signature": `v1=${sig}`,
            "x-mailquilt-timestamp": ts,
          },
          organizationId: ORG_A,
          parsePayload: () => {
            parseCalls += 1;

            return Option.some({
              email: "priya@acme.example",
              occurredAt: DateTime.makeUnsafe("2027-01-01T12:06:00.000Z"),
            });
          },
          rawBody,
        }).pipe(Effect.provide(mockCm));

        assert.deepStrictEqual(future, { _tag: "InvalidOccurredAt" });
        assert.strictEqual(openCalls, 2);
        assert.strictEqual(parseCalls, 1);
        assert.strictEqual(withdrawCalls, 0);
      })
  );
});
