import { assert, describe, it } from "@effect/vitest";
import { DateTime, Duration, Effect, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import {
  ALTCHA_CHALLENGE_TTL,
  createAltchaChallenge,
  sha256HexSync,
  SIGNUP_ALTCHA_SCRIPT_PATH,
  solveAltchaChallenge,
  verifyAltchaPayload,
} from "./altcha.ts";
import { SignedTokens, signedTokensLayer } from "./signed-tokens.ts";

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(11))}`;
const KEY_2 = `2:${Base64.encode(new Uint8Array(32).fill(22))}`;

describe("self-hosted ALTCHA proof-of-work", () => {
  it("computes exact FIPS 180-4 SHA-256 digests and a valid content-hashed script path", () => {
    assert.strictEqual(
      sha256HexSync(""),
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert.strictEqual(
      sha256HexSync("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert.match(
      SIGNUP_ALTCHA_SCRIPT_PATH,
      /^\/public-signup-altcha\.[a-f0-9]{12}\.js$/u
    );
  });

  it.effect(
    "mints, solves, verifies once, rejects replays, tampered solutions, and expired challenges",
    () =>
      Effect.gen(function* testAltchaLifecycle() {
        const consumed = new Set<string>();

        const consumeChallenge = (hash: string) =>
          Effect.sync(() => {
            if (consumed.has(hash)) {
              return false;
            }

            consumed.add(hash);

            return true;
          });

        const challenge = yield* createAltchaChallenge({ maxNumber: 200 });
        const payload = solveAltchaChallenge(challenge);

        assert.isNotNull(payload);

        if (payload === null) {
          return;
        }

        assert.isTrue(yield* verifyAltchaPayload(payload, consumeChallenge));
        assert.isFalse(yield* verifyAltchaPayload(payload, consumeChallenge));

        const tamperedNumber = Base64.encode(
          JSON.stringify({
            algorithm: challenge.algorithm,
            challenge: challenge.challenge,
            number: 999_999,
            salt: challenge.salt,
            signature: challenge.signature,
          })
        );

        assert.isFalse(
          yield* verifyAltchaPayload(tamperedNumber, () => Effect.succeed(true))
        );

        const expiringChallenge = yield* createAltchaChallenge({
          maxNumber: 200,
        });

        const expiringPayload = solveAltchaChallenge(expiringChallenge);

        assert.isNotNull(expiringPayload);

        if (expiringPayload === null) {
          return;
        }

        yield* TestClock.adjust(
          Duration.sum(ALTCHA_CHALLENGE_TTL, Duration.seconds(1))
        );

        assert.isFalse(
          yield* verifyAltchaPayload(expiringPayload, () =>
            Effect.succeed(true)
          )
        );
      }).pipe(Effect.provide(signedTokensLayer(Redacted.make(KEY_1))))
  );

  it.effect(
    "verifies challenges signed by an older key version after rotation",
    () =>
      Effect.gen(function* testAltchaKeyRotation() {
        const challenge = yield* createAltchaChallenge({ maxNumber: 200 }).pipe(
          Effect.provide(signedTokensLayer(Redacted.make(KEY_1)))
        );

        const payload = solveAltchaChallenge(challenge);

        assert.isNotNull(payload);

        if (payload === null) {
          return;
        }

        const verified = yield* verifyAltchaPayload(payload, () =>
          Effect.succeed(true)
        ).pipe(
          Effect.provide(signedTokensLayer(Redacted.make(`${KEY_1},${KEY_2}`)))
        );

        assert.isTrue(verified);

        const rejectedAfterRemoval = yield* verifyAltchaPayload(payload, () =>
          Effect.succeed(true)
        ).pipe(Effect.provide(signedTokensLayer(Redacted.make(KEY_2))));

        assert.isFalse(rejectedAfterRemoval);
      })
  );

  it.effect(
    "terminates salt with '&', rejects digit-migration tampering cleanly without throwing, and caps consumeChallenge expiry",
    () =>
      Effect.gen(function* testAltchaSaltBoundaryAndExpiryCap() {
        const challenge = yield* createAltchaChallenge({ maxNumber: 200 });

        assert.isTrue(challenge.salt.endsWith("&"));

        const now = yield* DateTime.now;
        const tokens = yield* SignedTokens;

        const maxAllowedExpiry = DateTime.addDuration(
          now,
          ALTCHA_CHALLENGE_TTL
        );

        const recordedExpiries: DateTime.Utc[] = [];

        const recordConsume = (_hash: string, expiresAt: DateTime.Utc) =>
          Effect.sync(() => {
            recordedExpiries.push(expiresAt);

            return true;
          });

        const unDelimitedSalt = `aabbccddeeff001122334455?expires=${Math.floor(DateTime.toEpochMillis(maxAllowedExpiry) / 1000)}`;
        const originalNumber = 12_345;

        const legacyChallenge = sha256HexSync(
          `${unDelimitedSalt}${originalNumber}`
        );

        const legacySignature = yield* tokens.sign(
          "altcha-challenge",
          legacyChallenge,
          { expiresAt: maxAllowedExpiry }
        );

        const migratedThreeDigits = Base64.encode(
          JSON.stringify({
            algorithm: "SHA-256",
            challenge: legacyChallenge,
            number: 45,
            salt: `${unDelimitedSalt}123`,
            signature: legacySignature,
          })
        );

        const migratedFourDigits = Base64.encode(
          JSON.stringify({
            algorithm: "SHA-256",
            challenge: legacyChallenge,
            number: 5,
            salt: `${unDelimitedSalt}1234`,
            signature: legacySignature,
          })
        );

        assert.isFalse(
          yield* verifyAltchaPayload(migratedThreeDigits, recordConsume)
        );
        assert.isFalse(
          yield* verifyAltchaPayload(migratedFourDigits, recordConsume)
        );

        const validDelimitedSalt = `aabbccddeeff001122334455?expires=${Math.floor(DateTime.toEpochMillis(maxAllowedExpiry) / 1000)}&`;

        const validHash = sha256HexSync(
          `${validDelimitedSalt}${originalNumber}`
        );

        const validSignature = yield* tokens.sign(
          "altcha-challenge",
          validHash,
          { expiresAt: maxAllowedExpiry }
        );

        const trailingAfterAmpersand = Base64.encode(
          JSON.stringify({
            algorithm: "SHA-256",
            challenge: validHash,
            number: 45,
            salt: `${validDelimitedSalt}123`,
            signature: validSignature,
          })
        );

        assert.isFalse(
          yield* verifyAltchaPayload(trailingAfterAmpersand, recordConsume)
        );

        const overflowingSalt =
          "aabbccddeeff001122334455?expires=9999999999999999&";

        const overflowingHash = sha256HexSync(`${overflowingSalt}7`);

        const overflowingSignature = yield* tokens.sign(
          "altcha-challenge",
          overflowingHash,
          { expiresAt: maxAllowedExpiry }
        );

        const overflowingPayload = Base64.encode(
          JSON.stringify({
            algorithm: "SHA-256",
            challenge: overflowingHash,
            number: 7,
            salt: overflowingSalt,
            signature: overflowingSignature,
          })
        );

        assert.isFalse(
          yield* verifyAltchaPayload(overflowingPayload, recordConsume)
        );
        assert.strictEqual(recordedExpiries.length, 0);

        const farFutureSalt = "aabbccddeeff001122334455?expires=999999999999&";
        const farFutureHash = sha256HexSync(`${farFutureSalt}7`);

        const farFutureSignature = yield* tokens.sign(
          "altcha-challenge",
          farFutureHash,
          { expiresAt: maxAllowedExpiry }
        );

        const farFuturePayload = Base64.encode(
          JSON.stringify({
            algorithm: "SHA-256",
            challenge: farFutureHash,
            number: 7,
            salt: farFutureSalt,
            signature: farFutureSignature,
          })
        );

        assert.isTrue(
          yield* verifyAltchaPayload(farFuturePayload, recordConsume)
        );
        assert.strictEqual(recordedExpiries.length, 1);

        const [recorded] = recordedExpiries;

        assert.isDefined(recorded);

        if (recorded !== undefined) {
          assert.isTrue(
            DateTime.toEpochMillis(recorded) <=
              DateTime.toEpochMillis(maxAllowedExpiry)
          );
        }
      }).pipe(Effect.provide(signedTokensLayer(Redacted.make(KEY_1))))
  );
});
