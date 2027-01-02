import {
  Context,
  Data,
  DateTime,
  Effect,
  Layer,
  Redacted,
  Result,
} from "effect";
import { Kdf, Mac, SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { decodeUtf8, encodeUtf8 } from "../shared/utf8.ts";
import { parseEncryptionKeys } from "./encryption-keys.ts";

/** A token that wasn't signed by this install for this purpose, was changed, or has expired. */
export class InvalidToken extends Data.TaggedError("InvalidToken") {}

const VERSION = /^[1-9]\d{0,8}$/u;

const EXPIRY = /^(?<expires>\d*):/u;

const KEY_BYTES = 32;

const NO_SALT = new Uint8Array(KEY_BYTES);

/**
 * What a token is for. Each purpose signs with its own key, so a token made
 * for one can never pass as another.
 */
export type TokenPurpose =
  | "altcha-challenge"
  | "campaign-live-report"
  | "client-proofing"
  | "domain-connect"
  | "unsubscribe"
  | "onboarding-unsubscribe"
  | "preferences"
  | "confirmation"
  | "reconfirmation"
  | "invitation"
  | "lead-magnet-download"
  | "organization-transfer"
  | "ses-notifications"
  | "mailgun-notifications"
  | "postmark-notifications"
  | "sendgrid-notifications"
  | "lettermint-notifications"
  | "incoming-webhook"
  | "smtp-bounce"
  | "smtp-notifications"
  | "smtp-verp"
  | "track-open"
  | "track-click";

const COMPACT_BASE32 = "0123456789abcdefghjkmnpqrstvwxyz";

/** Byte length of a compact base32 HMAC tag prefix. */
export const COMPACT_TAG_BYTES = 10;

const COMPACT_TAG_LENGTH = 16;

const COMPACT_TAG_PATTERN = /^[0-9a-hjkmnp-tv-z]{16}$/u;

const COMPACT_BASE32_RADIX = 32n;

/** Encodes the first `COMPACT_TAG_BYTES` bytes of a digest as a 16-char Crockford base32 tag. */
export const encodeCompactTag = (bytes: Uint8Array) => {
  let value = 0n;

  for (let index = 0; index < COMPACT_TAG_BYTES; index += 1) {
    value = value * 256n + BigInt(bytes[index] ?? 0);
  }

  let encoded = "";

  for (let index = COMPACT_TAG_LENGTH - 1; index >= 0; index -= 1) {
    const digit = Number(
      (value / COMPACT_BASE32_RADIX ** BigInt(index)) % COMPACT_BASE32_RADIX
    );

    encoded += COMPACT_BASE32[digit] ?? "";
  }

  return encoded;
};

/** Decodes a 16-char Crockford base32 compact tag back into `COMPACT_TAG_BYTES` bytes, or `null`. */
export const decodeCompactTag = (text: string) => {
  if (!COMPACT_TAG_PATTERN.test(text)) {
    return null;
  }

  let value = 0n;

  for (const char of text) {
    const digit = COMPACT_BASE32.indexOf(char);

    if (digit === -1) {
      return null;
    }

    value = value * COMPACT_BASE32_RADIX + BigInt(digit);
  }

  const out = new Uint8Array(COMPACT_TAG_BYTES);

  for (let index = COMPACT_TAG_BYTES - 1; index >= 0; index -= 1) {
    out[index] = Number(value % 256n);
    value /= 256n;
  }

  return out;
};

const constantTimeEqualPrefix = (
  expected: Uint8Array,
  actual: Uint8Array,
  length: number
) => {
  if (expected.byteLength < length || actual.byteLength < length) {
    return false;
  }

  let diff = 0;

  for (let index = 0; index < length; index += 1) {
    diff += (expected[index] ?? 0) === (actual[index] ?? 0) ? 0 : 1;
  }

  return diff === 0;
};

/**
 * Port: signs short strings, such as the IDs an unsubscribe link acts on, so
 * a link in an email can be trusted when it comes back (ADR 0016). A token is
 * `version.body.tag`: the key version, the base64url body (its expiry, if
 * any, and the payload), and an HMAC-SHA-256 tag over both.
 */
export class SignedTokens extends Context.Service<
  SignedTokens,
  {
    readonly sign: (
      purpose: TokenPurpose,
      payload: string,
      options?: { readonly expiresAt?: DateTime.Utc }
    ) => Effect.Effect<string>;
    readonly verify: (
      purpose: TokenPurpose,
      token: string
    ) => Effect.Effect<string, InvalidToken>;
    readonly signCompact: (
      purpose: TokenPurpose,
      payload: string
    ) => Effect.Effect<string>;
    readonly verifyCompact: (
      purpose: TokenPurpose,
      token: string
    ) => Effect.Effect<string, InvalidToken>;
  }
>()("@repo/core/SignedTokens") {}

/**
 * Signs with keys derived from `keys` (the `ENCRYPTION_KEYS` setting) by
 * HKDF-SHA-256, one per key version and purpose. It signs with the highest
 * version and verifies with whichever version a token names, so adding a key
 * keeps every earlier token valid until its version is removed.
 */
export const signedTokensLayer = (keys: Redacted.Redacted<string>) =>
  Layer.effect(
    SignedTokens,
    Effect.gen(function* signedTokens() {
      const { byVersion, newestVersion } = yield* parseEncryptionKeys(
        Redacted.value(keys)
      );

      const kdf = yield* Kdf.Kdf;
      const mac = yield* Mac.Mac;

      const derived = new Map<string, Mac.Key>();

      const keyFor = (version: number, purpose: TokenPurpose) =>
        Effect.gen(function* keyForVersion() {
          const id = `${version}:${purpose}`;
          const cached = derived.get(id);

          if (cached !== undefined) {
            return cached;
          }

          const secret = byVersion.get(version);

          if (secret === undefined) {
            return null;
          }

          const bytes = yield* kdf.derive(Kdf.hkdfSha256, secret, {
            info: encodeUtf8(`mailquilt token ${purpose}`),
            length: KEY_BYTES,
            salt: NO_SALT,
          });

          const key = yield* Mac.key(Mac.hmacSha256, bytes);
          derived.set(id, key);

          return key;
        }).pipe(Effect.orDie);

      return {
        sign: (purpose, payload, options = {}) =>
          Effect.gen(function* sign() {
            const key = yield* keyFor(newestVersion, purpose);

            if (key === null) {
              return yield* Effect.die(new Error("No key to sign with"));
            }

            const expires =
              options.expiresAt === undefined
                ? ""
                : String(DateTime.toEpochMillis(options.expiresAt));

            const signed = `${newestVersion}.${Base64Url.encode(`${expires}:${payload}`)}`;
            const tag = yield* mac.sign(key, encodeUtf8(signed));

            return `${signed}.${Base64Url.encode(tag)}`;
          }).pipe(Effect.orDie),

        verify: (purpose, token) =>
          Effect.gen(function* verify() {
            const [version, body, tag, ...rest] = token.split(".");

            if (
              version === undefined ||
              !VERSION.test(version) ||
              body === undefined ||
              tag === undefined ||
              rest.length > 0
            ) {
              return yield* new InvalidToken();
            }

            const key = yield* keyFor(Number(version), purpose);
            const tagBytes = Base64Url.decode(tag);

            if (key === null || Result.isFailure(tagBytes)) {
              return yield* new InvalidToken();
            }

            const valid = yield* mac
              .verify(key, tagBytes.success, encodeUtf8(`${version}.${body}`))
              .pipe(Effect.orDie);

            const decoded = Base64Url.decode(body);

            if (!valid || Result.isFailure(decoded)) {
              return yield* new InvalidToken();
            }

            const text = decodeUtf8(decoded.success);
            const expires = EXPIRY.exec(text);

            if (expires === null) {
              return yield* new InvalidToken();
            }

            const expiresAt = expires.groups?.expires ?? "";
            const now = yield* DateTime.now;

            if (
              expiresAt !== "" &&
              DateTime.toEpochMillis(now) >= Number(expiresAt)
            ) {
              return yield* new InvalidToken();
            }

            return text.slice(expires[0].length);
          }),

        signCompact: (purpose, payload) =>
          Effect.gen(function* signCompactToken() {
            const key = yield* keyFor(newestVersion, purpose);

            if (key === null) {
              return yield* Effect.die(new Error("No key to sign with"));
            }

            const normalized = payload.toLowerCase();

            const digest = yield* mac.sign(
              key,
              encodeUtf8(`${newestVersion}:${normalized}`)
            );

            return `${newestVersion}-${normalized}-${encodeCompactTag(digest)}`;
          }).pipe(Effect.orDie),

        verifyCompact: (purpose, token) =>
          Effect.gen(function* verifyCompactToken() {
            const lower = token.toLowerCase();
            const firstDash = lower.indexOf("-");
            const lastDash = lower.lastIndexOf("-");

            if (firstDash <= 0 || lastDash <= firstDash + 1) {
              return yield* new InvalidToken();
            }

            const version = lower.slice(0, firstDash);
            const payload = lower.slice(firstDash + 1, lastDash);
            const tag = lower.slice(lastDash + 1);

            if (!VERSION.test(version)) {
              return yield* new InvalidToken();
            }

            const key = yield* keyFor(Number(version), purpose);
            const tagBytes = decodeCompactTag(tag);

            if (key === null || tagBytes === null) {
              return yield* new InvalidToken();
            }

            const expected = yield* mac
              .sign(key, encodeUtf8(`${version}:${payload}`))
              .pipe(Effect.orDie);

            if (
              !constantTimeEqualPrefix(expected, tagBytes, COMPACT_TAG_BYTES)
            ) {
              return yield* new InvalidToken();
            }

            return payload;
          }),
      };
    })
  ).pipe(
    Layer.provide(Kdf.layerWebCrypto),
    Layer.provide(Mac.layerWebCrypto),
    Layer.provide(SecureRandom.layerWebCrypto)
  );
