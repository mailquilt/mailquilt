import { Context, Effect, Layer, Redacted } from "effect";
import { Mac, SecureRandom } from "effect/crypto";

import { encodeUtf8 } from "./utf8.ts";

const WEB_CRYPTO_MAC_LAYER = Mac.layerWebCrypto.pipe(
  Layer.provide(SecureRandom.layerWebCrypto)
);

const SHARED_SECRET_COMPARE_KEY_BYTES = encodeUtf8(
  "mailquilt-incoming-webhook-shared-secret-v1"
);

let cachedMac: Mac.Mac["Service"] | undefined;
let cachedSharedSecretKey: Mac.Key | undefined;

const macKeysBySecret = new WeakMap<Redacted.Redacted<string>, Mac.Key>();

const getMacService = () => {
  if (cachedMac === undefined) {
    const context = Effect.runSync(
      Effect.scoped(Layer.build(WEB_CRYPTO_MAC_LAYER))
    );

    cachedMac = Context.get(context, Mac.Mac);
  }

  return cachedMac;
};

const getSharedSecretCompareKey = () =>
  Effect.gen(function* sharedSecretKey() {
    if (cachedSharedSecretKey === undefined) {
      cachedSharedSecretKey = yield* Mac.key(
        Mac.hmacSha256,
        SHARED_SECRET_COMPARE_KEY_BYTES
      );
    }

    return cachedSharedSecretKey;
  }).pipe(Effect.orDie);

const hmacKeyFor = (secret: Redacted.Redacted<string>) =>
  Effect.gen(function* getOrCreateKey() {
    const cached = macKeysBySecret.get(secret);

    if (cached !== undefined) {
      return cached;
    }

    const key = yield* Mac.key(
      Mac.hmacSha256,
      encodeUtf8(Redacted.value(secret))
    );

    macKeysBySecret.set(secret, key);

    return key;
  }).pipe(Effect.orDie);

/**
 * Verifies an HMAC-SHA-256 `tag` over `payload` using a shared hoisted WebCrypto
 * `Mac` service and `WeakMap`-cached `Mac.Key` per `Redacted` secret instance.
 */
export const verifyHmacSha256 = (
  secret: Redacted.Redacted<string>,
  payload: string,
  tag: Uint8Array
) =>
  Effect.gen(function* verifyHmac() {
    const mac = getMacService();
    const key = yield* hmacKeyFor(secret);

    return yield* mac.verify(key, tag, encodeUtf8(payload));
  }).pipe(Effect.orDie);

/**
 * Compares an expected shared secret against a provided header value in
 * constant time by HMAC-SHA-256 hashing both under a fixed domain key.
 */
export const verifySharedSecretSha256 = (
  expected: Redacted.Redacted<string>,
  provided: string
) =>
  Effect.gen(function* verifySharedSecret() {
    const mac = getMacService();
    const key = yield* getSharedSecretCompareKey();

    const expectedTag = yield* mac.sign(
      key,
      encodeUtf8(Redacted.value(expected))
    );

    return yield* mac.verify(key, expectedTag, encodeUtf8(provided));
  }).pipe(Effect.orDie);
