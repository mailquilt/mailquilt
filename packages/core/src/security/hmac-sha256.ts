import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";

import { encodeUtf8 } from "../shared/utf8.ts";

const WEB_CRYPTO_MAC_LAYER = Mac.layerWebCrypto.pipe(
  Layer.provide(SecureRandom.layerWebCrypto)
);

const SHARED_SECRET_COMPARE_KEY_BYTES = encodeUtf8(
  "mailquilt-incoming-webhook-shared-secret-v1"
);

interface BunHmacSha256Hasher {
  readonly update: (input: string) => BunHmacSha256Hasher;
  readonly digest: () => Uint8Array;
}

type BunHmacHasherConstructor = new (
  algorithm: "sha256",
  key: Uint8Array
) => BunHmacSha256Hasher;

const BunRuntimeHost = Schema.Struct({
  Bun: Schema.Struct({
    CryptoHasher: Schema.Unknown,
  }),
});

const decodeBunRuntimeHost = Schema.decodeUnknownOption(BunRuntimeHost);

const isBunHmacHasherConstructor = (
  value: unknown
): value is BunHmacHasherConstructor => typeof value === "function";

const resolveBunCryptoHasher = () => {
  const host = decodeBunRuntimeHost(globalThis);

  if (Option.isNone(host)) {
    return;
  }

  const candidate = host.value.Bun.CryptoHasher;

  return isBunHmacHasherConstructor(candidate) ? candidate : undefined;
};

const bunCryptoHasher = resolveBunCryptoHasher();

const constantTimeEqual = (a: Uint8Array, b: Uint8Array) => {
  if (a.byteLength !== b.byteLength) {
    return false;
  }

  let diff = 0;

  for (let index = 0; index < a.byteLength; index += 1) {
    // oxlint-disable-next-line no-bitwise -- constant-time byte comparison accumulates XOR differences.
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }

  return diff === 0;
};

let cachedMac: Mac.Mac["Service"] | undefined;
let cachedSharedSecretKey: Mac.Key | undefined;

const secretBytesBySecret = new WeakMap<
  Redacted.Redacted<string>,
  Uint8Array
>();

const macKeysBySecret = new WeakMap<Redacted.Redacted<string>, Mac.Key>();

const sharedSecretTagsBySecret = new WeakMap<
  Redacted.Redacted<string>,
  Uint8Array
>();

const secretBytesFor = (secret: Redacted.Redacted<string>) => {
  const cached = secretBytesBySecret.get(secret);

  if (cached !== undefined) {
    return cached;
  }

  const bytes = encodeUtf8(Redacted.value(secret));

  secretBytesBySecret.set(secret, bytes);

  return bytes;
};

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

    const key = yield* Mac.key(Mac.hmacSha256, secretBytesFor(secret));

    macKeysBySecret.set(secret, key);

    return key;
  }).pipe(Effect.orDie);

/**
 * Verifies an HMAC-SHA-256 `tag` over `payload` using raw `keyBytes` via a
 * synchronous `Bun.CryptoHasher` fast path with constant-time comparison on
 * Bun, falling back to the shared WebCrypto `Mac` service elsewhere.
 */
export const verifyHmacSha256Bytes = (
  keyBytes: Uint8Array,
  payload: string,
  tag: Uint8Array
) => {
  if (keyBytes.byteLength === 0) {
    return Effect.succeed(false);
  }

  if (bunCryptoHasher !== undefined) {
    const Hasher = bunCryptoHasher;

    return Effect.sync(() => {
      const computed = new Hasher("sha256", keyBytes).update(payload).digest();

      return constantTimeEqual(computed, tag);
    });
  }

  return Effect.gen(function* verifyHmacBytes() {
    const mac = getMacService();
    const key = yield* Mac.key(Mac.hmacSha256, keyBytes);

    return yield* mac.verify(key, tag, encodeUtf8(payload));
  }).pipe(Effect.orDie);
};

/**
 * Verifies an HMAC-SHA-256 `tag` over `payload` using a synchronous
 * `Bun.CryptoHasher` fast path with constant-time comparison on Bun, falling
 * back to a shared hoisted WebCrypto `Mac` service and `WeakMap`-cached
 * `Mac.Key` per `Redacted` secret instance elsewhere.
 */
export const verifyHmacSha256 = (
  secret: Redacted.Redacted<string>,
  payload: string,
  tag: Uint8Array
) => {
  if (bunCryptoHasher !== undefined) {
    const Hasher = bunCryptoHasher;

    return Effect.sync(() => {
      const computed = new Hasher("sha256", secretBytesFor(secret))
        .update(payload)
        .digest();

      return constantTimeEqual(computed, tag);
    });
  }

  return Effect.gen(function* verifyHmac() {
    const mac = getMacService();
    const key = yield* hmacKeyFor(secret);

    return yield* mac.verify(key, tag, encodeUtf8(payload));
  }).pipe(Effect.orDie);
};

/**
 * Compares an expected shared secret against a provided header value in
 * constant time by HMAC-SHA-256 hashing both under a fixed domain key, caching
 * the expected digest per `Redacted` secret instance so verification performs
 * one HMAC plus a constant-time comparison.
 */
export const verifySharedSecretSha256 = (
  expected: Redacted.Redacted<string>,
  provided: string
) => {
  if (bunCryptoHasher !== undefined) {
    const Hasher = bunCryptoHasher;

    return Effect.sync(() => {
      let expectedTag = sharedSecretTagsBySecret.get(expected);

      if (expectedTag === undefined) {
        expectedTag = new Hasher("sha256", SHARED_SECRET_COMPARE_KEY_BYTES)
          .update(Redacted.value(expected))
          .digest();

        sharedSecretTagsBySecret.set(expected, expectedTag);
      }

      const providedTag = new Hasher("sha256", SHARED_SECRET_COMPARE_KEY_BYTES)
        .update(provided)
        .digest();

      return constantTimeEqual(expectedTag, providedTag);
    });
  }

  return Effect.gen(function* verifySharedSecret() {
    const mac = getMacService();
    const key = yield* getSharedSecretCompareKey();
    let expectedTag = sharedSecretTagsBySecret.get(expected);

    if (expectedTag === undefined) {
      expectedTag = yield* mac.sign(key, secretBytesFor(expected));
      sharedSecretTagsBySecret.set(expected, expectedTag);
    }

    return yield* mac.verify(key, expectedTag, encodeUtf8(provided));
  }).pipe(Effect.orDie);
};

/**
 * Computes a lowercase hex HMAC-SHA-256 signature over `payload` using
 * `secret` via Bun's native `CryptoHasher` fast path with a WebCrypto `Mac`
 * fallback elsewhere.
 */
export const signHmacSha256Hex = (
  secret: Redacted.Redacted<string>,
  payload: string
) => {
  if (bunCryptoHasher !== undefined) {
    const Hasher = bunCryptoHasher;

    return Effect.sync(() =>
      Hex.encode(
        new Hasher("sha256", secretBytesFor(secret)).update(payload).digest()
      )
    );
  }

  return Effect.gen(function* signHmac() {
    const mac = getMacService();
    const key = yield* hmacKeyFor(secret);
    const bytes = yield* mac.sign(key, encodeUtf8(payload));

    return Hex.encode(bytes);
  }).pipe(Effect.orDie);
};
