import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { Mac, SecureRandom } from "effect/crypto";

import { encodeUtf8 } from "../shared/utf8.ts";
import { verifyHmacSha256, verifySharedSecretSha256 } from "./hmac-sha256.ts";

const WEB_CRYPTO_MAC_LAYER = Mac.layerWebCrypto.pipe(
  Layer.provide(SecureRandom.layerWebCrypto)
);

const signHmacSha256 = (secret: string, payload: string) =>
  Effect.gen(function* computeTag() {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, encodeUtf8(secret));

    return yield* mac.sign(key, encodeUtf8(payload));
  }).pipe(Effect.provide(WEB_CRYPTO_MAC_LAYER));

describe("HMAC-SHA-256 and shared-secret verification", () => {
  it.effect(
    "verifies valid HMAC-SHA-256 tags and rejects single-bit diffs, mismatched lengths, and wrong payload or secret",
    () =>
      Effect.gen(function* testVerifyHmacSha256() {
        const secret = Redacted.make("webhook-secret-key-café");
        const payload = '{"event":"bounce","id":"evt_1"}';
        const validTag = yield* signHmacSha256(Redacted.value(secret), payload);

        assert.strictEqual(validTag.byteLength, 32);
        assert.isTrue(yield* verifyHmacSha256(secret, payload, validTag));
        assert.isTrue(yield* verifyHmacSha256(secret, payload, validTag));

        const firstBitFlipped = new Uint8Array(validTag);

        // oxlint-disable-next-line no-bitwise -- flip one bit to verify constant-time byte diff detection.
        firstBitFlipped[0] = (firstBitFlipped[0] ?? 0) ^ 0x01;
        assert.isFalse(
          yield* verifyHmacSha256(secret, payload, firstBitFlipped)
        );

        const lastBitFlipped = new Uint8Array(validTag);

        // oxlint-disable-next-line no-bitwise -- flip one bit in the final byte to verify full-length comparison.
        lastBitFlipped[31] = (lastBitFlipped[31] ?? 0) ^ 0x80;
        assert.isFalse(
          yield* verifyHmacSha256(secret, payload, lastBitFlipped)
        );

        assert.isFalse(
          yield* verifyHmacSha256(secret, payload, validTag.slice(0, 31))
        );
        assert.isFalse(
          yield* verifyHmacSha256(
            secret,
            payload,
            new Uint8Array([...validTag, 0])
          )
        );
        assert.isFalse(
          yield* verifyHmacSha256(secret, payload, new Uint8Array(0))
        );
        assert.isFalse(
          yield* verifyHmacSha256(secret, `${payload} `, validTag)
        );
        assert.isFalse(
          yield* verifyHmacSha256(
            Redacted.make("other-secret"),
            payload,
            validTag
          )
        );
      })
  );

  it.effect(
    "compares shared secrets in constant time across matching, different-length, and single-char-diff values",
    () =>
      Effect.gen(function* testVerifySharedSecret() {
        const expected = Redacted.make("whsec_shared_café_123456");

        assert.isTrue(
          yield* verifySharedSecretSha256(expected, "whsec_shared_café_123456")
        );
        assert.isTrue(
          yield* verifySharedSecretSha256(expected, "whsec_shared_café_123456")
        );
        assert.isFalse(
          yield* verifySharedSecretSha256(expected, "whsec_shared_café_123457")
        );
        assert.isFalse(
          yield* verifySharedSecretSha256(expected, "whsec_shared_café_12345")
        );
        assert.isFalse(
          yield* verifySharedSecretSha256(expected, "whsec_shared_café_1234567")
        );
        assert.isFalse(yield* verifySharedSecretSha256(expected, ""));
      })
  );
});
